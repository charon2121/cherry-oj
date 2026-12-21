package com.cherryoj.problemservice.application;

import com.cherryoj.contract.States.JobError;
import com.cherryoj.contract.States.JobStage;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.problemservice.persistence.AuthoringMapper;
import com.cherryoj.problemservice.persistence.AuthoringMapper.Job;
import java.time.Clock;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 每次执行只持有自己的租约。取消后再重试，旧进程不能覆盖新尝试的状态或释放其租约。 */
@Component
final class AuthoringQueue {
    record Outcome(JobStatus status, JobStage stage, String data, JobError error, String report, byte[] archive) {
        static Outcome success(String data, String report, byte[] archive) {
            return new Outcome(JobStatus.SUCCEEDED, JobStage.COMPLETE, data, null, report, archive);
        }

        static Outcome failure(JobError code) {
            return new Outcome(JobStatus.FAILED, null, null, code, null, null);
        }
    }

    private final AuthoringMapper jobs;
    private final Clock clock;
    private final TransactionTemplate transactions;

    AuthoringQueue(AuthoringMapper jobs, Clock clock, PlatformTransactionManager manager) {
        this.jobs = jobs;
        this.clock = clock;
        transactions = new TransactionTemplate(manager);
    }

    Job claim() {
        return transactions.execute(tx -> {
            var lease = jobs.lockQueue();
            var now = DatabaseTime.utcMicros(clock);
            if (lease.jobId() != null) {
                if (lease.leaseUntil().isAfter(now)) return null;
                jobs.finish(
                        lease.jobId(),
                        lease.attempt(),
                        JobStatus.FAILED,
                        null,
                        null,
                        JobError.AUTHORING_INTERRUPTED,
                        null,
                        null,
                        now);
                jobs.release(lease.jobId(), lease.attempt());
            }
            var job = jobs.next();
            if (job == null) return null;
            jobs.lease(job.id(), job.attempt(), now.plusMinutes(12));
            JobStage initial = switch (job.kind()) {
                case BUILD -> JobStage.INPUT;
                case PROPOSAL -> JobStage.MODEL;
            };
            if (jobs.start(job.id(), job.attempt(), initial, now) != 1) {
                throw new IllegalStateException("Authoring attempt could not start");
            }
            return job;
        });
    }

    boolean running(Job job) {
        return jobs.running(job.id(), job.attempt());
    }

    void progress(Job job, JobStage stage) {
        jobs.progress(job.id(), job.attempt(), stage, DatabaseTime.utcMicros(clock));
    }

    void finish(Job job, Outcome outcome) {
        transactions.executeWithoutResult(tx -> {
            jobs.lockQueue();
            jobs.finish(
                    job.id(),
                    job.attempt(),
                    outcome.status(),
                    outcome.stage(),
                    outcome.data(),
                    outcome.error(),
                    outcome.report(),
                    outcome.archive(),
                    DatabaseTime.utcMicros(clock));
            jobs.release(job.id(), job.attempt());
        });
    }
}
