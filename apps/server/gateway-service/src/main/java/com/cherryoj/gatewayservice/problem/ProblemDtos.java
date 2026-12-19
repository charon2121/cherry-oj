package com.cherryoj.gatewayservice.problem;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

final class ProblemDtos {

    private ProblemDtos() {}

    record LanguageSummary(String id, String displayName) {}

    record PublicLanguageDirectory(List<LanguageSummary> items) {}

    record ProblemLanguage(String id, String displayName, String starterCode) {}

    record PublicProblemLanguages(List<ProblemLanguage> items) {}

    record ProblemLanguageLimits(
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

    record PreviousLanguageLimits(String kind, String method, long cpuNs, long memoryBytes, Long clockNs) {}

    record ProblemLanguageLimitsList(List<ProblemLanguageLimits> languages) {}

    record ProblemSample(int ordinal, String input, String output, String explanationMarkdown) {}

    record AdminProblemSample(int ordinal, String input, String output, String explanationMarkdown) {}

    record ProblemSummary(
            String problemId,
            String slug,
            String title,
            String difficulty,
            List<String> tags,
            String codeMode,
            List<LanguageSummary> allowedLanguages) {}

    record ProblemList(List<ProblemSummary> items, String nextCursor, boolean hasMore) {}

    record ProblemListData(List<ProblemSummary> items) {}

    record ProblemDetail(
            String problemId,
            String slug,
            String codeMode,
            String title,
            String difficulty,
            List<String> tags,
            String statementMarkdown,
            String inputDescriptionMarkdown,
            String outputDescriptionMarkdown,
            String constraintsMarkdown,
            String hintMarkdown,
            List<ProblemSample> samples,
            List<ProblemLanguage> allowedLanguages) {}

    record AdminProblemSummary(
            String id,
            String slug,
            String title,
            String visibility,
            String status,
            String difficulty,
            boolean hasTestData,
            String updatedAt,
            String publishedAt,
            long rowVersion) {}

    record AdminProblemPage(List<AdminProblemSummary> items, int page, int size, long totalElements, int totalPages) {}

    record AdminProblemListData(List<AdminProblemSummary> items) {}

    /** 语言的平台级设置：目前只有 CORE 用户文件的前缀（以换行结尾）。 */
    record AdminLanguageSetting(String id, String displayName, String solutionPrefix, String updatedAt) {}

    record AdminLanguageSettingListData(List<AdminLanguageSetting> items) {}

    /** judgeTemplate 是 CORE 的驱动代码，solutionPrefix 是该语言共用的前缀（只读）；都只在管理端返回，ACM 时为 null。 */
    record AdminLanguage(
            String id, String displayName, String starterCode, String judgeTemplate, String solutionPrefix) {}

    record ManifestFile(String name, long sizeBytes, String sha256) {}

    record Manifest(int testcaseCount, long totalBytes, List<ManifestFile> files) {}

    record TestData(String digest, int testcaseCount, long totalBytes, String updatedAt, Manifest manifest) {}

    /** 题目只有一份内容，管理端模型就是题目本身。 */
    record AdminProblem(
            String id,
            String slug,
            String visibility,
            String status,
            String codeMode,
            String title,
            String statementMarkdown,
            String inputDescriptionMarkdown,
            String outputDescriptionMarkdown,
            String constraintsMarkdown,
            String hintMarkdown,
            String difficulty,
            List<String> tags,
            List<AdminProblemSample> samples,
            List<AdminLanguage> allowedLanguages,
            TestData testData,
            String createdAt,
            String updatedAt,
            String publishedAt,
            long rowVersion) {}

    record BenchmarkSummary(String sourceSha256, String verdict, Long maxCpuNs, Long maxMemoryBytes, Long maxClockNs) {}

    record LanguageCalibration(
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
            String createdAt,
            String updatedAt,
            long rowVersion) {}

    record PublishCheckItem(String code, boolean passed, String message) {}

    record PublishLanguageCheck(String languageId, boolean ready, List<PublishCheckItem> checks) {}

    record PublishCheck(boolean ready, List<PublishCheckItem> checks, List<PublishLanguageCheck> languages) {}
}
