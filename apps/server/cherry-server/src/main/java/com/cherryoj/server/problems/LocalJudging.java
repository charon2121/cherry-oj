package com.cherryoj.server.problems;

import com.cherryoj.contract.judging.JudgingDtos.*;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.CalibrationService;
import com.cherryoj.judging.application.JudgingReadinessService;
import com.cherryoj.problem.integration.judging.JudgingClient;
import com.cherryoj.problem.integration.judging.JudgingFailures;
import com.cherryoj.submission.application.SubmissionService;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;

/** 转换题目侧需要的失败语义，公开查询只返回裁剪后的就绪信息。 */
record LocalJudging(
        JudgingReadinessService readiness,
        CalibrationService calibrations,
        ObjectProvider<SubmissionService> submissions)
        implements JudgingClient {
    @Override
    public void prepareLimits(PrepareLimitsRequest request, String admin, String trace) {
        write(() -> calibrations.prepareLimits(request, admin, trace));
    }

    @Override
    public void setLimits(SetProblemLimitsRequest request, String set, String admin, String trace) {
        write(() -> calibrations.setLimits(request, admin, trace, set));
    }

    @Override
    public void revokeOverride(OverrideRemoval target, String set, String admin, String trace) {
        write(() -> calibrations.revokeOverride(target, admin, trace, set));
    }

    private static void write(Runnable action) {
        try {
            action.run();
        } catch (JudgingApiException error) {
            throw JudgingFailures.from(error.kind(), error.code());
        }
    }

    @Override
    public Calibration calibrate(CalibrationRequest request, String set, String admin, String trace) {
        try {
            return calibrations.calibrate(request, admin, trace, set);
        } catch (JudgingApiException error) {
            throw JudgingFailures.from(error.kind(), error.code());
        }
    }

    @Override
    public LanguageLimitsList limits(
            String id, List<String> languages, String digest, long io, String set, String admin, String trace) {
        return readiness.limits(id, languages, digest, io, set);
    }

    @Override
    public Readiness readiness(
            String id, String language, String digest, long io, int count, String set, String admin, String trace) {
        return readiness.readiness(id, language, digest, count, io, set);
    }

    @Override
    public AdminReadinessBatch adminReadinessBatch(
            ProblemReadinessRequest request, String set, String admin, String trace) {
        return readiness.readinessBatch(request, set);
    }

    @Override
    public ProblemReadiness problemReadiness(ProblemReadinessRequest request, String set, String trace) {
        return readiness.readinessBatch(request, set).publicView();
    }

    @Override
    public boolean testDataInUse(String id, String digest) {
        return submissions.getObject().testDataInUse(id, digest);
    }
}
