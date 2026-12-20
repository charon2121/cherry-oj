package com.cherryoj.problemservice.integration.judging;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.LocalDateTime;
import java.util.List;
import tools.jackson.databind.JsonNode;

public final class JudgingDtos {
    private JudgingDtos() {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PrepareLimitsRequest(
            String problemId,
            String limitSetId,
            String previousLimitSetId,
            String baseDigest,
            String testDataDigest,
            int testcaseCount,
            long maxTestcaseIoBytes,
            List<String> languageIds,
            List<String> calibrationIds) {}

    public record SetProblemLimitsRequest(
            String problemId,
            String languageId,
            String kind,
            long cpuNs,
            long memoryBytes,
            Long clockNs,
            String testDataDigest,
            long maxTestcaseIoBytes,
            String expectedCalibrationId) {}

    public record OverrideRemoval(String problemId, String languageId, String calibrationId, String testDataDigest) {}

    /**
     * 标定请求带着题目当前的测试数据地址与指纹：judging-service 用这个地址跑参考解，
     * 并要求判题结果里的数据指纹与 testDataDigest 一致，否则说明标定中途数据被替换，标定作废。
     * CORE：referenceSource 是驱动文件，referenceSolutionSource 是前缀 + 参考核心代码；ACM 两者都不带。
     * kind 区分基础标定与覆盖标定（docs/protocols/limits.md）。契约见 contracts/calibration.schema.json。
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record CalibrationRequest(
            String problemId,
            String languageId,
            String kind,
            String testDataLocation,
            String testDataDigest,
            long cpuNs,
            long memoryBytes,
            Long clockNs,
            String referenceSource,
            String referenceSolutionSource,
            Integer solutionPrefixLineCount) {}

    public record BenchmarkSummary(
            String sourceSha256, String verdict, Long maxCpuNs, Long maxMemoryBytes, Long maxClockNs) {}

    public record Calibration(
            String id,
            String problemId,
            String languageId,
            String kind,
            String status,
            Long cpuNs,
            Long memoryBytes,
            Long clockNs,
            String testDataDigest,
            BenchmarkSummary benchmarkSummary,
            String errorMessage,
            LocalDateTime createdAt,
            LocalDateTime updatedAt,
            long rowVersion) {}

    public record ReadinessCheck(String code, boolean passed, String message) {}
    /**
     * calibratedAt 是所依据那条标定的批准时间（UTC）；驱动代码或前缀晚于它修改时提示重新标定。
     * limitSource 与 limitDerivation 见 docs/protocols/limits.md；problem-service 不解读推导依据，原样接收。
     */
    public record ResolvedLanguageLimits(
            String calibrationId,
            long cpuNs,
            long memoryBytes,
            Long clockNs,
            String limitSource,
            JsonNode limitDerivation,
            LocalDateTime calibratedAt) {}

    public record Readiness(boolean ready, List<ReadinessCheck> checks, ResolvedLanguageLimits executionProfile) {}

    public record ProblemReadinessRequest(
            String problemId, String testDataDigest, long maxTestcaseIoBytes, List<String> languageIds) {}

    public record ProblemLanguageReadiness(String languageId, boolean ready, List<ReadinessCheck> checks) {}

    public record ProblemReadiness(List<ProblemLanguageReadiness> languages) {}

    public record AdminLanguageReadiness(String languageId, Readiness readiness) {}

    public record AdminReadinessBatch(List<AdminLanguageReadiness> languages) {}

    public record LanguageLimits(
            String languageId,
            String limitSource,
            Long cpuNs,
            Long memoryBytes,
            Long clockNs,
            String calibrationId,
            boolean cpuCapped,
            boolean memoryCapped,
            String unavailableReason,
            String method,
            @JsonInclude(JsonInclude.Include.NON_NULL) PreviousLanguageLimits previous) {}

    public record PreviousLanguageLimits(String kind, String method, long cpuNs, long memoryBytes, Long clockNs) {}

    public record LanguageLimitsList(List<LanguageLimits> languages) {}
}
