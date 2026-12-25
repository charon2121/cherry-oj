package com.cherryoj.messaging;

import com.cherryoj.messaging.TaskMessage.Kind;
import com.cherryoj.persistence.UuidV7;
import java.time.*;
import java.util.UUID;
import java.util.function.Consumer;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 业务状态与通知的创建、改期、结束必须同时提交。 */
public final class TaskOutbox {
    record Entry(TaskMessage message, Instant due, boolean published, boolean settled) {}

    private final JdbcTemplate jdbc;
    private final UuidV7 ids;

    public TaskOutbox(JdbcTemplate jdbc, UuidV7 ids) {
        this.jdbc = jdbc;
        this.ids = ids;
    }

    public void enqueue(Kind kind, String task, int attempt, LocalDateTime due) {
        enqueue(ids.next().toString(), kind, task, attempt, due);
    }

    public void enqueue(String event, Kind kind, String task, int attempt, LocalDateTime due) {
        requireTransaction();
        jdbc.update("""
            INSERT INTO task_outbox(event_id,kind,task_id,attempt_no,available_at)
            VALUES(UUID_TO_BIN(?),?,UUID_TO_BIN(?),?,?)
            """, event, kind.name(), task, attempt, due);
    }

    public void defer(Kind kind, String task, int attempt, LocalDateTime next) {
        requireTransaction();
        if (jdbc.update("""
            UPDATE task_outbox SET available_at=?,published_at=NULL
            WHERE kind=? AND task_id=UUID_TO_BIN(?) AND attempt_no=? AND settled_at IS NULL
            """, next, kind.name(), task, attempt) != 1)
            throw new IllegalStateException("Missing open task notification");
    }

    public void settle(Kind kind, String task, int attempt) {
        requireTransaction();
        jdbc.update("""
            UPDATE task_outbox SET settled_at=UTC_TIMESTAMP(6)
            WHERE kind=? AND task_id=UUID_TO_BIN(?) AND attempt_no=? AND settled_at IS NULL
            """, kind.name(), task, attempt);
    }

    private static void requireTransaction() {
        if (!TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("Task transaction required");
    }

    Entry find(UUID id) {
        var rows = jdbc.query(
                """
            SELECT kind,BIN_TO_UUID(task_id),attempt_no,available_at,published_at,settled_at
            FROM task_outbox WHERE event_id=UUID_TO_BIN(?)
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
                id.toString());
        return rows.isEmpty() ? null : rows.getFirst();
    }

    void recover(Consumer<UUID> receiver) {
        jdbc.query(
                "SELECT BIN_TO_UUID(event_id) FROM task_outbox WHERE settled_at IS NULL",
                (org.springframework.jdbc.core.RowCallbackHandler)
                        row -> receiver.accept(UUID.fromString(row.getString(1))));
    }

    void confirmed(Entry entry) {
        jdbc.update("""
            UPDATE task_outbox SET published_at=UTC_TIMESTAMP(6)
            WHERE event_id=UUID_TO_BIN(?) AND published_at IS NULL AND settled_at IS NULL AND available_at=?
            """, entry.message().eventId().toString(), LocalDateTime.ofInstant(entry.due(), ZoneOffset.UTC));
    }
}
