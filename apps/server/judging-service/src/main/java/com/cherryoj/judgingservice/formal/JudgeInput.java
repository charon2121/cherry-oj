package com.cherryoj.judgingservice.formal;

import com.cherryoj.judgingservice.judge.JudgeGateway.JudgeLimits;
import com.cherryoj.judgingservice.limits.ResolvedLanguageLimits.Derivation;
import java.time.Instant;

/**
 * 契约见 contracts/judge-input.schema.json：新提交冻结测试数据指纹，不含测试数据地址；旧输入允许没有指纹。
 * CORE 时 completeSource 是驱动文件，另冻结用户文件、它的摘要与前缀行数；ACM 时三者都为 null。
 * 限制的来源与推导依据只用于追溯，判题只认 effectiveLimits。
 */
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
        Derivation limitDerivation,
        Instant createdAt,
        String testDataDigest) {
    @Override
    public String toString() {
        return "JudgeInput[submissionId=" + submissionId + ", source=<redacted>]";
    }
}
