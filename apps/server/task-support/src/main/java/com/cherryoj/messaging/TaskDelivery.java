package com.cherryoj.messaging;

import com.rabbitmq.client.ConnectionFactory;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** 先接收事务完成通知，再核对积压。所有发布和改期都在同一个控制线程执行。 */
public final class TaskDelivery implements AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(TaskDelivery.class);
    private final TaskOutbox outbox;
    private final ConnectionFactory factory;
    private final Map<TaskMessage.Kind, TaskHandler> handlers = new EnumMap<>(TaskMessage.Kind.class);
    private final ExecutorService callbacks;
    private final ScheduledThreadPoolExecutor control = new ScheduledThreadPoolExecutor(
            1, Thread.ofPlatform().name("tasks-control").factory());
    private final ScheduledThreadPoolExecutor timers = new ScheduledThreadPoolExecutor(
            2, Thread.ofPlatform().name("tasks-expiry-", 0).factory());
    private final Map<UUID, ScheduledFuture<?>> alarms = new ConcurrentHashMap<>();
    private final Map<UUID, ScheduledFuture<?>> pending = new HashMap<>();
    private volatile boolean closed;
    private volatile Session current;

    private final class Session {
        volatile RabbitTasks broker;

        void disconnect() {
            if (!closed)
                control.execute(() -> {
                    if (this != current) return;
                    current = null;
                    stop();
                    if (!closed) control.schedule(TaskDelivery.this::connect, 2, TimeUnit.SECONDS);
                });
        }

        void stop() {
            if (broker != null) broker.close();
        }
    }

    public TaskDelivery(TaskOutbox outbox, ConnectionFactory factory, List<TaskHandler> workers) {
        this.outbox = outbox;
        this.factory = factory;
        for (var worker : workers) {
            if (worker.concurrency() < 1 || handlers.put(worker.kind(), worker) != null)
                throw new IllegalArgumentException("Invalid task handlers");
        }
        if (handlers.size() != TaskMessage.Kind.values().length)
            throw new IllegalArgumentException("Missing task handler");
        // Rabbit 客户端默认按 JVM 可用核数分配回调线程。每个订阅者只预取一条，给每个槽位留出线程，
        // 否则耗时模型调用可能占满共享线程，已投递的判题消息仍要排队。
        callbacks = Executors.newFixedThreadPool(
                workers.stream().mapToInt(TaskHandler::concurrency).sum(),
                Thread.ofPlatform().name("tasks-consumer-", 0).daemon(true).factory());
        timers.setRemoveOnCancelPolicy(true);
        control.setRemoveOnCancelPolicy(true);
        control.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    }

    public boolean subscribed() {
        var session = current;
        return !closed && session != null && session.broker != null;
    }

    public void start() {
        outbox.onReady(this::signal, id -> {
            if (!closed) timers.schedule(() -> signal(id), 2, TimeUnit.SECONDS);
        });
        control.execute(this::connect);
    }

    private void signal(UUID id) {
        if (!closed) control.execute(() -> notifyEvent(id, false));
    }

    /** 提交后按业务键唤醒已有事件，不在业务事务线程做查询，不额外投递已确认的消息。 */
    public void recheck(TaskMessage.Kind kind, Supplier<List<String>> affected) {
        if (!closed) timers.execute(() -> signalExisting(kind, affected));
    }

    private void signalExisting(TaskMessage.Kind kind, Supplier<List<String>> affected) {
        if (closed) return;
        try {
            for (String task : affected.get()) outbox.open(kind, task).forEach(this::signal);
        } catch (RuntimeException error) {
            LOG.warn(
                    "tasks.recheck.failed kind={} type={}",
                    kind,
                    error.getClass().getSimpleName());
            if (!closed) timers.schedule(() -> signalExisting(kind, affected), 2, TimeUnit.SECONDS);
        }
    }

    private void connect() {
        if (closed) return;
        var session = new Session();
        current = session;
        connectBroker(session, true);
    }

    private void connectBroker(Session session, boolean first) {
        if (closed || session != current) return;
        try {
            session.broker = new RabbitTasks(factory, callbacks, handlers.values(), this::deliver, session::disconnect);
        } catch (Exception error) {
            LOG.warn("tasks.broker.failed type={}", error.getClass().getSimpleName());
            if (!closed) control.schedule(() -> connectBroker(session, false), 2, TimeUnit.SECONDS);
            // 首次离线也要恢复业务期限。后续连接失败只重连，不反复查库。
            if (!first) return;
        }
        try {
            outbox.recover().forEach(id -> control.execute(() -> notifyEvent(id, true)));
            if (session.broker != null) LOG.info("tasks.subscribed");
        } catch (RuntimeException failure) {
            LOG.warn("tasks.recovery.failed type={}", failure.getClass().getSimpleName());
            session.disconnect();
        }
    }

    private void schedule(UUID id, boolean recovering, long delayMillis) {
        pending.put(id, control.schedule(() -> notifyEvent(id, recovering), delayMillis, TimeUnit.MILLISECONDS));
    }

    private void notifyEvent(UUID id, boolean recovering) {
        // 改期、重连与旧定时器可能同时到达。按最新记录为每个事件只保留一次发布安排。
        var previous = pending.remove(id);
        if (previous != null) previous.cancel(false);
        var session = current;
        if (closed || session == null) return;
        try {
            var entry = outbox.find(id);
            // 提交结果未知、最终回滚时可能没有记录。
            if (entry == null || entry.settled()) return;
            watch(entry.message());
            if (session.broker == null || (entry.published() && !recovering)) return;
            long delay = delay(entry.due());
            if (delay > 0) {
                schedule(id, recovering, delay);
                return;
            }
            if (session.broker.publish(entry.message())) outbox.confirmed(entry);
            else {
                LOG.warn("tasks.returned kind={}", entry.message().kind());
                schedule(id, true, 2000);
            }
        } catch (Exception error) {
            LOG.warn(
                    "tasks.publish.failed eventId={} type={}",
                    id,
                    error.getClass().getSimpleName());
            session.disconnect();
        }
    }

    private void deliver(TaskHandler handler, TaskMessage message) {
        var entry = outbox.find(message.eventId());
        if (entry == null || !message.equals(entry.message())) {
            LOG.warn("tasks.unknown kind={}", message.kind());
            return;
        }
        if (entry.settled()) return;
        if (Instant.now().isBefore(entry.due())) {
            // 改期或时钟回拨后消息可能早到。重新核对到期安排，避免 ACK 后无人唤醒。
            control.execute(() -> notifyEvent(message.eventId(), true));
            return;
        }
        handler.handle(message, () -> watch(message));
        watch(message);
    }

    private static long delay(Instant at) {
        var remaining = Duration.between(Instant.now(), at);
        return remaining.isPositive() ? Math.max(1, remaining.toMillis()) : 0;
    }

    private void watch(TaskMessage message) {
        if (closed) return;
        alarms.compute(message.eventId(), (id, previous) -> {
            var next = handlers.get(message.kind()).recover(message);
            if (previous != null) previous.cancel(false);
            if (next == null || closed) return null;
            return timers.schedule(() -> wake(message), delay(next), TimeUnit.MILLISECONDS);
        });
    }

    private void wake(TaskMessage message) {
        try {
            watch(message);
        } catch (RuntimeException error) {
            LOG.warn("tasks.expiry.failed type={}", error.getClass().getSimpleName());
            if (!closed) timers.schedule(() -> wake(message), 2, TimeUnit.SECONDS);
        }
    }

    @Override
    public void close() {
        closed = true;
        control.execute(() -> {
            if (current != null) current.stop();
        });
        control.shutdown();
        timers.shutdownNow();
        try {
            if (!control.awaitTermination(15, TimeUnit.SECONDS)) control.shutdownNow();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            control.shutdownNow();
        } finally {
            callbacks.shutdownNow();
        }
    }
}
