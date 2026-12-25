package com.cherryoj.judging.formal;

import com.cherryoj.contract.judging.FormalResult;
import com.cherryoj.id.UuidV7;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.*;
import java.util.*;
import java.util.function.Consumer;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 单次尝试、执行预算、容量等待与租约写回。调度方式由各入口提供。 */
public abstract class AttemptStore {
    final JdbcTemplate jdbc;
    final TransactionTemplate transaction;
    final UuidV7 ids;
    final Clock clock;

    AttemptStore(JdbcTemplate jdbc, PlatformTransactionManager manager, UuidV7 ids, Clock clock) {
        this.jdbc = jdbc;
        this.transaction = new TransactionTemplate(manager);
        this.ids = ids;
        this.clock = clock;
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

    static Task readTask(ResultSet rs, int index) throws SQLException {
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

    static final String LEASE_EXPIRED = "LEASE_EXPIRED";

    Task startAttempt(Task before, Duration lease) {
        String token = ids.next().toString();
        // 等容量期间没有发起调用。换租约恢复同一尝试，不额外计次或重复更新提交进度。
        boolean resumed = before.leaseToken() == null
                && before.attemptNo() > 0
                && jdbc.update("""
                UPDATE judge_attempt SET status='RUNNING',lease_token=?
                WHERE task_id=? AND attempt_no=? AND status='WAITING_NODE' AND node_id IS NULL
                """, token, before.id(), before.attemptNo()) == 1;
        int attempt = resumed ? before.attemptNo() : before.attemptNo() + 1;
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
        if (!resumed) started(task, clock.instant());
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
        withLease(task, current -> {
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
            var next = LocalDateTime.ofInstant(retryAt, ZoneOffset.UTC);
            releaseTask(task, true, next);
            deferred(task, next, true);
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
            FormalResult result,
            String testDataDigest,
            String errorCode,
            Duration retry) {
        return withLease(
                task, finished -> finishLocked(task, deadline, finished, result, testDataDigest, errorCode, retry));
    }

    // 等待行锁也会消耗租期，必须取得锁后再取当前时间。
    private boolean withLease(Task task, Consumer<Instant> update) {
        return Boolean.TRUE.equals(transaction.execute(status -> {
            Instant until = lockLeaseUntil(task);
            Instant current = clock.instant();
            if (!current.isBefore(until)) return false;
            update.accept(current);
            return true;
        }));
    }

    private void releaseTask(Task task, boolean retrying, LocalDateTime next) {
        jdbc.update(
                "UPDATE judge_task SET status=?,lease_token=NULL,lease_until=NULL,next_attempt_at=? WHERE id=?",
                retrying ? "RETRY_WAITING" : "DONE",
                next,
                task.id());
    }

    void finishLocked(
            Task task,
            FormalDeadline deadline,
            Instant finished,
            FormalResult result,
            String testDataDigest,
            String errorCode,
            Duration retry) {
        LocalDateTime now = LocalDateTime.ofInstant(finished, ZoneOffset.UTC);
        boolean expired = !finished.isBefore(deadline.expiresAt());
        boolean completed = result != null && !expired;
        String failure = expired ? FormalDeadline.EXPIRED : errorCode;
        // 租约过期说明执行者失联，不能据此将节点列入后续派发的失败名单。
        String status = completed ? "COMPLETED" : LEASE_EXPIRED.equals(failure) ? "ABANDONED" : "FAILED";
        boolean retrying = retry != null && deadline.canStart(finished.plus(retry));
        releaseTask(task, retrying, retrying ? now.plus(retry) : now);
        jdbc.update(
                "UPDATE judge_attempt SET status=?,error_code=?,test_data_digest=?,finished_at=? WHERE task_id=? AND attempt_no=? AND lease_token=?",
                status,
                failure,
                completed ? testDataDigest : null,
                now,
                task.id(),
                task.attemptNo(),
                task.leaseToken());
        if (retrying) deferred(task, now.plus(retry), false);
        else finished(task, finished, completed ? result : null, failure);
    }

    abstract void started(Task task, Instant at);

    abstract void finished(Task task, Instant at, FormalResult result, String failure);

    void deferred(Task task, LocalDateTime next, boolean sameAttempt) {}

    LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }
}
