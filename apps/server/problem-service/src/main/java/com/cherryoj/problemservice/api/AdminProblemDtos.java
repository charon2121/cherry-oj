package com.cherryoj.problemservice.api;

import com.cherryoj.http.Utf8Size;
import com.fasterxml.jackson.annotation.JsonCreator;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDateTime;
import java.util.List;
import org.hibernate.validator.constraints.CodePointLength;
import tools.jackson.databind.JsonNode;

public final class AdminProblemDtos {

    private AdminProblemDtos() {}

    public record CreateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @Size(max = 512) String title,
            @NotNull Difficulty difficulty,
            @NotNull CodeMode codeMode,

            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String languageId) {}

    /** 题目没有版本，改了就是改了：一次请求改写 slug、题面、样例和起始代码，可见性与测试数据另有接口。 */
    public record UpdateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @Size(max = 512) String title,
            @NotNull @Size(max = 16_777_215) String statementMarkdown,
            @NotNull @Size(max = 16_777_215) String inputDescriptionMarkdown,
            @NotNull @Size(max = 16_777_215) String outputDescriptionMarkdown,
            @Size(max = 16_777_215) String constraintsMarkdown,
            @Size(max = 16_777_215) String hintMarkdown,
            @NotNull Difficulty difficulty,
            @NotNull @Size(max = 20) List<@NotBlank @CodePointLength(max = 32) String> tags,
            @NotNull @Size(max = 100) List<@NotNull @Valid SampleInput> samples,
            @NotNull @Size(max = 1_048_576) String starterCode,
            // CORE 的驱动代码；省略表示不改。ACM 题目必须省略。代码模式不能通过更新修改。
            @Utf8Size(min = 1, max = 1_048_576) String judgeTemplate,
            @Min(0) long rowVersion) {}

    public record RowVersionRequest(@Min(0) long rowVersion) {}

    public record ProblemLanguageInput(
            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String id,

            @NotNull @Size(max = 1_048_576) String starterCode,

            @com.fasterxml.jackson.annotation.JsonProperty(required = true) @Utf8Size(min = 1, max = 1_048_576)
            String judgeTemplate) {}

    public record ReplaceProblemLanguagesRequest(
            @NotNull @Min(0) Long rowVersion,
            @NotNull @Size(min = 1, max = 32) List<@NotNull @Valid ProblemLanguageInput> allowedLanguages) {}

    public record SetProblemLimitsRequest(
            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String languageId,

            @NotBlank @Pattern(regexp = "^(BASE|OVERRIDE)$") String kind,
            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @Min(1) Long clockNs,
            @NotBlank @Pattern(regexp = SHA_PATTERN) String testDataDigest,
            @Pattern(regexp = UUID_PATTERN) String expectedCalibrationId) {

        // 两个可空字段均须显式提交，尤其不能把漏传的并发前提解释为“尚无限制”。
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static SetProblemLimitsRequest fromJson(JsonNode body) {
            if (!body.isObject() || body.size() != 7) throw new IllegalArgumentException("Invalid limit fields");
            var clock = body.required("clockNs");
            var expected = body.required("expectedCalibrationId");
            return new SetProblemLimitsRequest(
                    text(body.required("languageId")),
                    text(body.required("kind")),
                    integer(body.required("cpuNs")),
                    integer(body.required("memoryBytes")),
                    clock.isNull() ? null : integer(clock),
                    text(body.required("testDataDigest")),
                    expected.isNull() ? null : text(expected));
        }

        private static String text(JsonNode value) {
            if (!value.isString()) throw new IllegalArgumentException("Expected a string");
            return value.asString();
        }

        private static long integer(JsonNode value) {
            if (!value.isIntegralNumber() || !value.canConvertToLong())
                throw new IllegalArgumentException("Expected an integer");
            return value.longValue();
        }
    }

    public record CalibrateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String languageId,

            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @Min(1) Long clockNs,
            @NotBlank @Utf8Size(max = 1_048_576) String referenceSource,

            @Pattern(regexp = "^(BASE|OVERRIDE)$") String kind) {
        @com.fasterxml.jackson.annotation.JsonCreator
        public static CalibrateProblemRequest fromJson(
                @com.fasterxml.jackson.annotation.JsonProperty("languageId") String languageId,
                @com.fasterxml.jackson.annotation.JsonProperty("cpuNs") long cpuNs,
                @com.fasterxml.jackson.annotation.JsonProperty("memoryBytes") long memoryBytes,
                @com.fasterxml.jackson.annotation.JsonProperty("clockNs") Long clockNs,
                @com.fasterxml.jackson.annotation.JsonProperty("referenceSource") String referenceSource,
                @com.fasterxml.jackson.annotation.JsonProperty("kind") tools.jackson.databind.JsonNode kind) {
            // JsonNode distinguishes omitted kind from an explicit JSON null; only omission defaults to BASE.
            String value = kind == null ? "BASE" : kind.isString() ? kind.asString() : "";
            return new CalibrateProblemRequest(languageId, cpuNs, memoryBytes, clockNs, referenceSource, value);
        }

        public CalibrateProblemRequest {
            if (kind == null) kind = "BASE";
        }

        public CalibrateProblemRequest(
                String languageId, long cpuNs, long memoryBytes, Long clockNs, String referenceSource) {
            this(languageId, cpuNs, memoryBytes, clockNs, referenceSource, "BASE");
        }
    }

    public record SampleInput(
            @Min(1) @Max(100) int ordinal,
            @NotNull @Size(max = 1_048_576) String input,
            @NotNull @Size(max = 1_048_576) String output,
            @Size(max = 1_048_576) String explanationMarkdown) {}

    public record AdminProblemSample(int ordinal, String input, String output, String explanationMarkdown) {}

    public record ProblemSummary(
            String id,
            String slug,
            String title,
            Visibility visibility,
            ProblemStatus status,
            Difficulty difficulty,
            boolean hasTestData,
            LocalDateTime updatedAt,
            LocalDateTime publishedAt,
            long rowVersion) {}

    public record ProblemPage(List<ProblemSummary> items, int page, int size, long totalElements, int totalPages) {}

    public record Problem(
            String id,
            String slug,
            Visibility visibility,
            ProblemStatus status,
            CodeMode codeMode,
            String title,
            String statementMarkdown,
            String inputDescriptionMarkdown,
            String outputDescriptionMarkdown,
            String constraintsMarkdown,
            String hintMarkdown,
            Difficulty difficulty,
            List<String> tags,
            List<AdminProblemSample> samples,
            List<Language> allowedLanguages,
            TestDataDtos.TestData testData,
            LocalDateTime createdAt,
            LocalDateTime updatedAt,
            LocalDateTime publishedAt,
            long rowVersion) {}

    /**
     * judgeTemplate 只在管理端返回：CORE 的驱动代码，尚未填写或 ACM 时为 null。
     * solutionPrefix 是该语言共用的前缀（只读，在语言表里维护），让写驱动代码的人知道用户文件里已有哪些库；ACM 时为 null。
     */
    public record Language(
            String id, String displayName, String starterCode, String judgeTemplate, String solutionPrefix) {}

    public record BenchmarkSummary(
            String sourceSha256, JudgeVerdict verdict, Long maxCpuNs, Long maxMemoryBytes, Long maxClockNs) {}

    public record LanguageCalibration(
            String id,
            String problemId,
            String languageId,
            String kind,
            CalibrationStatus status,
            Long cpuNs,
            Long memoryBytes,
            Long clockNs,
            String testDataDigest,
            BenchmarkSummary benchmarkSummary,
            String errorMessage,
            LocalDateTime createdAt,
            LocalDateTime updatedAt,
            long rowVersion) {}

    public record PublishCheckItem(PublishCheckCode code, boolean passed, String message) {}

    public record PublishLanguageCheck(String languageId, boolean ready, List<PublishCheckItem> checks) {}

    public record PublishCheck(boolean ready, List<PublishCheckItem> checks, List<PublishLanguageCheck> languages) {
        public PublishCheck(boolean ready, List<PublishCheckItem> checks) {
            this(ready, checks, List.of());
        }
    }

    public enum Visibility {
        PRIVATE,
        PUBLIC
    }

    public enum ProblemStatus {
        ACTIVE,
        ARCHIVED
    }

    public enum CodeMode {
        ACM,
        CORE
    }

    public enum Difficulty {
        UNRATED,
        EASY,
        MEDIUM,
        HARD
    }

    public enum CalibrationStatus {
        VALIDATING,
        VALID,
        FAILED,
        SUPERSEDED
    }

    public enum JudgeVerdict {
        AC,
        WA,
        PE,
        TLE,
        MLE,
        OLE,
        RE,
        CE,
        SE
    }

    public enum PublishCheckCode {
        CONTENT,
        SAMPLES,
        LANGUAGE,
        TEST_DATA,
        CALIBRATION,
        ONLINE_JUDGE_NODE
    }

    public static final String UUID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
    public static final String SHA_PATTERN = "^[a-f0-9]{64}$";
}
