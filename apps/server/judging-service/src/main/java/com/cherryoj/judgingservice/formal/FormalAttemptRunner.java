package com.cherryoj.judgingservice.formal;

import com.cherryoj.judgingservice.application.JudgeNodeRouter;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.problem.ProblemTestData;
import com.cherryoj.judgingservice.problem.ProblemTestDataClient;
import com.cherryoj.judgingservice.problem.ProblemTestDataException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "cherry.formal.enabled", havingValue = "true")
class FormalAttemptRunner {
    private final FormalTaskStore store;
    private final JudgeInputClient judgeInputs;
    private final JudgeNodeRouter router;
    private final JudgeGateway judge;
    private final ProblemTestDataClient testData;
    private final FormalProperties properties;
    private final Clock clock;
    private final LanguageCatalog languages;

    FormalAttemptRunner(
            FormalTaskStore store,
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

    void execute(FormalTaskStore.Task task) {
        Instant deadline = task.createdAt().toInstant(ZoneOffset.UTC).plus(properties.deadline());
        try {
            if (!clock.instant().isBefore(deadline)) throw new FormalFailure("JUDGE_DEADLINE_EXCEEDED");
            if (task.attemptNo() > properties.maxAttempts()) throw new FormalFailure("JUDGE_ATTEMPTS_EXHAUSTED");
            JudgeInput judgeInput = judgeInputs.get(task.submissionId(), task.traceParent());
            JudgeInputValidator.validate(judgeInput, task.submissionId(), languages);
            // 只有旧输入缺少指纹时才使用当前数据。包括重试在内，预算始终按本次解析到的目录重算。
            var data = resolveTestData(judgeInput, task.traceParent());
            Duration budget;
            try {
                budget = properties.executionBudget(
                        languages.requiresCompilation(judgeInput.languageId()),
                        judgeInput.effectiveLimits().cpuNs(),
                        judgeInput.effectiveLimits().clockNs(),
                        data.testcaseCount());
            } catch (ArithmeticException | IllegalArgumentException error) {
                throw new FormalFailure("JUDGE_BUDGET_UNAVAILABLE");
            }
            if (budget.isNegative()
                    || budget.isZero()
                    || clock.instant().plus(budget).isAfter(deadline))
                throw new FormalFailure("JUDGE_BUDGET_UNAVAILABLE");
            // 派发时选负载最低且健康的在线节点，重试时尽量避开本任务此前失败的节点。
            var lease = router.acquire(
                    judgeInput.languageId(), JudgeNodeRouter.Workload.FORMAL, store.failedNodeIds(task.id()));
            if (lease == null) throw new FormalFailure("NO_MATCHING_JUDGE_NODE");
            JudgeGateway.JudgeResult result;
            try (lease) {
                store.recordNode(task, lease.node().nodeId());
                try {
                    result = judge.judge(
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
                            budget);
                } catch (Exception error) {
                    // 线程中断多来自租约丢失或进程停机，不应把健康判题节点误标为故障。
                    if (!Thread.currentThread().isInterrupted()) lease.markFailed();
                    throw error;
                }
                if ("SE".equals(result.verdict())) {
                    lease.markFailed();
                    throw new FormalFailure("JUDGE_SYSTEM_ERROR");
                }
                if (judgeInput.testDataDigest() != null
                        && !judgeInput.testDataDigest().equals(result.testDataDigest())) {
                    lease.markFailed();
                    throw new FormalFailure("TEST_DATA_INVALID");
                }
                lease.markSucceeded();
            }
            if (Thread.currentThread().isInterrupted()) return;
            store.finish(
                    task,
                    FormalResultMapper.toLifecycleResult(result, data.testcaseCount(), judgeInput, languages),
                    result.testDataDigest(),
                    null,
                    null);
        } catch (Exception error) {
            if (Thread.currentThread().isInterrupted()) return;
            String code = error instanceof FormalFailure ? error.getMessage() : "JUDGE_EXECUTION_FAILED";
            boolean retry = task.attemptNo() < properties.maxAttempts()
                    && clock.instant().isBefore(deadline)
                    && !Set.of("INVALID_JUDGE_INPUT", "JUDGE_BUDGET_UNAVAILABLE")
                            .contains(code);
            store.finish(task, null, null, code, retry ? Duration.ofSeconds(task.attemptNo() == 1 ? 1 : 5) : null);
        }
    }

    private ProblemTestData resolveTestData(JudgeInput input, String trace) {
        try {
            if (input.testDataDigest() == null) return testData.current(input.problemId(), trace);
            var data = testData.byDigest(input.problemId(), input.testDataDigest(), trace);
            if (!input.testDataDigest().equals(data.digest())) throw new FormalFailure("TEST_DATA_INVALID");
            return data;
        } catch (ProblemTestDataException error) {
            throw new FormalFailure(error.code());
        }
    }
}
