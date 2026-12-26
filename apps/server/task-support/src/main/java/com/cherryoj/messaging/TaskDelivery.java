package com.cherryoj.messaging;

import com.github.shyiko.mysql.binlog.BinaryLogClient;
import com.rabbitmq.client.ConnectionFactory;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

/** 建立变更流后才核对积压。正常工作只接收回调，没有领取循环。 */
public final class TaskDelivery implements AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(TaskDelivery.class);
    private final JdbcTemplate jdbc;
    private final TaskOutbox outbox;
    private final Supplier<BinaryLogClient> clients;
    private final ConnectionFactory factory;
    private final Map<TaskMessage.Kind, TaskHandler> handlers = new EnumMap<>(TaskMessage.Kind.class);
    private final ScheduledThreadPoolExecutor control = new ScheduledThreadPoolExecutor(
            1, Thread.ofPlatform().name("tasks-control").factory());
    private final ScheduledThreadPoolExecutor timers = new ScheduledThreadPoolExecutor(
            2, Thread.ofPlatform().name("tasks-expiry-", 0).factory());
    private final Map<UUID, ScheduledFuture<?>> alarms = new ConcurrentHashMap<>();
    private volatile boolean closed;
    private volatile Session current;

    private final class Session {
        OutboxStream stream;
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
            if (stream != null)
                try {
                    stream.close();
                } catch (Exception failure) {
                    LOG.warn("tasks.stream.close.failed");
                }
        }
    }

    public TaskDelivery(
            JdbcTemplate jdbc,
            TaskOutbox outbox,
            Supplier<BinaryLogClient> clients,
            ConnectionFactory factory,
            List<TaskHandler> workers) {
        this.jdbc = jdbc;
        this.outbox = outbox;
        this.clients = clients;
        this.factory = factory;
        for (var worker : workers) {
            if (worker.concurrency() < 1 || handlers.put(worker.kind(), worker) != null)
                throw new IllegalArgumentException("Invalid task handlers");
        }
        if (handlers.size() != TaskMessage.Kind.values().length)
            throw new IllegalArgumentException("Missing task handler");
        timers.setRemoveOnCancelPolicy(true);
        control.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    }

    public boolean subscribed() {
        var session = current;
        return !closed && session != null && session.broker != null;
    }

    public void start() {
        var valid = jdbc.queryForObject("""
            SELECT @@log_bin AND @@binlog_format='ROW' AND @@binlog_row_image='FULL'
            AND NOT @@binlog_transaction_compression
            """, Boolean.class);
        if (!Boolean.TRUE.equals(valid))
            throw new IllegalStateException("Task delivery requires uncompressed ROW/FULL binlog");
        control.execute(this::connect);
    }

    private void connect() {
        if (closed) return;
        var session = new Session();
        current = session;
        try {
            session.stream = new OutboxStream(
                    clients.get(), jdbc, id -> control.execute(() -> notifyEvent(id, false)), session::disconnect);
            // 队列暂不可用时也要恢复截止定时器，后续新任务继续由 binlog 唤醒。
            outbox.recover(id -> control.execute(() -> notifyEvent(id, false)));
            control.execute(() -> connectBroker(session));
        } catch (Exception failure) {
            LOG.warn("tasks.stream.failed type={}", failure.getClass().getSimpleName());
            session.disconnect();
        }
    }

    private void connectBroker(Session session) {
        if (closed || session != current) return;
        try {
            session.broker = new RabbitTasks(factory, handlers.values(), this::deliver, session::disconnect);
        } catch (Exception error) {
            LOG.warn("tasks.broker.failed type={}", error.getClass().getSimpleName());
            if (!closed) control.schedule(() -> connectBroker(session), 2, TimeUnit.SECONDS);
            return;
        }
        try {
            outbox.recover(id -> control.execute(() -> notifyEvent(id, true)));
            LOG.info("tasks.subscribed");
        } catch (RuntimeException failure) {
            session.disconnect();
        }
    }

    private void notifyEvent(UUID id, boolean recovering) {
        var session = current;
        if (closed || session == null) return;
        try {
            var entry = outbox.find(id);
            if (entry == null || entry.settled()) return;
            watch(entry.message());
            if (session.broker == null || (entry.published() && !recovering)) return;
            long delay = delay(entry.due());
            if (delay > 0) {
                control.schedule(() -> notifyEvent(id, recovering), delay, TimeUnit.MILLISECONDS);
                return;
            }
            if (session.broker.publish(entry.message())) outbox.confirmed(entry);
            else {
                LOG.warn("tasks.returned kind={}", entry.message().kind());
                control.schedule(() -> notifyEvent(id, true), 2, TimeUnit.SECONDS);
            }
        } catch (Exception error) {
            LOG.warn("tasks.publish.failed type={}", error.getClass().getSimpleName());
            session.disconnect();
        }
    }

    private void deliver(TaskHandler handler, TaskMessage message) {
        var entry = outbox.find(message.eventId());
        if (entry == null || !message.equals(entry.message())) {
            LOG.warn("tasks.unknown kind={}", message.kind());
            return;
        }
        if (entry.settled() || Instant.now().isBefore(entry.due())) return;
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
        }
    }
}
