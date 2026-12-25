package com.cherryoj.contract.judging;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.ReadinessCode;
import com.cherryoj.validation.Utf8Size;
import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.annotation.Nulls;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.annotation.JsonDeserialize;
import tools.jackson.databind.util.StdConverter;

public final class JudgingDtos {
    private JudgingDtos() {}

    public record ProblemReadinessRequest(
            @NotBlank @Pattern(regexp = States.UUID_PATTERN) String problemId,

            @NotBlank @Pattern(regexp = States.TEST_DATA_DIGEST)
            String testDataDigest,

            @Min(1) @Max(1000) int testcaseCount,
            @Min(0) long maxTestcaseIoBytes,

            @jakarta.validation.constraints.NotNull @Size(min = 1, max = 32)
            List<@NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String> languageIds) {
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        public static ProblemReadinessRequest fromJson(JsonNode body) {
            if (!body.isObject() || body.size() != 5) throw new IllegalArgumentException("Invalid readiness request");
            return new ProblemReadinessRequest(
                    text(body.required("problemId")),
                    text(body.required("testDataDigest")),
                    readTestcaseCount(body),
                    integer(body.required("maxTestcaseIoBytes")),
                    stringValues(body.required("languageIds")));
        }
    }

    public record AdminLanguageReadiness(String languageId, Readiness readiness) {}

    public record AdminReadinessBatch(List<AdminLanguageReadiness> languages) {
        /** 公开作答只需要检查结论，不返回标定记录或推导参数。 */
        public ProblemReadiness publicView() {
            return new ProblemReadiness(languages.stream()
                    .map(row -> new ProblemLanguageReadiness(
                            row.languageId(),
                            row.readiness().ready(),
                            row.readiness().checks()))
                    .toList());
        }
    }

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

    public record OverrideRemoval(String problemId, String languageId, String calibrationId, String testDataDigest) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PrepareLimitsRequest(
            @NotBlank @Pattern(regexp = States.UUID_PATTERN) String problemId,
            @NotBlank @Pattern(regexp = States.UUID_PATTERN) String limitSetId,
            @Pattern(regexp = States.UUID_PATTERN) String previousLimitSetId,

            @NotBlank @Pattern(regexp = States.TEST_DATA_DIGEST)
            String baseDigest,

            @NotBlank @Pattern(regexp = States.TEST_DATA_DIGEST)
            String testDataDigest,

            @Min(1) @Max(1000) int testcaseCount,
            @Min(0) long maxTestcaseIoBytes,
            List<@NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String> languageIds,
            List<@NotBlank @Pattern(regexp = States.UUID_PATTERN) String> calibrationIds) {
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        public static PrepareLimitsRequest fromJson(JsonNode body) {
            boolean previous = body.has("previousLimitSetId");
            if (!body.isObject() || body.size() != (previous ? 9 : 8))
                throw new IllegalArgumentException("Invalid limit preparation");
            return new PrepareLimitsRequest(
                    text(body.required("problemId")),
                    text(body.required("limitSetId")),
                    previous ? text(body.required("previousLimitSetId")) : null,
                    text(body.required("baseDigest")),
                    text(body.required("testDataDigest")),
                    readTestcaseCount(body),
                    integer(body.required("maxTestcaseIoBytes")),
                    uniqueValues(body.required("languageIds")),
                    uniqueValues(body.required("calibrationIds")));
        }

        private static List<String> uniqueValues(JsonNode array) {
            var values = stringValues(array);
            if (new HashSet<>(values).size() != values.size()) throw new IllegalArgumentException("Duplicate value");
            return values;
        }
    }

    public record SetProblemLimitsRequest(
            @NotBlank @Pattern(regexp = States.UUID_PATTERN) String problemId,
            @Min(1) @Max(1000) int testcaseCount,
            @Min(0) long maxTestcaseIoBytes,

            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

            @NotBlank @Pattern(regexp = States.CalibrationKind.PATTERN)
            String kind,

            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @Min(1) Long clockNs,

            @NotBlank @Pattern(regexp = States.TEST_DATA_DIGEST)
            String testDataDigest,

            @Pattern(regexp = States.UUID_PATTERN) String expectedCalibrationId) {

        // 拒绝缺失的前置条件、附带的参考程序以及会被 Jackson 截断的小数。
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        public static SetProblemLimitsRequest fromJson(JsonNode body) {
            if (!body.isObject() || body.size() != 10) throw new IllegalArgumentException("Invalid limits request");
            var clock = body.required("clockNs");
            var expected = body.required("expectedCalibrationId");
            return new SetProblemLimitsRequest(
                    text(body.required("problemId")),
                    readTestcaseCount(body),
                    integer(body.required("maxTestcaseIoBytes")),
                    text(body.required("languageId")),
                    text(body.required("kind")),
                    integer(body.required("cpuNs")),
                    integer(body.required("memoryBytes")),
                    clock.isNull() ? null : integer(clock),
                    text(body.required("testDataDigest")),
                    expected.isNull() ? null : text(expected));
        }
    }

    public static String text(JsonNode node) {
        if (!node.isString()) throw new IllegalArgumentException("Expected a string");
        return node.stringValue();
    }

    public static List<String> stringValues(JsonNode array) {
        if (!array.isArray() || array.size() < 1 || array.size() > 32)
            throw new IllegalArgumentException("Expected 1 to 32 values");
        var values = new ArrayList<String>();
        for (var node : array) values.add(text(node));
        return List.copyOf(values);
    }

    public static long integer(JsonNode value) {
        if (!value.isIntegralNumber() || !value.canConvertToLong())
            throw new IllegalArgumentException("Expected a 64-bit integer");
        return value.longValue();
    }

    private static int readTestcaseCount(JsonNode body) {
        return Math.toIntExact(integer(body.required("testcaseCount")));
    }

    /**
     * testDataLocation 与 testDataDigest 是 题目模块 此刻给出的；判题结果里的指纹必须与之一致。
     * CORE：referenceSource 是驱动文件，referenceSolutionSource 是前缀 + 参考核心代码，两个 CORE 字段同时出现或同时缺席。
     * kind 区分基础标定与覆盖标定（docs/protocols/limits.md）。契约见 contracts/calibration.schema.json。
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record CalibrationRequest(
            @NotBlank @Pattern(regexp = States.UUID_PATTERN) String problemId,

            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

            @NotBlank @Pattern(regexp = States.CalibrationKind.PATTERN)
            String kind,

            @NotBlank @Size(max = 2048) String testDataLocation,

            @NotBlank @Pattern(regexp = States.TEST_DATA_DIGEST)
            String testDataDigest,

            @Min(1) @Max(1000) int testcaseCount,
            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @JsonInclude(JsonInclude.Include.ALWAYS) @Min(1) Long clockNs,

            @NotBlank @Utf8Size(max = ExecutionLimits.MAX_DRIVER_BYTES)
            String referenceSource,

            @Utf8Size(min = 1, max = ExecutionLimits.MAX_SOLUTION_BYTES)
            String referenceSolutionSource,

            @Min(0) Integer solutionPrefixLineCount) {
        @Override
        public String toString() {
            return "CalibrationRequest[problemId=" + problemId + ", languageId=" + languageId + ", source=<redacted>]";
        }

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        public static CalibrationRequest fromJson(JsonNode body) {
            boolean core = body.has("referenceSolutionSource");
            if (!body.isObject() || body.size() != (core ? 12 : 10))
                throw new IllegalArgumentException("Invalid calibration request");
            var clock = body.required("clockNs");
            return new CalibrationRequest(
                    text(body.required("problemId")),
                    text(body.required("languageId")),
                    text(body.required("kind")),
                    text(body.required("testDataLocation")),
                    text(body.required("testDataDigest")),
                    readTestcaseCount(body),
                    integer(body.required("cpuNs")),
                    integer(body.required("memoryBytes")),
                    clock.isNull() ? null : integer(clock),
                    text(body.required("referenceSource")),
                    core ? text(body.required("referenceSolutionSource")) : null,
                    core ? Math.toIntExact(integer(body.required("solutionPrefixLineCount"))) : null);
        }
    }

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

    /**
     * 一门语言在这道题上的限制及其来源，管理端运行限制页用（docs/protocols/limits.md）。解析不出限制时来源与各限制为 null，
     * unavailableReason 给出原因：NO_CALIBRATION、NO_LIMIT_MODEL 或 BASE_LIMIT_MODEL_REMOVED。
     */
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
