package com.cherryoj.problem.application;

import com.cherryoj.contract.States.JobError;
import com.cherryoj.contract.States.JobStage;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.problem.application.AuthoringExecutor.Outcome;
import com.cherryoj.problem.persistence.AuthoringMapper;
import com.cherryoj.problem.persistence.AuthoringMapper.Job;
import java.time.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 只处理投递指向的任务。工作进程丢失时只标记中断，重试仍由管理员发起。 */
public final class AuthoringAttempts {
    public interface Events extends AuthoringService.Notifications {
        void defer(String id, int attempt, LocalDateTime due);
    }

    private final AuthoringMapper jobs;
    private final AuthoringExecutor executor;
    private final Events events;
    private final Clock clock;
    private final TransactionTemplate transaction;

    AuthoringAttempts(
            AuthoringMapper jobs,
            AuthoringExecutor executor,
            Events events,
            Clock clock,
            PlatformTransactionManager manager) {
        this.jobs = jobs;
        this.executor = executor;
        this.events = events;
        this.clock = clock;
        this.transaction = new TransactionTemplate(manager);
    }

    private boolean owns(AuthoringMapper.Lease lease, String id, int attempt) {
        return id.equals(lease.jobId()) && attempt == lease.attempt();
    }

    public Instant recover(String id, int attempt) {
        return transaction.execute(tx -> {
            var lease = jobs.lockQueue();
            var job = jobs.lockAttempt(id);
            var now = DatabaseTime.utcMicros(clock);
            boolean owner = owns(lease, id, attempt);
            if (job != null && job.attempt() == attempt) {
                if (job.status() == JobStatus.QUEUED) return null;
                if (job.status() == JobStatus.RUNNING) {
                    if (owner && lease.leaseUntil().isAfter(now))
                        return lease.leaseUntil().toInstant(ZoneOffset.UTC);
                    jobs.finish(
                            id, attempt, JobStatus.FAILED, null, null, JobError.AUTHORING_INTERRUPTED, null, null, now);
                }
            }
            if (owner) jobs.release(id, attempt);
            events.settled(id, attempt);
            return null;
        });
    }

    public void execute(String id, int attempt, Runnable claimed) {
        Job job = transaction.execute(tx -> {
            var lease = jobs.lockQueue();
            var current = jobs.lockAttempt(id);
            if (current == null || current.attempt() != attempt || current.status() != JobStatus.QUEUED) return null;
            var now = DatabaseTime.utcMicros(clock);
            if (lease.jobId() != null) {
                events.defer(id, attempt, now.plusSeconds(3));
                return null;
            }
            var initial = switch (current.kind()) {
                case BUILD -> JobStage.INPUT;
                case VERIFY -> JobStage.VALIDATOR;
                case PROPOSAL -> JobStage.MODEL;
            };
            if (jobs.start(id, attempt, initial, now) != 1) throw new IllegalStateException("Authoring claim conflict");
            jobs.lease(id, attempt, now.plusMinutes(12));
            return current;
        });
        if (job == null) return;
        claimed.run();
        var outcome = executor.execute(
                job,
                () -> jobs.running(id, attempt),
                stage -> jobs.progress(id, attempt, stage, DatabaseTime.utcMicros(clock)));
        transaction.executeWithoutResult(tx -> {
            var lease = jobs.lockQueue();
            if (!owns(lease, id, attempt)) return;
            var current = jobs.lockAttempt(id);
            var now = DatabaseTime.utcMicros(clock);
            if (current != null && current.attempt() == attempt && current.status() == JobStatus.RUNNING) {
                var accepted =
                        lease.leaseUntil().isAfter(now) ? outcome : Outcome.failure(JobError.AUTHORING_INTERRUPTED);
                jobs.finish(
                        id,
                        attempt,
                        accepted.status(),
                        accepted.stage(),
                        accepted.data(),
                        accepted.error(),
                        accepted.report(),
                        accepted.archive(),
                        now);
            }
            jobs.release(id, attempt);
            events.settled(id, attempt);
        });
    }
}
