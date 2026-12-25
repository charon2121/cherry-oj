package com.cherryoj.problemservice.application;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.PublishCheckCode;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheckItem;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.ProblemReadinessRequest;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguagePrefixRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.SampleRow;
import com.cherryoj.problemservice.storage.TestDataStore;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** 公开和标定共用的题目快照与本地就绪条件。 */
@Component
class ProblemReadinessChecks {
    private final AdminProblemMapper problems;
    private final TestDataStore testData;

    ProblemReadinessChecks(AdminProblemMapper problems, TestDataStore testData) {
        this.problems = problems;
        this.testData = testData;
    }

    ProblemRow requireProblem(String problemId, boolean lock) {
        ProblemRow problem = lock ? problems.findProblemForUpdate(problemId) : problems.findProblem(problemId);
        if (problem == null) throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        return problem;
    }

    PublicationSnapshot load(String problemId, boolean lock) {
        ProblemRow problem = requireProblem(problemId, lock);
        TestDataStore.Info info = null;
        String dataProblem = "还没有测试数据。";
        if (problem.testDataLocation() != null) {
            try {
                info = testData.describe(problem.id(), problem.testDataLocation());
            } catch (TestDataStore.AssetException error) {
                dataProblem = "测试数据读取不到或已损坏，请重新上传。";
            }
        }
        List<LanguageRow> languages = problems.findLanguages(problemId);
        var prefixes = problems.findCorePrefixes(problem, languages, false);
        return new PublicationSnapshot(
                problem, problems.findSamples(problemId), languages, prefixes, info, dataProblem);
    }

    /** 只在公开检查和正式公开时逐文件校验，避免日常查询和行锁内的全量 I/O。 */
    PublicationSnapshot verifyData(PublicationSnapshot local) {
        if (local.info() == null) return local;
        String issue = local.info().executionProblem();
        if (issue == null) {
            try {
                testData.verifyFiles(local.problem().id(), local.problem().testDataLocation(), local.info());
                return local;
            } catch (TestDataStore.AssetException error) {
                issue = "测试数据文件缺失、无法读取或已损坏，请重新上传。";
            }
        }
        return new PublicationSnapshot(
                local.problem(), local.samples(), local.languages(), local.prefixes(), null, issue);
    }

    /** 当前题目、语言和数据在同一条查询中取出。设置限制无需读取题面、样例和各门语言的代码。 */
    record VerifiedLimitTarget(TestDataStore.Info info, String limitSetId) {}

    VerifiedLimitTarget requireLimitTarget(String problemId, String languageId, String testDataDigest) {
        var target = problems.findLimitTarget(problemId, languageId);
        if (target == null) throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        if (target.status() != ProblemStatus.ACTIVE) throw state("题目已归档，请刷新题目。");
        if (!target.languageEnabled()) throw state("该语言已从本题移除，请刷新运行限制。");
        if (target.testDataLocation() == null) throw state("请先添加测试数据。");
        try {
            var info = testData.describe(problemId, target.testDataLocation());
            if (!testDataDigest.equals(info.digest())) {
                throw new ProblemApiException(HttpStatus.CONFLICT, "TEST_DATA_CHANGED", "测试数据已变化，请刷新运行限制。");
            }
            return new VerifiedLimitTarget(info, target.limitSetId());
        } catch (TestDataStore.AssetException error) {
            throw state("测试数据无法读取或已损坏，请重新检查测试数据。");
        }
    }

    static void requireActive(ProblemRow problem) {
        if (problem.status() != ProblemStatus.ACTIVE) throw state("归档题目不能标定或公开。");
    }

    static ProblemReadinessRequest readinessRequest(String problemId, TestDataStore.Info info, List<String> ids) {
        return new ProblemReadinessRequest(
                problemId, info.digest(), info.testcaseCount(), info.maxTestcaseIoBytes(), ids);
    }

    /** 公开作答和管理端检查都按配置顺序配对。缺行、乱序或重复不能当作该语言暂未就绪。 */
    static <T> List<T> orderedLanguageRows(List<String> ids, List<T> rows, Function<T, String> languageId) {
        if (rows == null || rows.size() != ids.size()) throw invalidResponse();
        for (int i = 0; i < ids.size(); i++) {
            var row = rows.get(i);
            if (row == null || !ids.get(i).equals(languageId.apply(row))) throw invalidResponse();
        }
        return rows;
    }

    static ProblemApiException invalidResponse() {
        return new ProblemApiException(HttpStatus.BAD_GATEWAY, "JUDGING_INVALID_RESPONSE", "判题服务响应格式无效。");
    }

    static List<PublishCheckItem> localChecks(PublicationSnapshot local) {
        ProblemRow problem = local.problem();
        var missingContent = new ArrayList<String>(4);
        if (!nonBlank(problem.title())) missingContent.add("标题");
        if (!nonBlank(problem.statementMarkdown())) missingContent.add("题目正文");
        if (!nonBlank(problem.inputDescriptionMarkdown())) missingContent.add("输入说明");
        if (!nonBlank(problem.outputDescriptionMarkdown())) missingContent.add("输出说明");
        String sampleProblem = sampleProblem(local.samples());
        String languageProblem = languageProblem(local);
        boolean language = languageProblem == null;
        boolean data = local.info() != null;
        return List.of(
                item(
                        PublishCheckCode.CONTENT,
                        missingContent.isEmpty(),
                        missingContent.isEmpty() ? "题面必填章节完整。" : "请填写" + String.join("、", missingContent) + "。"),
                item(PublishCheckCode.SAMPLES, sampleProblem == null, sampleProblem == null ? "样例完整。" : sampleProblem),
                item(
                        PublishCheckCode.LANGUAGE,
                        language,
                        language
                                ? (problem.codeMode() == CodeMode.CORE ? "核心代码语言配置有效。" : "ACM 语言配置有效。")
                                : languageProblem),
                item(
                        PublishCheckCode.TEST_DATA,
                        data,
                        data ? "测试数据就绪：" + local.info().testcaseCount() + " 个测试点。" : local.dataProblem()));
    }

    /** 语言配置不能公开的原因；可以公开时返回 null。 */
    private static String languageProblem(PublicationSnapshot local) {
        if (local.languages().isEmpty()) return "请先配置语言。";
        return local.languages().stream().anyMatch(language -> languageProblem(local, language) == null)
                ? null
                : languageProblem(local, local.languages().getFirst());
    }

    static String languageProblem(PublicationSnapshot local, LanguageRow language) {
        if (local.problem().codeMode() != CodeMode.CORE) return null;
        if (!nonBlank(language.judgeTemplate())) return "核心代码题需要填写驱动代码。";
        if (!local.prefixes().containsKey(language.languageId())) return "缺少该语言的前缀代码配置。";
        return null;
    }

    private static String sampleProblem(List<SampleRow> samples) {
        if (samples.isEmpty()) return "至少需要一组样例。";
        for (int index = 0; index < samples.size(); index++) {
            if (samples.get(index).ordinal() != index + 1) return "样例编号必须从 1 开始连续。";
        }
        String emptySamples = samples.stream()
                .filter(sample -> sample.inputText().isEmpty()
                        && sample.expectedOutputText().isEmpty())
                .map(sample -> Integer.toString(sample.ordinal()))
                .collect(Collectors.joining("、"));
        return emptySamples.isEmpty() ? null : "样例 " + emptySamples + " 的输入和输出均为空，请填写至少一侧或删除该组。";
    }

    private static boolean nonBlank(String value) {
        return value != null && !value.isBlank();
    }

    static PublishCheckItem item(PublishCheckCode code, boolean passed, String message) {
        return new PublishCheckItem(code, passed, message);
    }

    static ProblemApiException conflict() {
        return new ProblemApiException(HttpStatus.CONFLICT, "ROW_VERSION_CONFLICT", "资源已被其他窗口修改，请重新加载。");
    }

    static ProblemApiException state(String message) {
        return new ProblemApiException(HttpStatus.CONFLICT, "RESOURCE_STATE_CONFLICT", message);
    }

    /** info 为 null 表示测试数据缺失或读不到，原因在 dataProblem 里；prefixes 按语言保存当前平台前缀。 */
    record PublicationSnapshot(
            ProblemRow problem,
            List<SampleRow> samples,
            List<LanguageRow> languages,
            Map<String, LanguagePrefixRow> prefixes,
            TestDataStore.Info info,
            String dataProblem) {}
}
