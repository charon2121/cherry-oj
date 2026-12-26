package com.cherryoj.problem.api;

import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.CalibrationStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.PublishCheckCode;
import com.cherryoj.contract.States.Visibility;
import java.time.LocalDateTime;
import java.util.List;

public final class AdminProblemDtos {

    private AdminProblemDtos() {}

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

    public record InventoryEntry(
            ProblemStatus status, Visibility visibility, Difficulty difficulty, long total, long withData) {}

    public record DataInspection(String digest, int testcaseCount, long totalBytes, boolean verified) {}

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

    public static final String UUID_PATTERN = States.UUID_PATTERN;
    public static final String SHA_PATTERN = States.TEST_DATA_DIGEST;
}
