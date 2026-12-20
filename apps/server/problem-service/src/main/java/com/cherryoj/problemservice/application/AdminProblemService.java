package com.cherryoj.problemservice.application;

import com.cherryoj.problemservice.api.AdminProblemDtos;
import com.cherryoj.problemservice.api.AdminProblemDtos.CodeMode;
import com.cherryoj.problemservice.api.AdminProblemDtos.CreateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.Problem;
import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemPage;
import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemStatus;
import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemSummary;
import com.cherryoj.problemservice.api.AdminProblemDtos.UpdateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.api.PublicProblemDtos;
import com.cherryoj.problemservice.api.TestDataDtos;
import com.cherryoj.problemservice.domain.UuidV7;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguagePrefixRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.SampleRow;
import com.cherryoj.problemservice.storage.TestDataStore;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * 题目没有版本：题面、样例、语言和测试数据地址都直接属于题目，改了就是改了。
 * 可见性（私有/公开）由 {@link ProblemPublicationService} 管理，测试数据由 {@link TestDataService} 管理。
 */
@Service
public class AdminProblemService {

    private static final TypeReference<List<String>> STRING_LIST = new TypeReference<>() {};

    private final AdminProblemMapper mapper;
    private final UuidV7 ids;
    private final Clock clock;
    private final ObjectMapper json;
    private final TestDataStore testDataStore;

    public AdminProblemService(
            AdminProblemMapper mapper, UuidV7 ids, Clock clock, ObjectMapper json, TestDataStore testDataStore) {
        this.mapper = mapper;
        this.ids = ids;
        this.clock = clock;
        this.json = json;
        this.testDataStore = testDataStore;
    }

    @Transactional(readOnly = true)
    public ProblemPage list(String q, ProblemStatus status, Visibility visibility, int page, int size) {
        if (page < 1 || size < 1 || size > 100) {
            throw validation("分页参数无效。");
        }
        String query = normalizeSearch(q);
        long total = mapper.countProblems(query, status, visibility);
        List<ProblemSummary> items =
                mapper.listProblems(query, status, visibility, (long) (page - 1) * size, size).stream()
                        .map(row -> new ProblemSummary(
                                row.id(),
                                row.slug(),
                                row.title(),
                                row.visibility(),
                                row.status(),
                                row.difficulty(),
                                row.testDataLocation() != null,
                                row.updatedAt(),
                                row.publishedAt(),
                                row.rowVersion()))
                        .toList();
        return new ProblemPage(items, page, size, total, total == 0 ? 0 : (int) ((total + size - 1) / size));
    }

    @Transactional(readOnly = true)
    public Problem getProblem(String problemId) {
        return problem(requireProblem(problemId, false));
    }

    /** 代码模式在创建时选定，之后不可修改：更新接口不接收它。 */
    @Transactional
    public Problem create(CreateProblemRequest request, String actorUserId) {
        // 语言必须在平台语言表里（problem_language 对它有外键）；先查一遍，给出可读的错误而不是外键冲突。
        if (mapper.findLanguagePrefix(request.languageId()) == null) {
            throw validation("平台没有这门语言。");
        }
        LocalDateTime now = now();
        String problemId = ids.next().toString();
        ProblemRow row = new ProblemRow(
                problemId,
                request.slug(),
                Visibility.PRIVATE,
                ProblemStatus.ACTIVE,
                request.codeMode(),
                request.title(),
                "",
                "",
                "",
                null,
                null,
                request.difficulty(),
                "[]",
                null,
                null,
                null,
                now,
                now,
                null,
                0);
        try {
            mapper.insertProblem(row, actorUserId);
            mapper.insertLanguage(problemId, request.languageId(), 1, "");
            audit(problemId, actorUserId, "PROBLEM_CREATED", Map.of());
        } catch (DuplicateKeyException error) {
            throw slugConflict();
        }
        return getProblem(problemId);
    }

    @Transactional
    public Problem update(String problemId, UpdateProblemRequest request, String actorUserId) {
        ProblemRow current = requireProblem(problemId, true);
        requireRowVersion(current.rowVersion(), request.rowVersion());
        if (current.status() != ProblemStatus.ACTIVE) {
            throw state("归档题目不可修改。");
        }
        List<String> tags = normalizeTags(request.tags());
        validateSamples(request.samples(), current.visibility() == Visibility.PUBLIC);
        validateJudgeTemplate(current.codeMode(), request.judgeTemplate());
        // 公开题目的修改立即生效，所以不能把它改成用户看不懂的样子；要大改请先转为私有。
        if (current.visibility() == Visibility.PUBLIC
                && (!hasContent(
                                request.title(),
                                request.statementMarkdown(),
                                request.inputDescriptionMarkdown(),
                                request.outputDescriptionMarkdown())
                        || request.samples().isEmpty())) {
            throw validation("已公开的题目必须保留完整题面和至少一个样例；需要大改请先转为私有。");
        }
        LocalDateTime now = now();
        ProblemRow changed = new ProblemRow(
                current.id(),
                request.slug(),
                current.visibility(),
                current.status(),
                current.codeMode(),
                request.title(),
                request.statementMarkdown(),
                request.inputDescriptionMarkdown(),
                request.outputDescriptionMarkdown(),
                request.constraintsMarkdown(),
                request.hintMarkdown(),
                request.difficulty(),
                writeJson(tags),
                current.testDataLocation(),
                current.limitSetId(),
                current.testDataUpdatedAt(),
                current.createdAt(),
                now,
                current.publishedAt(),
                current.rowVersion());
        try {
            if (mapper.updateContent(changed, request.rowVersion()) != 1) {
                throw conflict();
            }
        } catch (DuplicateKeyException error) {
            throw slugConflict();
        }
        mapper.deleteSamples(problemId);
        for (var sample : request.samples()) {
            mapper.insertSample(
                    ids.next().toString(),
                    problemId,
                    sample.ordinal(),
                    sample.input(),
                    sample.output(),
                    sample.explanationMarkdown());
        }
        LanguageRow language = mapper.findLanguages(problemId).getFirst();
        boolean templateChanged =
                request.judgeTemplate() != null && !request.judgeTemplate().equals(language.judgeTemplate());
        String judgeTemplate = templateChanged ? request.judgeTemplate() : language.judgeTemplate();
        LocalDateTime templateUpdatedAt = templateChanged ? now : language.judgeTemplateUpdatedAt();
        if (mapper.updateLanguage(
                        problemId, language.languageId(), request.starterCode(), judgeTemplate, templateUpdatedAt)
                != 1) {
            throw new IllegalStateException("Problem language row disappeared while updating " + problemId);
        }
        audit(
                problemId,
                actorUserId,
                "PROBLEM_UPDATED",
                Map.of("sampleCount", request.samples().size(), "tagCount", tags.size()));
        if (templateChanged) {
            // 只记指纹不记内容：驱动代码不下发给普通用户，审计也不留全文。
            audit(
                    problemId,
                    actorUserId,
                    "PROBLEM_JUDGE_TEMPLATE_CHANGED",
                    Map.of("languageId", language.languageId(), "judgeTemplateSha256", sha256(judgeTemplate)));
        }
        return getProblem(problemId);
    }

    @Transactional
    public Problem replaceLanguages(
            String problemId, AdminProblemDtos.ReplaceProblemLanguagesRequest request, String actorUserId) {
        ProblemRow current = requireProblem(problemId, true);
        requireRowVersion(current.rowVersion(), request.rowVersion());
        if (current.status() != ProblemStatus.ACTIVE) throw state("归档题目不可修改。");
        var inputs = request.allowedLanguages();
        if (inputs == null || inputs.isEmpty() || inputs.size() > 32) throw validation("题目需要配置 1–32 门语言。");
        var seen = new LinkedHashSet<String>();
        for (var input : inputs) {
            if (!seen.add(input.id()))
                throw new ProblemApiException(HttpStatus.UNPROCESSABLE_ENTITY, "DUPLICATE_LANGUAGE", "语言配置不能重复。");
            if (mapper.findLanguagePrefix(input.id()) == null)
                throw new ProblemApiException(HttpStatus.UNPROCESSABLE_ENTITY, "UNSUPPORTED_LANGUAGE", "平台没有这门语言。");
            validateJudgeTemplate(current.codeMode(), input.judgeTemplate());
        }
        var previous = mapper.findLanguages(problemId).stream()
                .collect(java.util.stream.Collectors.toMap(LanguageRow::languageId, value -> value));
        LocalDateTime now = now();
        if (mapper.touchProblem(problemId, now, request.rowVersion()) != 1) throw conflict();
        mapper.preserveRemovedLanguageMaterials(problemId, List.copyOf(seen));
        mapper.deleteLanguages(problemId);
        int order = 0;
        for (var input : inputs) {
            LanguageRow old = previous.get(input.id());
            LocalDateTime templateAt = input.judgeTemplate() == null
                    ? null
                    : old != null && java.util.Objects.equals(input.judgeTemplate(), old.judgeTemplate())
                            ? old.judgeTemplateUpdatedAt()
                            : now;
            mapper.insertLanguage(problemId, input.id(), ++order, input.starterCode());
            mapper.updateLanguage(problemId, input.id(), input.starterCode(), input.judgeTemplate(), templateAt);
            if (!java.util.Objects.equals(input.judgeTemplate(), old == null ? null : old.judgeTemplate())) {
                Map<String, Object> detail = new java.util.LinkedHashMap<>();
                detail.put("languageId", input.id());
                if (input.judgeTemplate() == null) detail.put("judgeTemplateRemoved", true);
                else detail.put("judgeTemplateSha256", sha256(input.judgeTemplate()));
                audit(problemId, actorUserId, "PROBLEM_JUDGE_TEMPLATE_CHANGED", detail);
            }
        }
        audit(problemId, actorUserId, "PROBLEM_LANGUAGES_CHANGED", Map.of("languageIds", List.copyOf(seen)));
        return getProblem(problemId);
    }

    @Transactional
    public Problem archive(String problemId, long rowVersion, String actorUserId) {
        ProblemRow current = requireProblem(problemId, true);
        requireRowVersion(current.rowVersion(), rowVersion);
        if (mapper.archiveProblem(problemId, now(), rowVersion) != 1) {
            throw state("题目已经归档或状态已改变。");
        }
        audit(problemId, actorUserId, "PROBLEM_ARCHIVED", Map.of());
        return getProblem(problemId);
    }

    /** 只能删从未公开过的题目：它不可能有提交。公开过的题目只能归档。 */
    @Transactional
    public void delete(String problemId, long rowVersion) {
        ProblemRow current = requireProblem(problemId, true);
        requireRowVersion(current.rowVersion(), rowVersion);
        if (current.publishedAt() != null) {
            throw state("公开过的题目不能删除，请归档。");
        }
        // 审计事件挂在题目上，题目删掉时一并删：这道题从未对外生效，没有需要保留的事实。
        mapper.deleteSamples(problemId);
        mapper.deleteLanguages(problemId);
        mapper.deleteAudits(problemId);
        if (mapper.deleteNeverPublished(problemId, rowVersion) != 1) {
            throw conflict();
        }
        // 已领取测试数据的标定仍可能在读。提交后由回收任务观察题目引用并开始计时。
    }

    @Transactional(readOnly = true)
    public PublicProblemDtos.ProblemDetail preview(String problemId) {
        Problem value = problem(requireProblem(problemId, false));
        return new PublicProblemDtos.ProblemDetail(
                value.id(),
                value.slug(),
                value.codeMode().name(),
                value.title(),
                value.difficulty().name(),
                value.tags(),
                value.statementMarkdown(),
                value.inputDescriptionMarkdown(),
                value.outputDescriptionMarkdown(),
                value.constraintsMarkdown(),
                value.hintMarkdown(),
                value.samples().stream()
                        .map(sample -> new PublicProblemDtos.ProblemSample(
                                sample.ordinal(), sample.input(), sample.output(), sample.explanationMarkdown()))
                        .toList(),
                value.allowedLanguages().stream()
                        .map(language -> new PublicProblemDtos.ProblemLanguage(
                                language.id(), language.displayName(), language.starterCode()))
                        .toList());
    }

    private Problem problem(ProblemRow row) {
        List<AdminProblemDtos.AdminProblemSample> samples = mapper.findSamples(row.id()).stream()
                .map((SampleRow sample) -> new AdminProblemDtos.AdminProblemSample(
                        sample.ordinal(),
                        sample.inputText(),
                        sample.expectedOutputText(),
                        sample.explanationMarkdown()))
                .toList();
        List<AdminProblemDtos.Language> languages = mapper.findLanguages(row.id()).stream()
                .map((LanguageRow language) -> new AdminProblemDtos.Language(
                        language.languageId(),
                        language.displayName(),
                        language.starterCode(),
                        language.judgeTemplate(),
                        row.codeMode() == CodeMode.CORE ? prefix(language.languageId()) : null))
                .toList();
        return new Problem(
                row.id(),
                row.slug(),
                row.visibility(),
                row.status(),
                row.codeMode(),
                row.title(),
                row.statementMarkdown(),
                row.inputDescriptionMarkdown(),
                row.outputDescriptionMarkdown(),
                row.constraintsMarkdown(),
                row.hintMarkdown(),
                row.difficulty(),
                readTags(row.tagsJson()),
                samples,
                languages,
                testData(row),
                row.createdAt(),
                row.updatedAt(),
                row.publishedAt(),
                row.rowVersion());
    }

    private String prefix(String languageId) {
        LanguagePrefixRow prefix = mapper.findLanguagePrefix(languageId);
        return prefix == null ? null : prefix.solutionPrefix();
    }

    /** 读不到的测试数据按「没有」展示；公开检查会指出具体原因。 */
    private TestDataDtos.TestData testData(ProblemRow row) {
        if (row.testDataLocation() == null) {
            return null;
        }
        try {
            TestDataStore.Info info = testDataStore.describe(row.testDataLocation());
            return TestDataDtos.TestData.from(info, row.testDataUpdatedAt());
        } catch (TestDataStore.AssetException error) {
            return null;
        }
    }

    private ProblemRow requireProblem(String problemId, boolean forUpdate) {
        ProblemRow row = forUpdate ? mapper.findProblemForUpdate(problemId) : mapper.findProblem(problemId);
        if (row == null) {
            throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        }
        return row;
    }

    private static boolean hasContent(String... values) {
        for (String value : values) {
            if (value == null || value.isBlank()) {
                return false;
            }
        }
        return true;
    }

    private static void requireRowVersion(long actual, long expected) {
        if (actual != expected) {
            throw conflict();
        }
    }

    private static void validateSamples(List<AdminProblemDtos.SampleInput> samples, boolean published) {
        for (int index = 0; index < samples.size(); index++) {
            var sample = samples.get(index);
            if (sample.ordinal() != index + 1) {
                throw validation("样例序号必须从 1 开始连续编号。");
            }
            if (published && sample.input().isEmpty() && sample.output().isEmpty()) {
                throw validation("样例 " + sample.ordinal() + " 的输入和输出均为空，请填写至少一侧或删除该组。");
            }
        }
    }

    /** CORE 的驱动代码省略表示不改，给了就不能是空白；ACM 没有驱动代码。 */
    private static void validateJudgeTemplate(CodeMode codeMode, String judgeTemplate) {
        if (judgeTemplate == null) {
            return;
        }
        if (codeMode != CodeMode.CORE) {
            throw validation("ACM 题目没有驱动代码。");
        }
        if (judgeTemplate.isBlank()) {
            throw validation("驱动代码不能为空。");
        }
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static List<String> normalizeTags(List<String> tags) {
        LinkedHashSet<String> values = new LinkedHashSet<>();
        for (String tag : tags) {
            String value = tag.trim();
            if (value.isEmpty() || value.length() > 32 || !values.add(value)) {
                throw validation("标签必须非空、长度不超过 32 且不能重复。");
            }
        }
        return List.copyOf(values);
    }

    private String writeJson(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (Exception error) {
            throw new IllegalStateException("Could not serialize problem data", error);
        }
    }

    private List<String> readTags(String tagsJson) {
        try {
            return List.copyOf(json.readValue(tagsJson, STRING_LIST));
        } catch (Exception error) {
            throw new IllegalStateException("Problem tags are invalid", error);
        }
    }

    private void audit(String problemId, String actorUserId, String action, Map<String, Object> detail) {
        mapper.insertAudit(ids.next().toString(), problemId, actorUserId, action, null, writeJson(detail), now());
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }

    private static String normalizeSearch(String query) {
        if (query == null || query.isBlank()) {
            return null;
        }
        String value = query.trim();
        if (value.length() > 100) {
            throw validation("查询关键词不能超过 100 个字符。");
        }
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static ProblemApiException validation(String message) {
        return new ProblemApiException(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_FAILED", message);
    }

    private static ProblemApiException state(String message) {
        return new ProblemApiException(HttpStatus.CONFLICT, "RESOURCE_STATE_CONFLICT", message);
    }

    private static ProblemApiException conflict() {
        return new ProblemApiException(HttpStatus.CONFLICT, "ROW_VERSION_CONFLICT", "资源已被其他窗口修改，请重新加载。");
    }

    private static ProblemApiException slugConflict() {
        return new ProblemApiException(HttpStatus.CONFLICT, "SLUG_CONFLICT", "题目标识已存在。");
    }
}
