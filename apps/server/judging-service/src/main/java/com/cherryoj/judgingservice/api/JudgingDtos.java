package com.cherryoj.judgingservice.api;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.ReadinessCode;
import com.cherryoj.http.Utf8Size;
import com.cherryoj.judgingservice.limits.LimitSetting;
import com.cherryoj.judgingservice.limits.ResolvedLanguageLimits;
import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import tools.jackson.databind.JsonNode;

public final class JudgingDtos {
    public record ProblemReadinessRequest(
            @NotBlank @Pattern(regexp = UUID_PATTERN) String problemId,
            @NotBlank @Pattern(regexp = SHA_PATTERN) String testDataDigest,
            @Min(1) @Max(1000) int testcaseCount,
            @jakarta.validation.constraints.NotNull @Min(0) Long maxTestcaseIoBytes,

            @jakarta.validation.constraints.NotNull @Size(min = 1, max = 32)
            List<@NotBlank @Pattern(regexp = LANGUAGE_PATTERN) String> languageIds) {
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
        ProblemReadiness publicView() {
            return new ProblemReadiness(languages.stream()
                    .map(row -> new ProblemLanguageReadiness(
                            row.languageId(),
                            row.readiness().ready(),
                            row.readiness().checks()))
                    .toList());
        }
    }

    public record ProblemLanguageReadiness(String languageId, boolean ready, List<ReadinessCheck> checks) {}

    public record ProblemReadiness(List<ProblemLanguageReadiness> languages) {}

    private JudgingDtos() {}

    public static final String UUID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
    public static final String SHA_PATTERN = "^[a-f0-9]{64}$";
    public static final String LANGUAGE_PATTERN = States.LANGUAGE_ID_PATTERN;
    public static final String KIND_PATTERN = "^(BASE|OVERRIDE)$";

    public record OverrideRemoval(String problemId, String languageId, String calibrationId, String testDataDigest) {}

    public record PrepareLimitsRequest(
            @NotBlank @Pattern(regexp = UUID_PATTERN) String problemId,
            @NotBlank @Pattern(regexp = UUID_PATTERN) String limitSetId,
            @Pattern(regexp = UUID_PATTERN) String previousLimitSetId,
            @NotBlank @Pattern(regexp = SHA_PATTERN) String baseDigest,
            @NotBlank @Pattern(regexp = SHA_PATTERN) String testDataDigest,
            @Min(1) @Max(1000) int testcaseCount,
            @Min(0) long maxTestcaseIoBytes,
            List<@NotBlank @Pattern(regexp = LANGUAGE_PATTERN) String> languageIds,
            List<@NotBlank @Pattern(regexp = UUID_PATTERN) String> calibrationIds) {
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

    public record TestDataUsage(boolean inUse) {}

    public record SetProblemLimitsRequest(
            @NotBlank @Pattern(regexp = UUID_PATTERN) String problemId,
            @Min(1) @Max(1000) int testcaseCount,
            @Min(0) long maxTestcaseIoBytes,
            @NotBlank @Pattern(regexp = LANGUAGE_PATTERN) String languageId,
            @NotBlank @Pattern(regexp = KIND_PATTERN) String kind,
            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @Min(1) Long clockNs,
            @NotBlank @Pattern(regexp = SHA_PATTERN) String testDataDigest,
            @Pattern(regexp = UUID_PATTERN) String expectedCalibrationId) {

        public LimitSetting setting() {
            return new LimitSetting(problemId, languageId, kind, testDataDigest, cpuNs, memoryBytes, clockNs);
        }

        // 拒绝缺失的前置条件、附带的参考程序以及会被 Jackson 截断的小数。
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        public static SetProblemLimitsRequest fromJson(JsonNode body) {
            if (!body.isObject() || body.size() != 10) throw new IllegalArgumentException("Invalid limits request");
            var clock = body.required("clockNs");
            var expected = body.required("expectedCalibrationId");
            if (!expected.isNull() && !expected.isString())
                throw new IllegalArgumentException("Invalid expectedCalibrationId");
            return new SetProblemLimitsRequest(
                    body.required("problemId").stringValue(),
                    readTestcaseCount(body),
                    integer(body.required("maxTestcaseIoBytes")),
                    body.required("languageId").stringValue(),
                    body.required("kind").stringValue(),
                    integer(body.required("cpuNs")),
                    integer(body.required("memoryBytes")),
                    clock.isNull() ? null : integer(clock),
                    body.required("testDataDigest").stringValue(),
                    expected.isNull() ? null : expected.stringValue());
        }
    }

    static String text(JsonNode node) {
        if (!node.isString()) throw new IllegalArgumentException("Expected a string");
        return node.stringValue();
    }

    static List<String> stringValues(JsonNode array) {
        if (!array.isArray() || array.size() < 1 || array.size() > 32)
            throw new IllegalArgumentException("Expected 1 to 32 values");
        var values = new ArrayList<String>();
        for (var node : array) values.add(text(node));
        return List.copyOf(values);
    }

    static long integer(JsonNode value) {
        if (!value.isIntegralNumber() || !value.canConvertToLong())
            throw new IllegalArgumentException("Expected a 64-bit integer");
        return value.longValue();
    }

    private static int readTestcaseCount(JsonNode body) {
        return Math.toIntExact(integer(body.required("testcaseCount")));
    }

    /**
     * testDataLocation 与 testDataDigest 是 problem-service 此刻给出的；判题结果里的指纹必须与之一致。
     * CORE：referenceSource 是驱动文件，referenceSolutionSource 是前缀 + 参考核心代码，两个 CORE 字段同时出现或同时缺席。
     * kind 区分基础标定与覆盖标定（docs/protocols/limits.md）。契约见 contracts/calibration.schema.json。
     */
    public record CalibrationRequest(
            @NotBlank @Pattern(regexp = UUID_PATTERN) String problemId,
            @NotBlank @Pattern(regexp = LANGUAGE_PATTERN) String languageId,
            @NotBlank @Pattern(regexp = KIND_PATTERN) String kind,
            @NotBlank @Size(max = 2048) String testDataLocation,
            @NotBlank @Pattern(regexp = SHA_PATTERN) String testDataDigest,
            @Min(1) @Max(1000) int testcaseCount,
            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @Min(1) Long clockNs,

            @NotBlank @Utf8Size(max = ExecutionLimits.MAX_DRIVER_BYTES)
            String referenceSource,

            @Utf8Size(min = 1, max = ExecutionLimits.MAX_SOLUTION_BYTES)
            String referenceSolutionSource,

            @Min(0) Integer solutionPrefixLineCount) {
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

        public LimitSetting setting() {
            return new LimitSetting(problemId, languageId, kind, testDataDigest, cpuNs, memoryBytes, clockNs);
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

    public record ReadinessCheck(ReadinessCode code, boolean passed, String message) {}

    public record Readiness(boolean ready, List<ReadinessCheck> checks, ResolvedLanguageLimits executionProfile) {}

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
