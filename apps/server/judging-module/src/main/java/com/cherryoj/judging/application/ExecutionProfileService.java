package com.cherryoj.judging.application;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.contract.judging.ProblemTestData;
import com.cherryoj.contract.judging.ResolvedLanguageLimits;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.problem.ProblemTestDataClient;
import com.cherryoj.judging.problem.ProblemTestDataException;
import com.cherryoj.judging.trial.CustomRunProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

@Service
public class ExecutionProfileService {
    private static final Logger LOGGER = LoggerFactory.getLogger(ExecutionProfileService.class);

    private final JudgingReadinessService readiness;
    private final FormalProperties budgets;
    private final ProblemTestDataClient testData;
    private final LanguageCatalog languages;
    private final CustomRunProperties customRun;
    private final ObjectMapper json;

    public ExecutionProfileService(
            JudgingReadinessService readiness,
            FormalProperties budgets,
            ProblemTestDataClient testData,
            LanguageCatalog languages,
            CustomRunProperties customRun,
            ObjectMapper json) {
        this.readiness = readiness;
        this.budgets = budgets;
        this.testData = testData;
        this.languages = languages;
        this.customRun = customRun;
        this.json = json;
    }

    public ExecutionProfile resolve(String problemId, String languageId, Purpose purpose, String trace) {
        ProblemTestData data = currentTestData(problemId, trace);
        ResolvedLanguageLimits limits = readiness.onlineLimits(
                problemId, languageId, data.digest(), data.maxTestcaseIoBytes(), data.limitSetId());
        if (limits == null) throw new Rejected(Reason.NOT_READY);

        boolean trial = purpose == Purpose.TRIAL;
        long budget;
        try {
            boolean compile = languages.requiresCompilation(languageId);
            budget = trial
                    ? budgets.executionBudget(compile, limits.cpuNs(), limits.clockNs(), 1)
                            .toNanos()
                    : budgets.formalBudgetNs(compile, limits.cpuNs(), limits.clockNs(), data.testcaseCount());
        } catch (ArithmeticException | IllegalArgumentException invalid) {
            throw new Rejected(Reason.NOT_READY);
        }
        if (trial && budget > customRun.maxExecutionBudget().toNanos()) {
            throw new Rejected(Reason.TRIAL_BUDGET_EXCEEDED);
        }
        // 冻结契约保留推导证据的原始字段，写提交和读回执行时都要核对它。
        return new ExecutionProfile(
                problemId,
                languageId,
                limits.calibrationId(),
                new JudgeLimits(limits.cpuNs(), limits.memoryBytes(), limits.clockNs()),
                limits.limitSource(),
                limits.limitDerivation() == null ? null : json.valueToTree(limits.limitDerivation()),
                budget,
                data.digest());
    }

    private ProblemTestData currentTestData(String problemId, String trace) {
        try {
            return testData.current(problemId, trace);
        } catch (ProblemTestDataException error) {
            LOGGER.atWarn()
                    .addKeyValue("event", "judging.profile.test_data_unavailable")
                    .addKeyValue("problemId", problemId)
                    .addKeyValue("reason", error.code())
                    .log("judging.profile.test_data_unavailable");
            throw new Rejected(Reason.NOT_READY);
        }
    }

    public enum Purpose {
        FORMAL,
        TRIAL
    }

    public enum Reason {
        NOT_READY,
        TRIAL_BUDGET_EXCEEDED
    }

    public static final class Rejected extends RuntimeException {
        private final Reason reason;

        Rejected(Reason reason) {
            this.reason = reason;
        }

        public Reason reason() {
            return reason;
        }
    }
}
