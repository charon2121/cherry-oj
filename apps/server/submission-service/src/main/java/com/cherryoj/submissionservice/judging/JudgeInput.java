package com.cherryoj.submissionservice.judging;

import com.cherryoj.submissionservice.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.submissionservice.judging.ExecutionProfile.LimitDerivation;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import tools.jackson.databind.annotation.JsonDeserialize;

/**
 * 每份提交都冻结执行配置中的测试数据指纹，判题与重试只按该指纹取地址。
 * CORE 时 completeSource 是驱动文件，另冻结用户文件、它的摘要与前缀行数；ACM 时三者为 null，且不能出现在 JSON 里。
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record JudgeInput(
        String submissionId,
        String contractVersion,
        String problemId,
        String languageId,
        String completeSource,
        String sourceSha256,
        String solutionSource,
        String solutionSha256,
        Integer solutionPrefixLineCount,
        String languageCalibrationId,
        JudgeLimits effectiveLimits,
        String limitSource,
        // 契约要求 limitDerivation 始终出现：非 DERIVED 时写 null，不能像 CORE 字段那样省略
        @JsonInclude(JsonInclude.Include.ALWAYS) LimitDerivation limitDerivation,
        Instant createdAt,

        @JsonDeserialize(converter = TestDataDigestReader.class)
        String testDataDigest) {
    @Override
    public String toString() {
        return "JudgeInput[submissionId=" + submissionId + ", source=<redacted>]";
    }
}
