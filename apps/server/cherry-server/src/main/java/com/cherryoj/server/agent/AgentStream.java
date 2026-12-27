package com.cherryoj.server.agent;

import com.cherryoj.agent.AgentDtos.Event;
import java.io.IOException;
import java.util.Set;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 提交后只入内存缓冲。慢连接断开重读，不能阻塞模型、数据库提交或队列确认。 */
public final class AgentStream implements AutoCloseable {
    private final Set<Connection> clients = ConcurrentHashMap.newKeySet();

    public SseEmitter open(String owner, BooleanSupplier authorized) {
        // 先登记全账户订阅，浏览器见到连接建立后再拉取快照，不漏掉建连期间的变更。
        var connection = new Connection(owner, authorized);
        clients.add(connection);
        connection.start();
        return connection.emitter;
    }

    void publish(String owner, Event event) {
        for (var c : clients) if (owner.equals(c.owner)) c.offer(event);
    }

    // 在 Tomcat 等待活动请求之前结束长连接，避免停服时等待下一次心跳。
    @EventListener(ContextClosedEvent.class)
    @Override
    public void close() {
        clients.forEach(Connection::stop);
    }

    private final class Connection {
        final String owner;
        final BooleanSupplier authorized;
        final SseEmitter emitter = new SseEmitter(320_000L);
        final BlockingQueue<Event> queue = new ArrayBlockingQueue<>(512);
        final Thread worker = Thread.ofVirtual().unstarted(this::forward);

        Connection(String owner, BooleanSupplier authorized) {
            this.owner = owner;
            this.authorized = authorized;
            emitter.onCompletion(this::stop);
            emitter.onTimeout(this::stop);
            emitter.onError(ignored -> stop());
        }

        void start() {
            worker.start();
        }

        void offer(Event event) {
            if (!queue.offer(event)) stop();
        }

        void stop() {
            clients.remove(this);
            worker.interrupt();
        }

        void forward() {
            try {
                emitter.send(SseEmitter.event().comment("connected"));
                long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(5);
                while (System.nanoTime() < deadline) {
                    var event = queue.poll(15, TimeUnit.SECONDS);
                    if (!authorized.getAsBoolean()) break;
                    if (event == null) emitter.send(SseEmitter.event().comment("alive"));
                    else emitter.send(SseEmitter.event().data(event));
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (IOException disconnected) {
                // Servlet 容器处理断开的连接。
                return;
            } catch (IllegalStateException closed) {
                // 连接已结束，重连后重读联系人及当前聊天。
            } finally {
                clients.remove(this);
                emitter.complete();
            }
        }
    }
}
