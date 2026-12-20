package com.cherryoj.problemservice.integration.judging;

import com.cherryoj.identity.token.CallUser;
import java.util.List;

/** 代表管理员调用 judging-service：admin 原样转发到调用令牌的 user。 */
public interface JudgingClient {

    void prepareLimits(JudgingDtos.PrepareLimitsRequest request, CallUser admin, String traceparent);

    boolean testDataInUse(String problemId, String testDataDigest);

    JudgingDtos.ProblemReadiness problemReadiness(
            JudgingDtos.ProblemReadinessRequest request, String limitSetId, String traceparent);

    JudgingDtos.AdminReadinessBatch adminReadinessBatch(
            JudgingDtos.ProblemReadinessRequest request, String limitSetId, CallUser admin, String traceparent);

    JudgingDtos.LanguageLimitsList limits(
            String problemId,
            List<String> languageIds,
            String testDataDigest,
            long maxTestcaseIoBytes,
            String limitSetId,
            CallUser admin,
            String traceparent);

    JudgingDtos.Calibration calibrate(
            JudgingDtos.CalibrationRequest request, String limitSetId, CallUser admin, String traceparent);

    void setLimits(JudgingDtos.SetProblemLimitsRequest request, String limitSetId, CallUser admin, String traceparent);

    void revokeOverride(JudgingDtos.OverrideRemoval target, String limitSetId, CallUser admin, String traceparent);

    /**
     * 指纹、最大单点 I/O 和测试点数来自同一份数据，分别用于核对限制、推导限制和检查整题执行预算。
     */
    JudgingDtos.Readiness readiness(
            String problemId,
            String languageId,
            String testDataDigest,
            long maxTestcaseIoBytes,
            int testcaseCount,
            String limitSetId,
            CallUser admin,
            String traceparent);
}
