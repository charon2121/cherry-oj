package com.cherryoj.problemservice.integration.judging;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import java.time.LocalDateTime;
import java.util.EnumSet;
import java.util.List;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.annotation.JsonDeserialize;
import tools.jackson.databind.util.StdConverter;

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
            int testcaseCount,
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
            int testcaseCount,
            long cpuNs,
            long memoryBytes,
            @JsonInclude(JsonInclude.Include.ALWAYS) Long clockNs,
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

    public enum ReadinessCode {
        ONLINE_JUDGE_NODE,
        LANGUAGE,
        CALIBRATION,
        LIMIT_MODEL,
        EXECUTION_BUDGET
    }

    // 就绪结论和单项结果必须是 JSON 布尔值，禁止把数字或字符串转换为通过。
    static final class ReadinessFlagReader extends StdConverter<JsonNode, Boolean> {
        @Override
        public Boolean convert(JsonNode value) {
            if (!value.isBoolean()) throw new IllegalArgumentException("Invalid readiness flag");
            return value.booleanValue();
        }
    }

    public record ReadinessCheck(
            ReadinessCode code,

            @JsonProperty(required = true)
            @JsonSetter(nulls = Nulls.FAIL)
            @JsonDeserialize(converter = ReadinessFlagReader.class)
            boolean passed,

            String message) {}

    // 公开检查和作答选择器都不能信任缺项、重复或与明细矛盾的就绪结论。
    private static boolean consistentChecks(boolean ready, List<ReadinessCheck> checks) {
        if (checks == null) return false;
        var missing = EnumSet.allOf(ReadinessCode.class);
        boolean passed = true;
        for (var check : checks) {
            if (check == null
                    || !missing.remove(check.code())
                    || check.message() == null
                    || check.message().isBlank()) return false;
            passed &= check.passed();
        }
        return missing.isEmpty() && ready == passed;
    }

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

    public record Readiness(
            @JsonProperty(required = true)
            @JsonSetter(nulls = Nulls.FAIL)
            @JsonDeserialize(converter = ReadinessFlagReader.class)
            boolean ready,

            List<ReadinessCheck> checks,
            @JsonProperty(required = true) ResolvedLanguageLimits executionProfile) {
        public boolean consistent() {
            return ready == (executionProfile != null) && consistentChecks(ready, checks);
        }
    }

    public record ProblemReadinessRequest(
            String problemId,
            String testDataDigest,
            int testcaseCount,
            long maxTestcaseIoBytes,
            List<String> languageIds) {}

    public record ProblemLanguageReadiness(
            String languageId,

            @JsonProperty(required = true)
            @JsonSetter(nulls = Nulls.FAIL)
            @JsonDeserialize(converter = ReadinessFlagReader.class)
            boolean ready,

            List<ReadinessCheck> checks) {
        public boolean consistent() {
            return consistentChecks(ready, checks);
        }
    }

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
