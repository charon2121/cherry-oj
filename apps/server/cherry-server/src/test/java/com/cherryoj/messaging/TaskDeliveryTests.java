package com.cherryoj.messaging;

import static com.cherryoj.messaging.TaskMessage.*;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.*;

import com.rabbitmq.client.AMQP;
import com.rabbitmq.client.Channel;
import com.rabbitmq.client.Delivery;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

@Testcontainers
class TaskDeliveryTests {
    @Container
    static final MySQLContainer MYSQL =
            new MySQLContainer("mysql:8.4").withDatabaseName("business").withCommand("--skip-log-bin");

    @Container
    static final RabbitBroker RABBIT = new RabbitBroker();

    private static final String EXCHANGE = TRANSPORT.required("exchange").asString();
    private static TaskDatabase db;

    @BeforeAll
    static void initialize() throws Exception {
        db = new TaskDatabase(MYSQL);
        assertEquals(0, db.count("SELECT @@log_bin"));
        try (var connection = RABBIT.connect();
                var channel = connection.createChannel()) {
            channel.exchangeDeclare(EXCHANGE, TRANSPORT.required("exchangeType").asString(), true);
            for (var kind : Kind.values()) {
                var key = route(kind);
                channel.queueDeclare(
                        key,
                        true,
                        false,
                        false,
                        Map.of("x-queue-type", TRANSPORT.required("queueType").asString()));
                channel.queueBind(key, EXCHANGE, key);
            }
        }
    }

    private TaskMessage task(Kind kind) {
        return new TaskMessage(1, UUID.randomUUID(), kind, UUID.randomUUID(), 1);
    }

    @Test
    void committedRowsDrivePushAndDuplicatePublishHasOneEffect() throws Exception {
        var rolledBack = task(Kind.JUDGE);
        // 两条路由的编号都必须原样到达，包括 BINARY(16) 的尾零。
        var judge = new TaskMessage(
                1, UUID.fromString("019c026a-d017-7711-a31b-09d419767b00"), Kind.JUDGE, UUID.randomUUID(), 1);
        var build = new TaskMessage(
                1, UUID.fromString("019c026a-db1d-799b-8703-eb4112ad0000"), Kind.AUTHORING, UUID.randomUUID(), 1);
        try (var connection = RABBIT.connect();
                var publisher = connection.createChannel();
                var consumer = connection.createChannel()) {
            var judges = subscribe(consumer, Kind.JUDGE);
            var jobs = subscribe(consumer, Kind.AUTHORING);
            db.tx.executeWithoutResult(status -> {
                db.accept(rolledBack);
                status.setRollbackOnly();
            });
            assertEquals(
                    0,
                    db.count(
                            "SELECT COUNT(*) FROM judge_task WHERE id=?",
                            rolledBack.taskId().toString()));
            assertEquals(
                    0,
                    db.count(
                            "SELECT COUNT(*) FROM task_outbox WHERE event_id=UUID_TO_BIN(?)",
                            rolledBack.eventId().toString()));

            db.tx.executeWithoutResult(status -> {
                db.accept(judge);
                db.accept(build);
            });
            publish(publisher, db.notification(build.eventId()));
            db.published(build.eventId());
            var job = receive(jobs, build);
            // 管理员在消费前取消，旧消息不得重新启动任务。
            String id = build.taskId().toString();
            db.jdbc.update("UPDATE problem_authoring_job SET status='CANCELLED' WHERE id=UUID_TO_BIN(?)", id);
            db.tx.executeWithoutResult(status -> {
                assertEquals(0, db.jdbc.update("""
                    UPDATE problem_authoring_job SET status='RUNNING' WHERE id=UUID_TO_BIN(?) AND attempt=? AND status='QUEUED'
                    """, id, build.attemptNo()));
                db.settle(build);
            });
            consumer.basicAck(job.getEnvelope().getDeliveryTag(), false);

            publish(publisher, db.notification(judge.eventId()));
            // 第一次发布确认后，在写 published_at 之前中断。重发沿用同一编号。
            assertEquals(List.of(judge.eventId()), db.recoverUnconfirmed());
            publish(publisher, db.notification(judge.eventId()));
            db.published(judge.eventId());

            var first = receive(judges, judge);
            assertNull(db.startJudge(new TaskMessage(1, judge.eventId(), Kind.JUDGE, UUID.randomUUID(), 1)));
            var lease = db.startJudge(judge);
            assertNotNull(lease);
            assertNull(db.startJudge(judge));
            assertTrue(db.finishJudge(judge, lease));
            consumer.basicAck(first.getEnvelope().getDeliveryTag(), false);
            var replay = receive(judges, judge);
            assertNull(db.startJudge(judge));
            assertFalse(db.finishJudge(judge, lease));
            consumer.basicAck(replay.getEnvelope().getDeliveryTag(), false);
            assertEquals(
                    1,
                    db.count(
                            "SELECT COUNT(*) FROM submission WHERE task_id=? AND row_version=1 AND status='DONE'",
                            judge.taskId().toString()));
        }
    }

    @Test
    void saturatedModelAndAuthoringWorkersLeaveOneCallbackForJudging() throws Exception {
        var busy = Set.of(task(Kind.AGENT), task(Kind.AGENT), task(Kind.AUTHORING));
        var judge = task(Kind.JUDGE);
        var entered = ConcurrentHashMap.<TaskMessage>newKeySet();
        var finished = ConcurrentHashMap.<TaskMessage>newKeySet();
        var release = new CompletableFuture<Void>();
        Consumer<TaskMessage> process = message -> {
            if (busy.contains(message)) {
                entered.add(message);
                release.join();
            }
            db.tx.executeWithoutResult(status -> db.settle(message));
            finished.add(message);
        };
        var workers = List.<TaskHandler>of(
                new Worker(Kind.AGENT, 2, process),
                new Worker(Kind.AUTHORING, 1, process),
                new Worker(Kind.JUDGE, 1, process));
        // 模拟只分到一个回调线程的 JVM。并发配置须真正生效，不能仅增加 AMQP 通道数。
        try (var limited = Executors.newSingleThreadExecutor()) {
            var factory = RABBIT.factory();
            factory.setSharedExecutor(limited);
            try (var delivery = new TaskDelivery(db.outbox, factory, workers)) {
                delivery.start();
                try {
                    db.tx.executeWithoutResult(status -> busy.forEach(message -> db.enqueue(message, 0)));
                    await().until(() -> entered.containsAll(busy));
                    db.tx.executeWithoutResult(status -> db.enqueue(judge, 0));
                    await().until(() -> finished.contains(judge));
                } finally {
                    release.complete(null);
                }
                await().until(() -> finished.containsAll(busy));
            }
        }
    }

    @Test
    void failedConsumerTransactionRedeliversSameAttempt() throws Exception {
        var pending = task(Kind.AGENT);
        var deliveries = new AtomicInteger();
        var completed = new CompletableFuture<TaskMessage>();
        try (var delivery = delivery(message -> {
            db.tx.executeWithoutResult(status -> {
                db.settle(message);
                if (deliveries.incrementAndGet() == 1) throw new IllegalStateException("consumer transaction aborted");
            });
            completed.complete(message);
        })) {
            delivery.start();
            await().until(delivery::subscribed);
            db.tx.executeWithoutResult(status -> db.enqueue(pending, 0));
            assertEquals(pending, completed.get(15, SECONDS));
            assertEquals(2, deliveries.get());
            assertTrue(db.outbox.find(pending.eventId()).settled());
        }
    }

    @Test
    void restartRecoversDeferredAndOfflineTasksAlongsideFreshCommits() throws Exception {
        var delayed = task(Kind.AGENT);
        var offline = task(Kind.AGENT);
        var concurrent = task(Kind.AGENT);
        var deferred = new CompletableFuture<Instant>();
        try (var first = delivery(message -> {
            var due = LocalDateTime.now(ZoneOffset.UTC).plusSeconds(2).withNano(0);
            db.tx.executeWithoutResult(
                    status -> db.outbox.defer(message.kind(), message.taskId().toString(), message.attemptNo(), due));
            deferred.complete(due.toInstant(ZoneOffset.UTC));
        })) {
            first.start();
            await().until(first::subscribed);
            db.tx.executeWithoutResult(status -> db.enqueue(delayed, 0));
            deferred.get(10, SECONDS);
        }

        // 模拟写入已提交，发布器来不及接收回调。新发布器需要同时恢复积压和原编号的到期安排。
        db.tx.executeWithoutResult(status -> db.enqueue(offline, 0));
        assertEquals(Set.of(offline.eventId(), delayed.eventId()), Set.copyOf(db.recoverUnconfirmed()));
        var receipts = new ConcurrentHashMap<TaskMessage, Instant>();
        try (var replacement = recordingDelivery(receipts)) {
            replacement.start();
            db.tx.executeWithoutResult(status -> db.enqueue(concurrent, 0));
            await().until(() -> receipts.keySet().containsAll(List.of(offline, concurrent, delayed)));
            assertEquals(Set.of(offline, concurrent, delayed), receipts.keySet());
            assertFalse(receipts.get(delayed).isBefore(deferred.join()));
            assertTrue(db.recoverUnconfirmed().isEmpty());
        }
    }

    @Test
    void earlyDeliveryOfConfirmedMessageRestoresItsWakeup() throws Exception {
        var warmup = task(Kind.AGENT);
        var early = task(Kind.AGENT);
        var marker = task(Kind.AGENT);
        var receipts = new ConcurrentHashMap<TaskMessage, Instant>();
        try (var connection = RABBIT.connect();
                var publisher = connection.createChannel();
                var delivery = recordingDelivery(receipts)) {
            delivery.start();
            db.tx.executeWithoutResult(status -> db.enqueue(warmup, 0));
            await().until(() -> receipts.containsKey(warmup));

            // 启动恢复结束后直接设置时钟回拨后的状态。事件已确认，当前发布器没有它的定时器。
            var due = LocalDateTime.now(ZoneOffset.UTC).plusSeconds(3).withNano(0);
            db.jdbc.update(
                    """
                INSERT INTO task_outbox(event_id,kind,task_id,attempt_no,available_at,published_at)
                VALUES(UUID_TO_BIN(?),?,UUID_TO_BIN(?),?,?,UTC_TIMESTAMP(6))
                """,
                    early.eventId().toString(),
                    early.kind().name(),
                    early.taskId().toString(),
                    early.attemptNo(),
                    due);
            publish(publisher, early);
            // 同一队列只有一个预取 1 的订阅者，后一条能先处理，证明早到的通知已在到期前被确认。
            db.tx.executeWithoutResult(status -> db.enqueue(marker, 0));
            await().until(() -> receipts.containsKey(marker));
            assertTrue(receipts.get(marker).isBefore(due.toInstant(ZoneOffset.UTC)));
            await().until(() -> receipts.containsKey(early));
            assertFalse(receipts.get(early).isBefore(due.toInstant(ZoneOffset.UTC)));
            assertTrue(db.outbox.find(early.eventId()).settled());
        }
    }

    @Test
    void oneShotTimersFenceExpiredLeaseRetryAndDeadline() throws Exception {
        var first = task(Kind.JUDGE);
        String id = first.taskId().toString();
        var retry = new TaskMessage(1, UUID.randomUUID(), Kind.JUDGE, first.taskId(), 2);
        try (var timers = Executors.newSingleThreadScheduledExecutor();
                var connection = RABBIT.connect();
                var publisher = connection.createChannel();
                var consumer = connection.createChannel()) {
            var judges = subscribe(consumer, Kind.JUDGE);
            db.tx.executeWithoutResult(status -> db.accept(first));
            publish(publisher, db.notification(first.eventId()));
            db.published(first.eventId());
            var original = receive(judges, first);
            var oldLease = db.startJudge(first);
            assertNotNull(oldLease);
            // 缩短测试租约，模拟执行者失联。只有对应租约到期才能安排下一次尝试。
            db.jdbc.update(
                    "UPDATE judge_task SET lease_until=UTC_TIMESTAMP(6)+INTERVAL 100000 MICROSECOND WHERE id=?", id);
            timers.schedule(() -> db.retryExpired(first, oldLease, retry), 100, TimeUnit.MILLISECONDS)
                    .get(10, SECONDS);
            consumer.basicAck(original.getEnvelope().getDeliveryTag(), false);

            var event = retry.eventId();
            assertEquals(List.of(event), db.recoverUnconfirmed());
            long delay = db.jdbc.queryForObject("""
                SELECT TIMESTAMPDIFF(MICROSECOND,UTC_TIMESTAMP(6),available_at) FROM task_outbox WHERE event_id=UUID_TO_BIN(?)
                """, Long.class, event.toString());
            var due = timers.schedule(() -> db.notification(event), delay, TimeUnit.MICROSECONDS);
            publish(publisher, due.get(10, SECONDS));
            db.published(event);
            var second = receive(judges, retry);
            var lease = db.startJudge(retry);
            assertNotNull(lease);
            assertFalse(db.finishJudge(first, oldLease));
            assertNull(db.startJudge(first));
            // 单独触发该任务的截止回调，无需等待判题槽位。
            db.jdbc.update(
                    "UPDATE judge_task SET deadline_at=UTC_TIMESTAMP(6)+INTERVAL 100000 MICROSECOND WHERE id=?", id);
            timers.schedule(() -> db.expireDeadline(retry, lease), 100, TimeUnit.MILLISECONDS)
                    .get(10, SECONDS);
            assertFalse(db.finishJudge(retry, lease));
            consumer.basicAck(second.getEnvelope().getDeliveryTag(), false);
        }
    }

    private record Worker(Kind kind, int concurrency, Consumer<TaskMessage> receive) implements TaskHandler {
        @Override
        public void handle(TaskMessage message, Runnable claimed) {
            receive.accept(message);
        }

        @Override
        public Instant recover(TaskMessage message) {
            return null;
        }
    }

    private TaskDelivery recordingDelivery(Map<TaskMessage, Instant> receipts) {
        return delivery(message -> {
            var received = Instant.now();
            db.tx.executeWithoutResult(status -> db.settle(message));
            receipts.putIfAbsent(message, received);
        });
    }

    private TaskDelivery delivery(Consumer<TaskMessage> receive) {
        return new TaskDelivery(
                db.outbox,
                RABBIT.factory(),
                List.of(
                        new Worker(Kind.JUDGE, 1, receive),
                        new Worker(Kind.AUTHORING, 1, receive),
                        new Worker(Kind.AGENT, 1, receive)));
    }

    private void publish(Channel channel, TaskMessage message) throws Exception {
        channel.confirmSelect();
        var returned = new AtomicBoolean();
        channel.addReturnListener(value -> returned.set(true));
        var properties = new AMQP.BasicProperties.Builder()
                .contentType("application/json")
                .deliveryMode(2)
                .build();
        channel.basicPublish(EXCHANGE, route(message.kind()), true, properties, JSON.writeValueAsBytes(message));
        channel.waitForConfirmsOrDie(5000);
        channel.clearReturnListeners();
        assertFalse(returned.get());
    }

    private LinkedBlockingQueue<Delivery> subscribe(Channel channel, Kind kind) throws Exception {
        var queue = new LinkedBlockingQueue<Delivery>();
        channel.basicConsume(route(kind), false, (tag, msg) -> queue.add(msg), tag -> {});
        return queue;
    }

    private Delivery receive(LinkedBlockingQueue<Delivery> queue, TaskMessage expected) throws Exception {
        var delivery = queue.poll(10, SECONDS);
        assertNotNull(delivery);
        assertEquals(2, delivery.getProperties().getDeliveryMode());
        assertEquals(route(expected.kind()), delivery.getEnvelope().getRoutingKey());
        assertEquals(
                expected, decode(route(expected.kind()), delivery.getBody()).orElseThrow());
        return delivery;
    }
}
