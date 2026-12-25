package com.cherryoj.judging.formal;

import com.cherryoj.contract.judging.FormalResult;
import com.cherryoj.contract.judging.JudgeInput;
import com.cherryoj.contract.judging.ProblemTestData;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.problem.ProblemTestDataClient;
import com.cherryoj.judging.problem.ProblemTestDataException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "cherry.formal.enabled", havingValue = "true")
public class FormalAttemptRunner {
    private final AttemptStore store;
    private final JudgeInputClient judgeInputs;
    private final JudgeNodeRouter router;
    private final JudgeGateway judge;
    private final ProblemTestDataClient testData;
    private final FormalProperties properties;
    private final Clock clock;
    private final LanguageCatalog languages;

    public FormalAttemptRunner(
            AttemptStore store,
            JudgeInputClient judgeInputs,
            JudgeNodeRouter router,
            JudgeGateway judge,
            ProblemTestDataClient testData,
            FormalProperties properties,
            Clock clock,
            LanguageCatalog languages) {
        this.store = store;
        this.judgeInputs = judgeInputs;
        this.router = router;
        this.judge = judge;
        this.testData = testData;
        this.properties = properties;
        this.clock = clock;
        this.languages = languages;
    }

    public void execute(AttemptStore.Task task) {
        Instant createdAt = task.createdAt().toInstant(ZoneOffset.UTC);
        FormalDeadline deadline = task.deadline();
        try {
            deadline.requireTime(clock.instant());
            if (task.attemptNo() > properties.maxAttempts()) throw new FormalFailure("JUDGE_ATTEMPTS_EXHAUSTED");
            JudgeInput judgeInput = judgeInputs.get(task.submissionId(), task.traceParent());
            JudgeInputValidator.validate(judgeInput, task.submissionId(), languages);
            // 重试也要按冻结指纹重新解析地址与执行预算。
            deadline.requireTime(clock.instant());
            var data = resolveTestData(judgeInput, task.traceParent());
            Duration budget = executionBudget(judgeInput, data);
            if (task.executionBudgetNs() == null) {
                deadline = FormalDeadline.resolved(createdAt, budget);
                if (!store.recordBudget(task, deadline)) return;
            } else if (!deadline.budget().equals(budget)) {
                throw new FormalFailure("JUDGE_BUDGET_UNAVAILABLE");
            }
            deadline.requireTime(clock.instant());
            // 派发时选负载最低且健康的在线节点，重试时尽量避开本任务此前失败的节点。
            var lease = router.acquire(
                    judgeInput.languageId(), JudgeNodeRouter.Workload.FORMAL, store.failedNodeIds(task.id()));
            if (lease == null) {
                if (!router.hasOnline(judgeInput.languageId())) throw new FormalFailure("NO_MATCHING_JUDGE_NODE");
                store.awaitCapacity(task, deadline);
                return;
            }
            FormalResult result;
            try (lease) {
                if (!store.recordNode(task, lease.node().nodeId())
                        || Thread.currentThread().isInterrupted()) return;
                deadline.requireTime(clock.instant());
                try {
                    var received = judge.judge(
                            lease.node().endpoint(),
                            new JudgeGateway.JudgeRequest(
                                    judgeInput.submissionId(),
                                    judgeInput.problemId(),
                                    data.location(),
                                    judgeInput.languageId(),
                                    judgeInput.completeSource(),
                                    judgeInput.solutionSource(),
                                    judgeInput.effectiveLimits(),
                                    "submit"),
                            task.traceParent(),
                            deadline.budget());
                    if (Thread.currentThread().isInterrupted()) return;
                    if (received == null) throw new FormalFailure("INVALID_JUDGE_RESULT");
                    if ("SE".equals(received.verdict())) throw new FormalFailure("JUDGE_SYSTEM_ERROR");
                    if (!judgeInput.testDataDigest().equals(received.testDataDigest()))
                        throw new FormalFailure("TEST_DATA_INVALID");
                    result =
                            FormalResultMapper.toLifecycleResult(received, data.testcaseCount(), judgeInput, languages);
                } catch (JudgeGateway.JudgeCallException error) {
                    if (Thread.currentThread().isInterrupted() || error.fault() == JudgeGateway.Fault.CANCELLED) return;
                    if (error.fault() == JudgeGateway.Fault.NODE) lease.markFailed();
                    throw error;
                } catch (RuntimeException error) {
                    if (!Thread.currentThread().isInterrupted()) lease.markFailed();
                    throw error;
                }
                if (Thread.currentThread().isInterrupted()) return;
                lease.markSucceeded();
            }
            if (Thread.currentThread().isInterrupted()) return;
            store.finish(task, deadline, result, judgeInput.testDataDigest(), null, null);
        } catch (Exception error) {
            if (Thread.currentThread().isInterrupted()) return;
            String code = "JUDGE_EXECUTION_FAILED";
            boolean retry = task.attemptNo() < properties.maxAttempts();
            if (error instanceof JudgeGateway.JudgeCallException call) {
                if (call.fault() != JudgeGateway.Fault.NODE) code = call.getMessage();
                if (call.fault() == JudgeGateway.Fault.REQUEST) retry = false;
            } else if (error instanceof FormalFailure failure) {
                code = failure.getMessage();
                retry = retry
                        && switch (code) {
                            case "INVALID_JUDGE_INPUT", "JUDGE_BUDGET_UNAVAILABLE", FormalDeadline.EXPIRED -> false;
                            default -> true;
                        };
            }
            store.finish(
                    task, deadline, null, null, code, retry ? Duration.ofSeconds(task.attemptNo() == 1 ? 1 : 5) : null);
        }
    }

    private Duration executionBudget(JudgeInput input, ProblemTestData data) {
        try {
            return Duration.ofNanos(properties.formalBudgetNs(
                    languages.requiresCompilation(input.languageId()),
                    input.effectiveLimits().cpuNs(),
                    input.effectiveLimits().clockNs(),
                    data.testcaseCount()));
        } catch (ArithmeticException | IllegalArgumentException invalid) {
            throw new FormalFailure("JUDGE_BUDGET_UNAVAILABLE");
        }
    }

    private ProblemTestData resolveTestData(JudgeInput input, String trace) {
        try {
            var data = testData.byDigest(input.problemId(), input.testDataDigest(), trace);
            if (!input.testDataDigest().equals(data.digest())) throw new FormalFailure("TEST_DATA_INVALID");
            return data;
        } catch (ProblemTestDataException error) {
            throw new FormalFailure(error.code());
        }
    }
}
