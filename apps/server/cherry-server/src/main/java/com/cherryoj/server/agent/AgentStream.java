package com.cherryoj.server.agent;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.agent.AgentException;
import com.cherryoj.contract.States.AgentEventType;
import java.io.IOException;
import java.util.Set;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** 提交后只入内存缓冲。慢连接断开重读，不能阻塞模型、数据库提交或队列确认。 */
public final class AgentStream implements AutoCloseable {
    private final Set<Connection> clients = ConcurrentHashMap.newKeySet();

    public SseEmitter open(String owner, String chat, long after, LongSupplier current, BooleanSupplier authorized) {
        if (after < 0) throw AgentException.invalid("事件游标无效。");
        var connection = new Connection(owner, chat, authorized);
        clients.add(connection);
        try {
            // 先订阅、再核对版本，覆盖读取详情和建立连接之间提交的事件。
            long revision = current.getAsLong();
            if (after > revision) throw AgentException.conflict("会话版本不匹配，请刷新。");
            if (after < revision) connection.offer(new Event(AgentEventType.CHANGE, chat, revision, null, null));
            connection.start();
            return connection.emitter;
        } catch (RuntimeException failure) {
            clients.remove(connection);
            throw failure;
        }
    }

    void publish(String owner, Event event) {
        for (var c : clients) if (owner.equals(c.owner) && c.chat.equals(event.conversationId())) c.offer(event);
    }

    @Override
    public void close() {
        clients.forEach(Connection::stop);
    }

    private final class Connection {
        final String owner;
        final String chat;
        final BooleanSupplier authorized;
        final SseEmitter emitter = new SseEmitter(320_000L);
        final BlockingQueue<Event> queue = new ArrayBlockingQueue<>(512);
        final Thread worker = Thread.ofVirtual().unstarted(this::forward);

        Connection(String owner, String chat, BooleanSupplier authorized) {
            this.owner = owner;
            this.chat = chat;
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
                    if (event == null) {
                        if (!authorized.getAsBoolean()) break;
                        emitter.send(SseEmitter.event().comment("alive"));
                    } else {
                        // 合并同一轮相邻文本分片，避免逐字读会话库和逐字刷新页面。
                        if (event.type() == AgentEventType.DELTA) {
                            Thread.sleep(40);
                            var text = new StringBuilder(event.text());
                            while (queue.peek() instanceof Event next
                                    && next.type() == AgentEventType.DELTA
                                    && event.runId().equals(next.runId())
                                    && next.revision() == event.revision()
                                    && text.length() + next.text().length() <= 65536)
                                text.append(queue.remove().text());
                            event = new Event(event.type(), chat, event.revision(), event.runId(), text.toString());
                        }
                        if (!authorized.getAsBoolean()) break;
                        emitter.send(SseEmitter.event().data(event));
                    }
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (IOException disconnected) {
                // Servlet 容器处理断开的连接。
                return;
            } catch (IllegalStateException closed) {
                // 连接已结束，版本游标负责补齐已提交状态。
            } finally {
                clients.remove(this);
                emitter.complete();
            }
        }
    }
}
