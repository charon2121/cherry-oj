package com.cherryoj.messaging;

import static com.cherryoj.messaging.TaskMessage.*;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.junit.jupiter.api.Assertions.*;

import com.github.shyiko.mysql.binlog.BinaryLogClient;
import com.rabbitmq.client.AMQP;
import com.rabbitmq.client.Channel;
import com.rabbitmq.client.Delivery;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

@Testcontainers
class TaskDeliveryTests {
    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("business");

    @Container
    static final RabbitBroker RABBIT = new RabbitBroker();

    private static final String EXCHANGE = TRANSPORT.required("exchange").asString();
    private static TaskDatabase db;

    @BeforeAll
    static void initialize() throws Exception {
        db = new TaskDatabase(MYSQL);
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
        // MySQL 在行事件中省略 BINARY(16) 的尾零。两条路由的编号都必须原样到达。
        var judge = new TaskMessage(
                1, UUID.fromString("019c026a-d017-7711-a31b-09d419767b00"), Kind.JUDGE, UUID.randomUUID(), 1);
        var build = new TaskMessage(
                1, UUID.fromString("019c026a-db1d-799b-8703-eb4112ad0000"), Kind.AUTHORING, UUID.randomUUID(), 1);
        try (var stream = new TaskChangeStream(MYSQL, db.jdbc);
                var connection = RABBIT.connect();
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
            assertEquals(judge.eventId(), stream.nextCommit());
            assertEquals(build.eventId(), stream.nextCommit());

            // 改期走 UPDATE，重新读取同一编号。
            db.jdbc.update(
                    "UPDATE task_outbox SET available_at=UTC_TIMESTAMP(6) WHERE event_id=UUID_TO_BIN(?)",
                    judge.eventId().toString());
            assertEquals(judge.eventId(), stream.nextCommit());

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
    void failedCommitCallbackRequestsRecoveryWithoutLosingTheNotification() throws Exception {
        var pending = task(Kind.JUDGE);
        var recovery = new CountDownLatch(1);
        var client = new BinaryLogClient(MYSQL.getHost(), MYSQL.getMappedPort(3306), "root", MYSQL.getPassword());
        try (var stream = new OutboxStream(
                client,
                db.jdbc,
                id -> {
                    throw new IllegalStateException("failed callback");
                },
                recovery::countDown)) {
            db.tx.executeWithoutResult(status -> db.accept(pending));
            assertTrue(recovery.await(10, SECONDS));
            assertEquals(pending, db.notification(pending.eventId()));
            assertTrue(db.recoverUnconfirmed().contains(pending.eventId()));
        } finally {
            db.settle(pending);
        }
    }

    @Test
    void reconnectRecoversOfflineCommitAndListensBeforeReadingTheBacklog() throws Exception {
        var offline = task(Kind.JUDGE);
        var concurrent = task(Kind.JUDGE);
        db.tx.executeWithoutResult(status -> db.accept(offline));
        try (var stream = new TaskChangeStream(MYSQL, db.jdbc);
                var connection = RABBIT.connect();
                var publisher = connection.createChannel();
                var consumer = connection.createChannel()) {
            var judges = subscribe(consumer, Kind.JUDGE);
            db.tx.executeWithoutResult(status -> db.accept(concurrent));
            var backlog = db.recoverUnconfirmed();
            assertEquals(2, backlog.size());
            assertTrue(backlog.contains(offline.eventId()));
            assertTrue(backlog.contains(concurrent.eventId()));
            assertEquals(concurrent.eventId(), stream.nextCommit());
            for (var message : List.of(offline, concurrent)) {
                publish(publisher, db.notification(message.eventId()));
                db.published(message.eventId());
                var delivery = receive(judges, message);
                assertTrue(db.finishJudge(message, db.startJudge(message)));
                consumer.basicAck(delivery.getEnvelope().getDeliveryTag(), false);
            }
            assertTrue(db.recoverUnconfirmed().isEmpty());
        }
    }

    @Test
    void oneShotTimersFenceExpiredLeaseRetryAndDeadline() throws Exception {
        var first = task(Kind.JUDGE);
        String id = first.taskId().toString();
        var retry = new TaskMessage(1, UUID.randomUUID(), Kind.JUDGE, first.taskId(), 2);
        try (var timers = Executors.newSingleThreadScheduledExecutor();
                var stream = new TaskChangeStream(MYSQL, db.jdbc);
                var connection = RABBIT.connect();
                var publisher = connection.createChannel();
                var consumer = connection.createChannel()) {
            var judges = subscribe(consumer, Kind.JUDGE);
            db.tx.executeWithoutResult(status -> db.accept(first));
            publish(publisher, db.notification(stream.nextCommit()));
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

            var event = stream.nextCommit();
            assertEquals(retry.eventId(), event);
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
