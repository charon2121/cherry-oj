package com.cherryoj.problemservice.api;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.CalibrationStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.PublishCheckCode;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.http.Utf8Size;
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

public final class AdminProblemDtos {

    private AdminProblemDtos() {}

    public record CreateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @CodePointLength(max = ProblemTextLimits.MAX_TITLE_CODE_POINTS)
            String title,

            @NotNull Difficulty difficulty,
            @NotNull CodeMode codeMode,

            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId) {}

    /** 题目没有版本，改了就是改了：一次请求改写 slug、题面、样例和起始代码，可见性与测试数据另有接口。 */
    public record UpdateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @CodePointLength(max = ProblemTextLimits.MAX_TITLE_CODE_POINTS)
            String title,

            @NotNull @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String statementMarkdown,

            @NotNull @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String inputDescriptionMarkdown,

            @NotNull @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String outputDescriptionMarkdown,

            @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String constraintsMarkdown,

            @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String hintMarkdown,

            @NotNull Difficulty difficulty,
            @NotNull @Size(max = 20) List<@NotBlank @CodePointLength(max = 32) String> tags,
            @NotNull @Size(max = 100) List<@NotNull @Valid SampleInput> samples,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_STARTER_CODE_POINTS)
            String starterCode,
            // CORE 的驱动代码；省略表示不改。ACM 题目必须省略。代码模式不能通过更新修改。
            @Utf8Size(min = 1, max = ExecutionLimits.MAX_DRIVER_BYTES)
            String judgeTemplate,

            @Min(0) long rowVersion) {}

    public record RowVersionRequest(@Min(0) long rowVersion) {}

    public record ProblemLanguageInput(
            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String id,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_STARTER_CODE_POINTS)
            String starterCode,

            @com.fasterxml.jackson.annotation.JsonProperty(required = true)
            @Utf8Size(min = 1, max = ExecutionLimits.MAX_DRIVER_BYTES)
            String judgeTemplate) {}

    public record ReplaceProblemLanguagesRequest(
            @NotNull @Min(0) Long rowVersion,
            @NotNull @Size(min = 1, max = 32) List<@NotNull @Valid ProblemLanguageInput> allowedLanguages) {}

    public record SampleInput(
            @Min(1) @Max(100) int ordinal,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_SAMPLE_CODE_POINTS)
            String input,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_SAMPLE_CODE_POINTS)
            String output,

            @CodePointLength(max = ProblemTextLimits.MAX_SAMPLE_CODE_POINTS)
            String explanationMarkdown) {}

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

    public static final String UUID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
    public static final String SHA_PATTERN = "^[a-f0-9]{64}$";
}
