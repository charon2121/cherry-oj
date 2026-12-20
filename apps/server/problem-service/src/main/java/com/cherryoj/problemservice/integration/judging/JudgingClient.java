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
     * testDataDigest 是题目当前测试数据的指纹：标定记录的指纹对不上就视为过期。maxTestcaseIoBytes 是当前数据里单个测试点
     * 输入加输出的最大字节数，judging-service 推导其他语言的限制时要用（docs/protocols/limits.md）。
     */
    JudgingDtos.Readiness readiness(
            String problemId,
            String languageId,
            String testDataDigest,
            long maxTestcaseIoBytes,
            String limitSetId,
            CallUser admin,
            String traceparent);
}
