package com.cherryoj.server.submissions;

import static com.cherryoj.messaging.TaskMessage.Kind.JUDGE;

import com.cherryoj.judgingservice.formal.*;
import com.cherryoj.judgingservice.formal.AttemptStore.Task;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.messaging.*;
import com.cherryoj.submissionservice.application.SubmissionService;
import com.cherryoj.submissionservice.messaging.SubmissionResults;
import java.time.*;
import java.util.List;
import java.util.Map;
import java.util.concurrent.*;
import org.springframework.beans.factory.ObjectProvider;

final class JudgeTasks implements TaskHandler, EventJudge.Lifecycle, JudgeInputClient, AutoCloseable {
    private final SubmissionResults results;
    private final ObjectProvider<SubmissionService> submissions;
    private final ObjectProvider<EventJudge> store;
    private final ObjectProvider<FormalAttemptRunner> runner;
    private final FormalProperties settings;
    private final TaskOutbox outbox;
    private final ScheduledThreadPoolExecutor renewals = new ScheduledThreadPoolExecutor(
            2, Thread.ofPlatform().name("judge-renew-", 0).factory());

    JudgeTasks(
            SubmissionResults results,
            ObjectProvider<SubmissionService> submissions,
            ObjectProvider<EventJudge> store,
            ObjectProvider<FormalAttemptRunner> runner,
            FormalProperties settings,
            TaskOutbox outbox) {
        this.results = results;
        this.submissions = submissions;
        this.store = store;
        this.runner = runner;
        this.settings = settings;
        this.outbox = outbox;
        renewals.setRemoveOnCancelPolicy(true);
    }

    @Override
    public TaskMessage.Kind kind() {
        return JUDGE;
    }

    @Override
    public int concurrency() {
        return settings.parallelism();
    }

    @Override
    public JudgeInput get(String id, String trace) {
        var input = submissions.getObject().getJudgeInput(id);
        var limits = input.effectiveLimits();
        return new JudgeInput(
                input.submissionId(),
                input.contractVersion(),
                input.problemId(),
                input.languageId(),
                input.completeSource(),
                input.sourceSha256(),
                input.solutionSource(),
                input.solutionSha256(),
                input.solutionPrefixLineCount(),
                input.languageCalibrationId(),
                new JudgeGateway.JudgeLimits(limits.cpuNs(), limits.memoryBytes(), limits.clockNs()),
                input.limitSource(),
                input.limitDerivation(),
                input.createdAt(),
                input.testDataDigest());
    }

    @Override
    public boolean testDataInUse(String id, String digest, String trace) {
        return submissions
                .getObject()
                .testDataUsage(List.of(id), List.of(digest))
                .inUse();
    }

    @Override
    public void started(Task task, Instant at) {
        results.started(task.submissionId(), task.id(), task.attemptNo());
    }

    @Override
    public void finished(Task task, Instant at, Map<String, Object> result) {
        results.finished(task.submissionId(), task.id(), task.attemptNo(), at, result);
        outbox.settle(JUDGE, task.id(), task.attemptNo());
    }

    @Override
    public void deferred(Task task, LocalDateTime next, boolean sameAttempt) {
        if (sameAttempt) outbox.defer(JUDGE, task.id(), task.attemptNo(), next);
        else {
            outbox.settle(JUDGE, task.id(), task.attemptNo());
            outbox.enqueue(JUDGE, task.id(), task.attemptNo() + 1, next);
        }
    }

    @Override
    public Instant recover(TaskMessage message) {
        var state = store.getObject().inspect(message.taskId().toString(), message.attemptNo(), false);
        return state == null ? null : state.wakeAt();
    }

    @Override
    public void handle(TaskMessage message, Runnable claimed) {
        var tasks = store.getObject();
        var state = tasks.inspect(message.taskId().toString(), message.attemptNo(), true);
        if (state == null || state.claimed() == null) return;
        var task = state.claimed();
        claimed.run();
        var work = new FutureTask<Void>(() -> runner.getObject().execute(task), null);
        long interval = settings.leaseDuration().toMillis() / 3;
        var renewal = renewals.scheduleWithFixedDelay(
                () -> {
                    try {
                        if (!tasks.renew(task, settings.leaseDuration())) work.cancel(true);
                    } catch (RuntimeException failed) {
                        work.cancel(true);
                    }
                },
                interval,
                interval,
                TimeUnit.MILLISECONDS);
        try {
            // 独立线程接收租约丢失的中断，不能中断 RabbitMQ 分发线程。
            Thread.startVirtualThread(work);
            work.get();
        } catch (CancellationException expired) {
            // 已有按租约到期的恢复安排。
        } catch (InterruptedException interrupted) {
            work.cancel(true);
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Judge delivery interrupted");
        } catch (ExecutionException failed) {
            throw new IllegalStateException("Judge attempt failed", failed.getCause());
        } finally {
            renewal.cancel(false);
        }
    }

    @Override
    public void close() {
        renewals.shutdownNow();
    }
}
