package com.cherryoj.judgingservice.formal;

import com.cherryoj.messaging.OutboxStore;
import com.cherryoj.persistence.UuidV7;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.*;
import java.util.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

@Repository
public class FormalTaskStore implements OutboxStore {
    private static final Logger log = LoggerFactory.getLogger(FormalTaskStore.class);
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
            String traceParent,
            Long executionBudgetNs) {
        FormalDeadline deadline() {
            Instant origin = createdAt.toInstant(ZoneOffset.UTC);
            return executionBudgetNs == null
                    ? FormalDeadline.pending(origin)
                    : FormalDeadline.resolved(origin, Duration.ofNanos(executionBudgetNs));
        }
    }

    private static Task readTask(ResultSet rs, int index) throws SQLException {
        return new Task(
                rs.getString("id"),
                rs.getString("submission_id"),
                rs.getInt("attempt_no"),
                rs.getString("lease_token"),
                rs.getObject("created_at", LocalDateTime.class),
                rs.getString("trace_id"),
                rs.getString("trace_parent"),
                rs.getObject("execution_budget_ns", Long.class));
    }

    public void receive(String eventId, String submissionId, Instant occurredAt, String traceId, String traceParent) {
        transaction.executeWithoutResult(status -> {
            if (jdbc.update("INSERT IGNORE INTO inbox_event VALUES(?,?)", eventId, now()) == 0) {
                replayTerminalResult(submissionId, traceId);
                return;
            }
            jdbc.update(
                    "INSERT IGNORE INTO judge_task(id,submission_id,status,next_attempt_at,created_at,deadline_at,trace_id,trace_parent) VALUES(?,?,'READY',?,?,?,?,?)",
                    ids.next().toString(),
                    submissionId,
                    now(),
                    LocalDateTime.ofInstant(occurredAt, ZoneOffset.UTC),
                    LocalDateTime.ofInstant(FormalDeadline.pending(occurredAt).expiresAt(), ZoneOffset.UTC),
                    traceId,
                    traceParent);
        });
    }

    /** 已处理过的原请求只用于补投确认过的终态。正在判题、发送重试中或刚发出的事件不动。 */
    private void replayTerminalResult(String submissionId, String traceId) {
        LocalDateTime current = now();
        int restored = jdbc.update("""
                UPDATE outbox_event o JOIN judge_task t ON o.message_key=t.submission_id
                SET o.published=FALSE,o.next_attempt_at=?
                WHERE o.message_key=? AND t.trace_id=? AND t.status='DONE'
                  AND o.published=TRUE AND o.next_attempt_at<=?
                  AND o.payload->>'$.eventType' IN ('JudgeCompleted','JudgeFailed')
                  AND o.payload->>'$.payload.taskId'=t.id
                """, current, submissionId, traceId, current.minusMinutes(1));
        if (restored > 0) log.warn("judging.reconcile.terminal submissionId={}", submissionId);
    }

    public Task claim(Duration lease) {
        return transaction.execute(status -> {
            var rows = jdbc.query("""
                    SELECT id,submission_id,attempt_no,lease_token,created_at,trace_id,trace_parent,execution_budget_ns
                    FROM judge_task WHERE status IN ('READY','RETRY_WAITING','RUNNING')
                    AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?)
                    ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
                    """, FormalTaskStore::readTask, now(), now());
            return rows.isEmpty() ? null : startAttempt(rows.getFirst(), lease);
        });
    }

    private Task startAttempt(Task before, Duration lease) {
        String token = ids.next().toString();
        // 等容量期间没有发起调用。换租约恢复同一尝试，不额外计次或重复发 JudgeStarted。
        boolean resumed = before.leaseToken() == null
                && before.attemptNo() > 0
                && jdbc.update("""
                UPDATE judge_attempt SET status='RUNNING',lease_token=?
                WHERE task_id=? AND attempt_no=? AND status='WAITING_NODE' AND node_id IS NULL
                """, token, before.id(), before.attemptNo()) == 1;
        int attempt = resumed ? before.attemptNo() : before.attemptNo() + 1;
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
        if (!resumed)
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
                before.traceParent(),
                before.executionBudgetNs());
        if (!resumed)
            emit(task, "JudgeStarted", Map.of("startedAt", clock.instant().toString()));
        return task;
    }

    // 先持久化再派发，避免进程退出、租约转移或重试取数失败时恢复到较长的兜底期限。
    boolean recordBudget(Task task, FormalDeadline deadline) {
        return jdbc.update(
                        """
                UPDATE judge_task SET execution_budget_ns=?, deadline_at=?
                WHERE id=? AND lease_token=? AND status='RUNNING' AND lease_until>? AND execution_budget_ns IS NULL
                """,
                        deadline.budget().toNanos(),
                        LocalDateTime.ofInstant(deadline.expiresAt(), ZoneOffset.UTC),
                        task.id(),
                        task.leaseToken(),
                        now())
                == 1;
    }

    // 不占用判题槽位。与领取、写回争用同一行锁，单次限量，避免大量积压拖延续租。
    void expireDue() {
        transaction.executeWithoutResult(status -> {
            var rows = jdbc.query("""
                    SELECT id,submission_id,attempt_no,lease_token,created_at,trace_id,trace_parent,execution_budget_ns
                    FROM judge_task WHERE status IN ('READY','RETRY_WAITING','RUNNING') AND deadline_at<=?
                    ORDER BY deadline_at LIMIT 16 FOR UPDATE SKIP LOCKED
                    """, FormalTaskStore::readTask, now());
            for (Task row : rows) {
                var deadline = row.deadline();
                if (clock.instant().isBefore(deadline.expiresAt())) continue;
                // 排队中尚无活跃尝试，沿用领取时的审计及事件顺序，在同一事务内直接失败。
                Task task = row.leaseToken() == null ? startAttempt(row, Duration.ZERO) : row;
                finishLocked(task, deadline, clock.instant(), null, null, FormalDeadline.EXPIRED, null);
            }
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

    private Instant lockLeaseUntil(Task task) {
        var rows = jdbc.queryForList(
                "SELECT lease_until FROM judge_task WHERE id=? AND lease_token=? AND status='RUNNING' FOR UPDATE",
                LocalDateTime.class,
                task.id(),
                task.leaseToken());
        return rows.isEmpty() ? Instant.MIN : rows.getFirst().toInstant(ZoneOffset.UTC);
    }

    /** 节点预留可能等待其他调度实例。发出请求前再次核对任务租约，失去所有权时释放预留。 */
    boolean recordNode(Task task, String nodeId) {
        return Boolean.TRUE.equals(transaction.execute(status -> {
            Instant until = lockLeaseUntil(task);
            if (!clock.instant().isBefore(until)) return false;
            int written = jdbc.update("""
                    UPDATE judge_attempt SET node_id=?
                    WHERE task_id=? AND attempt_no=? AND lease_token=? AND status='RUNNING' AND node_id IS NULL
                    """, nodeId, task.id(), task.attemptNo(), task.leaseToken());
            if (!clock.instant().isBefore(until)) {
                status.setRollbackOnly();
                return false;
            }
            return written == 1;
        }));
    }

    /** 满载或冷却时交回工作线程，仍用原事件的期限和冻结的预算。 */
    void awaitCapacity(Task task, FormalDeadline deadline) {
        transaction.executeWithoutResult(status -> {
            Instant until = lockLeaseUntil(task);
            Instant current = clock.instant();
            if (!current.isBefore(until)) return;
            Instant lastDispatch = deadline.expiresAt().minus(deadline.budget());
            if (!current.isBefore(lastDispatch)) {
                finishLocked(task, deadline, current, null, null, "JUDGE_BUDGET_UNAVAILABLE", null);
                return;
            }
            Instant retryAt = current.plusSeconds(3);
            if (retryAt.isAfter(lastDispatch)) retryAt = lastDispatch;
            if (jdbc.update("""
                    UPDATE judge_attempt SET status='WAITING_NODE'
                    WHERE task_id=? AND attempt_no=? AND lease_token=? AND status='RUNNING' AND node_id IS NULL
                    """, task.id(), task.attemptNo(), task.leaseToken()) != 1) return;
            jdbc.update("""
                    UPDATE judge_task SET status='RETRY_WAITING',lease_token=NULL,lease_until=NULL,next_attempt_at=?
                    WHERE id=?
                    """, LocalDateTime.ofInstant(retryAt, ZoneOffset.UTC), task.id());
        });
    }

    public Set<String> failedNodeIds(String taskId) {
        return new LinkedHashSet<>(jdbc.queryForList(
                "SELECT DISTINCT node_id FROM judge_attempt WHERE task_id=? AND status='FAILED' AND node_id IS NOT NULL",
                String.class,
                taskId));
    }

    boolean finish(
            Task task,
            FormalDeadline deadline,
            Map<String, Object> result,
            String testDataDigest,
            String errorCode,
            Duration retry) {
        return Boolean.TRUE.equals(transaction.execute(status -> {
            Instant until = lockLeaseUntil(task);
            Instant finished = clock.instant();
            if (!finished.isBefore(until)) return false;
            finishLocked(task, deadline, finished, result, testDataDigest, errorCode, retry);
            return true;
        }));
    }

    private void finishLocked(
            Task task,
            FormalDeadline deadline,
            Instant finished,
            Map<String, Object> result,
            String testDataDigest,
            String errorCode,
            Duration retry) {
        LocalDateTime now = LocalDateTime.ofInstant(finished, ZoneOffset.UTC);
        boolean expired = !finished.isBefore(deadline.expiresAt());
        boolean completed = result != null && !expired;
        String failure = expired ? FormalDeadline.EXPIRED : errorCode;
        boolean retrying = retry != null && deadline.canStart(finished.plus(retry));
        jdbc.update(
                "UPDATE judge_task SET status=?,lease_token=NULL,lease_until=NULL,next_attempt_at=? WHERE id=?",
                retrying ? "RETRY_WAITING" : "DONE",
                retrying ? now.plus(retry) : now,
                task.id());
        jdbc.update(
                "UPDATE judge_attempt SET status=?,error_code=?,test_data_digest=?,finished_at=? WHERE task_id=? AND attempt_no=? AND lease_token=?",
                completed ? "COMPLETED" : "FAILED",
                failure,
                completed ? testDataDigest : null,
                now,
                task.id(),
                task.attemptNo(),
                task.leaseToken());
        if (!retrying) {
            if (completed) emit(task, "JudgeCompleted", Map.of("finishedAt", finished.toString(), "result", result));
            else
                emit(
                        task,
                        "JudgeFailed",
                        Map.of("finishedAt", finished.toString(), "errorCode", failure, "message", "平台判题暂时失败。"));
        }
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

    @Override
    public List<ClaimedOutbox> claimOutbox(int limit, Duration lease) {
        if (limit <= 0) return List.of();
        return transaction.execute(status -> {
            LocalDateTime current = now();
            String leaseToken = ids.next().toString();
            var rows = OutboxStore.claimWithRecovery(
                    limit,
                    (recovery, size) -> jdbc.query(
                            """
                    SELECT event_id,message_key,payload,trace_parent,attempts
                    FROM outbox_event
                    WHERE published=FALSE AND dead_lettered=?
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
                            recovery,
                            current,
                            current,
                            size));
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

    @Override
    public void markPublished(String id, String leaseToken) {
        jdbc.update(
                "UPDATE outbox_event SET published=TRUE,dead_lettered=FALSE,next_attempt_at=?,lease_token=NULL,lease_until=NULL,last_error=NULL WHERE event_id=? AND lease_token=?",
                now(),
                id,
                leaseToken);
    }

    @Override
    public Failure recordPublishFailure(String id, String leaseToken, int currentAttempts, String errorSummary) {
        int nextAttempts = currentAttempts + 1;
        String truncated = OutboxStore.truncateError(errorSummary);
        boolean dead = nextAttempts >= MAX_OUTBOX_ATTEMPTS;
        LocalDateTime nextAttemptAt = now().plus(OutboxStore.nextDelay(currentAttempts));
        if (jdbc.update("""
                        UPDATE outbox_event SET attempts=?,dead_lettered=?,next_attempt_at=?,lease_token=NULL,lease_until=NULL,last_error=?
                        WHERE event_id=? AND lease_token=?
                        """, nextAttempts, dead, nextAttemptAt, truncated, id, leaseToken) != 1)
            return Failure.LEASE_LOST;
        return dead ? Failure.DEAD_LETTERED : Failure.RETRY;
    }

    @Override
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

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }
}
