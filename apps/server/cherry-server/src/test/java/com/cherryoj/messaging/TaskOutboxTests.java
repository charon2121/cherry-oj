package com.cherryoj.messaging;

import static com.cherryoj.messaging.TaskMessage.Kind;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.*;

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

@Testcontainers
class TaskOutboxTests {
    @Container
    static final MySQLContainer MYSQL =
            new MySQLContainer("mysql:8.4").withDatabaseName("business").withCommand("--skip-log-bin");

    private static TaskDatabase db;
    private final List<UUID> signals = new ArrayList<>();
    private final List<UUID> retries = new ArrayList<>();

    @BeforeAll
    static void initialize() {
        db = new TaskDatabase(MYSQL);
    }

    @BeforeEach
    void subscribe() {
        db.outbox.onReady(signals::add, retries::add);
    }

    @Test
    void transactionCompletionSignalsOnlyNewWorkAndPreservesEventIds() {
        var step = UUID.randomUUID().toString();
        var build = new TaskMessage(1, UUID.randomUUID(), Kind.AUTHORING, UUID.randomUUID(), 1);
        db.tx.executeWithoutResult(s -> db.outbox.enqueue(Kind.AGENT, step, 1, LocalDateTime.now(ZoneOffset.UTC)));
        assertEquals(1, signals.size());
        signals.clear();
        db.tx.executeWithoutResult(status -> {
            db.accept(build);
            db.outbox.settle(Kind.AGENT, step, 1);
            assertTrue(signals.isEmpty());
        });
        assertEquals(List.of(build.eventId()), signals);
        var entry = db.outbox.find(build.eventId());
        assertEquals(build, entry.message());
        signals.clear();
        db.outbox.confirmed(entry);
        assertTrue(signals.isEmpty());
        var next = LocalDateTime.of(2030, 1, 2, 3, 4);
        db.tx.executeWithoutResult(status -> {
            db.outbox.defer(Kind.AUTHORING, build.taskId().toString(), 1, next);
            assertTrue(signals.isEmpty());
        });
        assertEquals(List.of(build.eventId()), signals);
        assertFalse(db.outbox.find(build.eventId()).published());
        assertEquals(
                next.toInstant(ZoneOffset.UTC), db.outbox.find(build.eventId()).due());
        assertTrue(retries.isEmpty());
    }

    @Test
    void rolledBackInsertAndRescheduleDoNotWakePublisher() {
        var id = UUID.randomUUID();
        var task = UUID.randomUUID().toString();
        var now = LocalDateTime.now(ZoneOffset.UTC);
        db.tx.executeWithoutResult(s -> db.outbox.enqueue(id.toString(), Kind.JUDGE, task, 1, now));
        db.outbox.confirmed(db.outbox.find(id));
        signals.clear();
        db.tx.executeWithoutResult(s -> {
            db.outbox.defer(Kind.JUDGE, task, 1, now.plusSeconds(1));
            db.outbox.enqueue(Kind.JUDGE, task, 2, now);
            s.setRollbackOnly();
        });
        assertTrue(signals.isEmpty());
        assertTrue(retries.isEmpty());
        assertTrue(db.outbox.find(id).published());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void missingCommitReplyRequiresCheckingPrimary(boolean committed) {
        var tx = new TransactionTemplate(new DataSourceTransactionManager(db.jdbc.getDataSource()) {
            @Override
            protected void doCommit(DefaultTransactionStatus status) {
                if (committed) super.doCommit(status);
                else super.doRollback(status);
                throw new TransactionSystemException("commit acknowledgement lost");
            }
        });
        var id = UUID.randomUUID();
        assertThrows(
                TransactionSystemException.class,
                () -> tx.executeWithoutResult(s -> db.outbox.enqueue(
                        id.toString(),
                        Kind.AGENT,
                        UUID.randomUUID().toString(),
                        1,
                        LocalDateTime.now(ZoneOffset.UTC))));
        assertEquals(List.of(id), signals);
        assertEquals(committed, db.outbox.find(id) != null);
    }

    @Test
    void anotherFailingAfterCommitCallbackCannotHideCommittedWork() {
        var id = UUID.randomUUID();
        assertThrows(
                IllegalStateException.class,
                () -> db.tx.executeWithoutResult(status -> {
                    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            throw new IllegalStateException("another callback failed");
                        }
                    });
                    db.outbox.enqueue(
                            id.toString(),
                            Kind.AGENT,
                            UUID.randomUUID().toString(),
                            1,
                            LocalDateTime.now(ZoneOffset.UTC));
                }));
        assertEquals(List.of(id), signals);
        assertNotNull(db.outbox.find(id));
    }

    @Test
    void failedDispatchHandsOnlyThisCommittedIdToRetry() {
        db.outbox.onReady(
                id -> {
                    throw new RejectedExecutionException();
                },
                retries::add);
        var id = UUID.randomUUID();
        db.tx.executeWithoutResult(status -> db.outbox.enqueue(
                id.toString(), Kind.AGENT, UUID.randomUUID().toString(), 1, LocalDateTime.now(ZoneOffset.UTC)));
        assertEquals(List.of(id), retries);
        assertFalse(db.outbox.find(id).published());
    }

    @Test
    void concurrentTimerSeesNewDueTimeInsteadOfPreviousConfirmation() throws Exception {
        var task = UUID.randomUUID().toString();
        var id = UUID.randomUUID();
        db.tx.executeWithoutResult(
                s -> db.outbox.enqueue(id.toString(), Kind.JUDGE, task, 1, LocalDateTime.now(ZoneOffset.UTC)));
        db.outbox.confirmed(db.outbox.find(id));
        assertTrue(db.outbox.find(id).published());
        var next = LocalDateTime.of(2030, 1, 2, 3, 4);
        var entry = duringCommit(() -> db.outbox.defer(Kind.JUDGE, task, 1, next), () -> db.outbox.find(id));
        assertFalse(entry.published());
        assertEquals(next.toInstant(ZoneOffset.UTC), entry.due());
    }

    @Test
    void recoveryIncludesInsertWhoseWriterIsStillCommitting() throws Exception {
        var id = UUID.randomUUID();
        var pending = duringCommit(
                () -> db.outbox.enqueue(
                        id.toString(), Kind.AGENT, UUID.randomUUID().toString(), 1, LocalDateTime.now(ZoneOffset.UTC)),
                db.outbox::recover);
        assertTrue(pending.contains(id));
    }

    // 等独立读连接真正进入等待或返回后再放行，避免依赖线程调度速度。
    private <T> T duringCommit(Runnable write, Callable<T> read) throws Exception {
        try (var reader = Executors.newSingleThreadExecutor()) {
            var result = db.tx.execute(status -> {
                write.run();
                var future = reader.submit(read);
                await().until(() ->
                        future.isDone() || db.count("SELECT COUNT(*) FROM performance_schema.data_lock_waits") > 0);
                return future;
            });
            return result.get(10, TimeUnit.SECONDS);
        }
    }
}
