package com.cherryoj.problem.integration.judging;

import com.cherryoj.contract.judging.JudgingDtos;
import java.util.List;

/** 题目侧需要的限制与就绪操作。管理员编号来自已鉴权的入口。 */
public interface JudgingClient {

    void prepareLimits(JudgingDtos.PrepareLimitsRequest request, String admin, String traceparent);

    boolean testDataInUse(String problemId, String testDataDigest);

    JudgingDtos.ProblemReadiness problemReadiness(JudgingDtos.ProblemReadinessRequest request, String limitSetId);

    JudgingDtos.AdminReadinessBatch adminReadinessBatch(
            JudgingDtos.ProblemReadinessRequest request, String limitSetId, String admin);

    JudgingDtos.LanguageLimitsList limits(
            String problemId,
            List<String> languageIds,
            String testDataDigest,
            long maxTestcaseIoBytes,
            String limitSetId,
            String admin);

    JudgingDtos.Calibration calibrate(
            JudgingDtos.CalibrationRequest request,
            String limitSetId,
            String admin,
            String traceparent,
            java.util.function.BooleanSupplier stillApproved);

    void setLimits(JudgingDtos.SetProblemLimitsRequest request, String limitSetId, String admin, String traceparent);

    void revokeOverride(JudgingDtos.OverrideRemoval target, String limitSetId, String admin, String traceparent);
}
