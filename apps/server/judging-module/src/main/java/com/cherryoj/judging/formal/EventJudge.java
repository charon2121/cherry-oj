package com.cherryoj.judging.formal;

import com.cherryoj.contract.judging.FormalResult;
import com.cherryoj.id.UuidV7;
import java.time.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

/** 只按通知中的主键领取。过期回调与真实结果在同一把任务行锁上竞争。 */
public final class EventJudge extends AttemptStore {
    public interface Lifecycle {
        void started(Task task, Instant at);

        void finished(Task task, Instant at, FormalResult result);

        void deferred(Task task, LocalDateTime next, boolean sameAttempt);
    }

    private final FormalProperties settings;
    private final Lifecycle lifecycle;

    public record Backlog(String status, long total, Instant oldestCreatedAt) {}

    /** 仅在管理员主动查询时聚合任务，不触发认领或恢复。 */
    public java.util.List<Backlog> backlog() {
        return jdbc.query(
                """
            SELECT status, COUNT(*), MIN(created_at) FROM judge_task
            WHERE status IN ('READY','RETRY_WAITING','RUNNING') GROUP BY status ORDER BY status
            """,
                (row, index) -> new Backlog(
                        row.getString(1),
                        row.getLong(2),
                        row.getObject(3, LocalDateTime.class).toInstant(ZoneOffset.UTC)));
    }

    public java.util.Map<String, Long> pendingCounts() {
        var counts = new java.util.TreeMap<String, Long>();
        for (var row : backlog()) counts.put(row.status(), row.total());
        return counts;
    }

    public EventJudge(
            JdbcTemplate jdbc,
            PlatformTransactionManager manager,
            UuidV7 ids,
            Clock clock,
            FormalProperties settings,
            Lifecycle lifecycle) {
        super(jdbc, manager, ids, clock);
        if (settings.maxAttempts() > 3)
            throw new IllegalArgumentException("RabbitMQ judge permits at most three attempts");
        this.settings = settings;
        this.lifecycle = lifecycle;
    }

    public String create(String submission, Instant accepted, long budgetNs, String trace, String parent) {
        var id = ids.next().toString();
        var deadline = FormalDeadline.resolved(accepted, Duration.ofNanos(budgetNs));
        var origin = LocalDateTime.ofInstant(accepted, ZoneOffset.UTC);
        jdbc.update(
                """
            INSERT INTO judge_task(id,submission_id,status,next_attempt_at,created_at,execution_budget_ns,deadline_at,trace_id,trace_parent)
            VALUES(?,?,'READY',?,?,?,?,?,?)
            """,
                id,
                submission,
                origin,
                origin,
                budgetNs,
                LocalDateTime.ofInstant(deadline.expiresAt(), ZoneOffset.UTC),
                trace,
                parent);
        return id;
    }

    public record Pending(Task claimed, Instant wakeAt) {}

    private record Locked(Task task, LocalDateTime due, LocalDateTime until, boolean waiting) {}

    public Pending inspect(String id, int attempt, boolean claim) {
        return transaction.execute(status -> {
            var rows = jdbc.query(
                    """
                SELECT t.id,t.submission_id,t.attempt_no,t.lease_token,t.created_at,t.trace_id,t.trace_parent,
                       t.execution_budget_ns,t.next_attempt_at,t.lease_until,a.status='WAITING_NODE' AS waiting
                FROM judge_task t
                LEFT JOIN judge_attempt a ON a.task_id=t.id AND a.attempt_no=t.attempt_no
                WHERE t.id=? AND t.status IN ('READY','RETRY_WAITING','RUNNING') FOR UPDATE
                """,
                    (rs, n) -> new Locked(
                            readTask(rs, n),
                            rs.getObject("next_attempt_at", LocalDateTime.class),
                            rs.getObject("lease_until", LocalDateTime.class),
                            rs.getBoolean("waiting")),
                    id);
            if (rows.isEmpty()) return null;
            var row = rows.getFirst();
            var task = row.task();
            boolean active = row.until() != null;
            int expected = (active || row.waiting()) ? task.attemptNo() : task.attemptNo() + 1;
            if (attempt != expected) return null;
            var now = clock.instant();
            var deadline = task.deadline();
            if (!now.isBefore(deadline.expiresAt()) || (!active && !deadline.canStart(now))) {
                var expiring = active ? task : startAttempt(task, Duration.ZERO);
                finishLocked(expiring, deadline, now, null, null, "JUDGE_BUDGET_UNAVAILABLE", null);
                return null;
            }
            if (active) {
                var until = row.until().toInstant(ZoneOffset.UTC);
                if (!now.isBefore(until)) {
                    finishLocked(
                            task,
                            deadline,
                            now,
                            null,
                            null,
                            LEASE_EXPIRED,
                            attempt < settings.maxAttempts() ? Duration.ofSeconds(attempt == 1 ? 1 : 5) : null);
                    return null;
                }
                return new Pending(null, until.isBefore(deadline.expiresAt()) ? until : deadline.expiresAt());
            }
            if (!claim || now.isBefore(row.due().toInstant(ZoneOffset.UTC)))
                return new Pending(
                        null, deadline.expiresAt().minus(deadline.budget()).plusMillis(1));
            return new Pending(startAttempt(task, settings.leaseDuration()), deadline.expiresAt());
        });
    }

    @Override
    void started(Task task, Instant at) {
        lifecycle.started(task, at);
    }

    @Override
    void finished(Task task, Instant at, FormalResult result, String failure) {
        lifecycle.finished(task, at, result);
    }

    @Override
    void deferred(Task task, LocalDateTime next, boolean sameAttempt) {
        lifecycle.deferred(task, next, sameAttempt);
    }
}
