package com.cherryoj.messaging;

import com.cherryoj.id.UuidV7;
import com.cherryoj.messaging.TaskMessage.Kind;
import java.time.*;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 业务状态与通知的创建、改期、结束必须同时提交。 */
public final class TaskOutbox {
    private static final Logger LOG = LoggerFactory.getLogger(TaskOutbox.class);

    record Entry(TaskMessage message, Instant due, boolean published, boolean settled) {}

    private final JdbcTemplate jdbc;
    private final UuidV7 ids;
    private final TransactionTemplate deliveryRead;
    private volatile Consumer<UUID> ready;

    public TaskOutbox(JdbcTemplate jdbc, UuidV7 ids, PlatformTransactionManager transactions) {
        this.jdbc = jdbc;
        this.ids = ids;
        // 提交结果未知时，原事务可能尚未释放写锁。主库当前读等它结束，再决定是否投递。
        deliveryRead = new TransactionTemplate(transactions);
        deliveryRead.setPropagationBehavior(TransactionTemplate.PROPAGATION_REQUIRES_NEW);
        deliveryRead.setIsolationLevel(TransactionTemplate.ISOLATION_READ_COMMITTED);
    }

    public void enqueue(Kind kind, String task, int attempt, LocalDateTime due) {
        enqueue(ids.next().toString(), kind, task, attempt, due);
    }

    public void enqueue(String event, Kind kind, String task, int attempt, LocalDateTime due) {
        requireTransaction();
        var id = UUID.fromString(event);
        jdbc.update("""
            INSERT INTO task_outbox(event_id,kind,task_id,attempt_no,available_at)
            VALUES(UUID_TO_BIN(?),?,UUID_TO_BIN(?),?,?)
            """, event, kind.name(), task, attempt, due);
        signalAfterCompletion(id);
    }

    public void defer(Kind kind, String task, int attempt, LocalDateTime next) {
        requireTransaction();
        if (jdbc.update("""
            UPDATE task_outbox SET available_at=?,published_at=NULL
            WHERE kind=? AND task_id=UUID_TO_BIN(?) AND attempt_no=? AND settled_at IS NULL
            """, next, kind.name(), task, attempt) != 1)
            throw new IllegalStateException("Missing open task notification");
        // UPDATE 已持有行锁。改期仍是同一次尝试，唤醒原事件。
        var event = jdbc.queryForObject("""
            SELECT BIN_TO_UUID(event_id) FROM task_outbox
            WHERE kind=? AND task_id=UUID_TO_BIN(?) AND attempt_no=?
            """, String.class, kind.name(), task, attempt);
        signalAfterCompletion(UUID.fromString(event));
    }

    public void settle(Kind kind, String task, int attempt) {
        requireTransaction();
        jdbc.update("""
            UPDATE task_outbox SET settled_at=UTC_TIMESTAMP(6)
            WHERE kind=? AND task_id=UUID_TO_BIN(?) AND attempt_no=? AND settled_at IS NULL
            """, kind.name(), task, attempt);
    }

    private static void requireTransaction() {
        if (!TransactionSynchronizationManager.isActualTransactionActive()
                || !TransactionSynchronizationManager.isSynchronizationActive())
            throw new IllegalStateException("Task transaction required");
    }

    void onReady(Consumer<UUID> dispatch, Consumer<UUID> retry) {
        ready = id -> {
            try {
                dispatch.accept(id);
            } catch (RuntimeException failure) {
                LOG.warn(
                        "tasks.signal.failed eventId={} type={}",
                        id,
                        failure.getClass().getSimpleName());
                retry.accept(id);
            }
        };
    }

    private void signalAfterCompletion(UUID id) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                // 即使 JDBC 丢失提交应答，也按编号查证。启动前的写入由注册监听后的首次恢复覆盖。
                var receiver = ready;
                if (status != STATUS_ROLLED_BACK && receiver != null) receiver.accept(id);
            }
        });
    }

    Entry find(UUID id) {
        var rows = deliveryRead.execute(status -> jdbc.query(
                """
            SELECT kind,BIN_TO_UUID(task_id),attempt_no,available_at,published_at,settled_at
            FROM task_outbox WHERE event_id=UUID_TO_BIN(?) FOR SHARE
            """,
                (r, n) -> new Entry(
                        new TaskMessage(
                                TaskMessage.CONTRACT
                                        .required("x-contract-version")
                                        .intValue(),
                                id,
                                Kind.valueOf(r.getString(1)),
                                UUID.fromString(r.getString(2)),
                                r.getInt(3)),
                        r.getObject(4, LocalDateTime.class).toInstant(ZoneOffset.UTC),
                        r.getObject(5) != null,
                        r.getObject(6) != null),
                id.toString()));
        return rows.isEmpty() ? null : rows.getFirst();
    }

    List<UUID> open(Kind kind, String task) {
        return jdbc.query(
                "SELECT BIN_TO_UUID(event_id) FROM task_outbox WHERE kind=? AND task_id=UUID_TO_BIN(?) AND settled_at IS NULL",
                (row, n) -> UUID.fromString(row.getString(1)),
                kind.name(),
                task);
    }

    List<UUID> recover() {
        return deliveryRead.execute(status -> jdbc.query(
                "SELECT BIN_TO_UUID(event_id) FROM task_outbox WHERE settled_at IS NULL FOR SHARE",
                (row, n) -> UUID.fromString(row.getString(1))));
    }

    void confirmed(Entry entry) {
        jdbc.update("""
            UPDATE task_outbox SET published_at=UTC_TIMESTAMP(6)
            WHERE event_id=UUID_TO_BIN(?) AND published_at IS NULL AND settled_at IS NULL AND available_at=?
            """, entry.message().eventId().toString(), LocalDateTime.ofInstant(entry.due(), ZoneOffset.UTC));
    }
}
