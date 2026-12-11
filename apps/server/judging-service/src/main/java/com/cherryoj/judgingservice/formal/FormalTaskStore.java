package com.cherryoj.judgingservice.formal;

import com.cherryoj.judgingservice.domain.UuidV7;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

@Repository
public class FormalTaskStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final UuidV7 ids;
    private final Clock clock;
    private final ObjectMapper json;

    public FormalTaskStore(
            JdbcTemplate jdbc, PlatformTransactionManager manager, UuidV7 ids, Clock clock, ObjectMapper json) {
        this.jdbc = jdbc;
        transaction = new TransactionTemplate(manager);
        this.ids = ids;
        this.clock = clock;
        this.json = json;
    }

    public record Task(
            String id,
            String submissionId,
            int attemptNo,
            String leaseToken,
            LocalDateTime createdAt,
            String traceId,
            String traceParent) {}

    static final int OUTBOX_BATCH_SIZE = 50;
    static final Duration OUTBOX_LEASE = Duration.ofSeconds(30);
    static final int MAX_OUTBOX_ATTEMPTS = 20;
    private static final long OUTBOX_BASE_BACKOFF_SECONDS = 5L;
    private static final long OUTBOX_MAX_BACKOFF_SECONDS = 300L;

    public record Outbox(String id, String key, String payload, String traceParent) {}

    public record ClaimedOutbox(
            String id, String key, String payload, String traceParent, int attempts, String leaseToken) {}

    public void receive(String eventId, String submissionId, Instant occurredAt, String traceId, String traceParent) {
        transaction.executeWithoutResult(status -> {
            if (jdbc.update("INSERT IGNORE INTO inbox_event VALUES(?,?)", eventId, now()) == 0) return;
            jdbc.update(
                    "INSERT IGNORE INTO judge_task(id,submission_id,status,next_attempt_at,created_at,trace_id,trace_parent) VALUES(?,?,'READY',?,?,?,?)",
                    ids.next().toString(),
                    submissionId,
                    now(),
                    LocalDateTime.ofInstant(occurredAt, ZoneOffset.UTC),
                    traceId,
                    traceParent);
        });
    }

    public Task claim(Duration lease) {
        return transaction.execute(status -> {
            var rows = jdbc.query(
                    """
                    SELECT id,submission_id,attempt_no,lease_token,created_at,trace_id,trace_parent
                    FROM judge_task WHERE status IN ('READY','RETRY_WAITING','RUNNING')
                    AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?)
                    ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
                    """,
                    (rs, n) -> new Task(
                            rs.getString(1),
                            rs.getString(2),
                            rs.getInt(3),
                            rs.getString(4),
                            rs.getObject(5, LocalDateTime.class),
                            rs.getString(6),
                            rs.getString(7)),
                    now(),
                    now());
            if (rows.isEmpty()) return null;
            Task before = rows.getFirst();
            String token = ids.next().toString();
            int attempt = before.attemptNo() + 1;
            if (before.leaseToken() != null)
                jdbc.update(
                        "UPDATE judge_attempt SET status='ABANDONED',error_code='LEASE_EXPIRED',finished_at=? WHERE task_id=? AND attempt_no=? AND status='RUNNING'",
                        now(),
                        before.id(),
                        before.attemptNo());
            jdbc.update(
                    "UPDATE judge_task SET status='RUNNING',attempt_no=?,lease_token=?,lease_until=? WHERE id=?",
                    attempt,
                    token,
                    now().plus(lease),
                    before.id());
            jdbc.update(
                    "INSERT INTO judge_attempt(task_id,attempt_no,lease_token,status,started_at) VALUES(?,?,?,'RUNNING',?)",
                    before.id(),
                    attempt,
                    token,
                    now());
            var task = new Task(
                    before.id(),
                    before.submissionId(),
                    attempt,
                    token,
                    before.createdAt(),
                    before.traceId(),
                    before.traceParent());
            emit(task, "JudgeStarted", Map.of("startedAt", clock.instant().toString()));
            return task;
        });
    }

    public boolean renew(Task task, Duration lease) {
        return jdbc.update(
                        "UPDATE judge_task SET lease_until=? WHERE id=? AND lease_token=? AND status='RUNNING' AND lease_until>?",
                        now().plus(lease),
                        task.id(),
                        task.leaseToken(),
                        now())
                == 1;
    }

    public void recordNode(Task task, String nodeId) {
        jdbc.update(
                "UPDATE judge_attempt SET node_id=? WHERE task_id=? AND attempt_no=? AND lease_token=?",
                nodeId,
                task.id(),
                task.attemptNo(),
                task.leaseToken());
    }

    public Set<String> failedNodeIds(String taskId) {
        return new LinkedHashSet<>(jdbc.queryForList(
                "SELECT DISTINCT node_id FROM judge_attempt WHERE task_id=? AND status='FAILED' AND node_id IS NOT NULL",
                String.class,
                taskId));
    }

    public boolean finish(
            Task task, Map<String, Object> result, String testDataDigest, String errorCode, Duration retry) {
        return Boolean.TRUE.equals(transaction.execute(status -> {
            var rows = jdbc.queryForList(
                    "SELECT id FROM judge_task WHERE id=? AND lease_token=? AND status='RUNNING' AND lease_until>? FOR UPDATE",
                    String.class,
                    task.id(),
                    task.leaseToken(),
                    now());
            if (rows.isEmpty()) return false;
            String state = retry == null ? "DONE" : "RETRY_WAITING";
            jdbc.update(
                    "UPDATE judge_task SET status=?,lease_token=NULL,lease_until=NULL,next_attempt_at=? WHERE id=?",
                    state,
                    retry == null ? now() : now().plus(retry),
                    task.id());
            jdbc.update(
                    "UPDATE judge_attempt SET status=?,error_code=?,test_data_digest=?,finished_at=? WHERE task_id=? AND attempt_no=? AND lease_token=?",
                    result != null ? "COMPLETED" : "FAILED",
                    errorCode,
                    testDataDigest,
                    now(),
                    task.id(),
                    task.attemptNo(),
                    task.leaseToken());
            if (retry == null) {
                if (result != null)
                    emit(
                            task,
                            "JudgeCompleted",
                            Map.of("finishedAt", clock.instant().toString(), "result", result));
                else
                    emit(
                            task,
                            "JudgeFailed",
                            Map.of(
                                    "finishedAt",
                                    clock.instant().toString(),
                                    "errorCode",
                                    errorCode,
                                    "message",
                                    "平台判题暂时失败。"));
            }
            return true;
        }));
    }

    private void emit(Task task, String type, Map<String, Object> extra) {
        String id = ids.next().toString();
        var payload = new LinkedHashMap<String, Object>(
                Map.of("submissionId", task.submissionId(), "taskId", task.id(), "attemptNo", task.attemptNo()));
        payload.putAll(extra);
        String body = json.writeValueAsString(Map.of(
                "eventId",
                id,
                "eventType",
                type,
                "eventVersion",
                1,
                "occurredAt",
                clock.instant().toString(),
                "traceId",
                task.traceId(),
                "aggregateId",
                task.submissionId(),
                "payload",
                payload));
        if (body.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 1048576)
            throw new IllegalArgumentException("lifecycle exceeds limit");
        jdbc.update(
                "INSERT INTO outbox_event(event_id,message_key,payload,trace_parent,next_attempt_at,created_at) VALUES(?,?,?,?,?,?)",
                id,
                task.submissionId(),
                body,
                task.traceParent(),
                now(),
                now());
    }

    public List<Outbox> pending() {
        return jdbc.query(
                """
                SELECT event_id,message_key,payload,trace_parent
                FROM outbox_event
                WHERE published=FALSE AND dead_lettered=FALSE AND next_attempt_at<=?
                ORDER BY created_at ASC,event_id ASC LIMIT 50
                """, (rs, n) -> new Outbox(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4)), now());
    }

    public List<ClaimedOutbox> claimOutbox(int limit, Duration lease) {
        if (limit <= 0) return List.of();
        return transaction.execute(status -> {
            LocalDateTime current = now();
            String leaseToken = ids.next().toString();
            var rows = jdbc.query(
                    """
                    SELECT event_id,message_key,payload,trace_parent,attempts
                    FROM outbox_event
                    WHERE published=FALSE AND dead_lettered=FALSE
                      AND next_attempt_at<=?
                      AND (lease_until IS NULL OR lease_until<=?)
                    ORDER BY next_attempt_at ASC,created_at ASC,event_id ASC
                    LIMIT ? FOR UPDATE SKIP LOCKED
                    """,
                    (rs, n) -> new ClaimedOutbox(
                            rs.getString(1),
                            rs.getString(2),
                            rs.getString(3),
                            rs.getString(4),
                            rs.getInt(5),
                            leaseToken),
                    current,
                    current,
                    limit);
            if (rows.isEmpty()) return List.of();
            LocalDateTime leaseUntil = current.plus(lease);
            jdbc.batchUpdate(
                    "UPDATE outbox_event SET lease_token=?,lease_until=? WHERE event_id=?",
                    rows,
                    rows.size(),
                    (ps, row) -> {
                        ps.setString(1, leaseToken);
                        ps.setObject(2, leaseUntil);
                        ps.setString(3, row.id());
                    });
            return rows;
        });
    }

    public void markPublished(String id, String leaseToken) {
        jdbc.update(
                "UPDATE outbox_event SET published=TRUE,lease_token=NULL,lease_until=NULL,last_error=NULL WHERE event_id=? AND lease_token=?",
                id,
                leaseToken);
    }

    public boolean recordPublishFailure(String id, String leaseToken, int currentAttempts, String errorSummary) {
        int nextAttempts = currentAttempts + 1;
        String truncated = truncateError(errorSummary);
        if (nextAttempts >= MAX_OUTBOX_ATTEMPTS) {
            jdbc.update(
                    "UPDATE outbox_event SET attempts=?,dead_lettered=TRUE,lease_token=NULL,lease_until=NULL,last_error=? WHERE event_id=? AND lease_token=?",
                    nextAttempts,
                    truncated,
                    id,
                    leaseToken);
            return true;
        }
        LocalDateTime nextAttemptAt = now().plusSeconds(outboxBackoffSeconds(currentAttempts));
        jdbc.update(
                "UPDATE outbox_event SET attempts=?,next_attempt_at=?,lease_token=NULL,lease_until=NULL,last_error=? WHERE event_id=? AND lease_token=?",
                nextAttempts,
                nextAttemptAt,
                truncated,
                id,
                leaseToken);
        return false;
    }

    public void releaseOutboxLease(List<String> idsToRelease, String leaseToken) {
        if (idsToRelease.isEmpty()) return;
        jdbc.batchUpdate(
                "UPDATE outbox_event SET lease_token=NULL,lease_until=NULL WHERE event_id=? AND lease_token=?",
                idsToRelease,
                idsToRelease.size(),
                (ps, id) -> {
                    ps.setString(1, id);
                    ps.setString(2, leaseToken);
                });
    }

    static long outboxBackoffSeconds(int currentAttempts) {
        int shift = Math.min(Math.max(currentAttempts, 0), 6);
        return Math.min(OUTBOX_MAX_BACKOFF_SECONDS, OUTBOX_BASE_BACKOFF_SECONDS << shift);
    }

    private static String truncateError(String error) {
        if (error == null || error.isBlank()) return "publish failed";
        return error.length() <= 255 ? error : error.substring(0, 255);
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }
}
