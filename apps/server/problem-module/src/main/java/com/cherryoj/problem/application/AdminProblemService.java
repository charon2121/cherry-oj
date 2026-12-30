package com.cherryoj.problem.application;

import static com.cherryoj.problem.application.ProblemReadinessChecks.conflict;
import static com.cherryoj.problem.application.ProblemReadinessChecks.state;

import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.error.FailureKind;
import com.cherryoj.id.UuidV7;
import com.cherryoj.problem.api.AdminProblemDtos;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;
import com.cherryoj.problem.api.AdminProblemDtos.ProblemPage;
import com.cherryoj.problem.api.AdminProblemDtos.ProblemSummary;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.ProblemRequests;
import com.cherryoj.problem.api.ProblemRequests.CreateProblemRequest;
import com.cherryoj.problem.api.ProblemRequests.ProblemLanguageInput;
import com.cherryoj.problem.api.ProblemRequests.ReplaceProblemLanguagesRequest;
import com.cherryoj.problem.api.ProblemRequests.UpdateProblemRequest;
import com.cherryoj.problem.api.PublicProblemDtos;
import com.cherryoj.problem.api.TestDataDtos;
import com.cherryoj.problem.domain.ProblemTag;
import com.cherryoj.problem.domain.Sha256;
import com.cherryoj.problem.persistence.AdminProblemMapper;
import com.cherryoj.problem.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.problem.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problem.persistence.AdminProblemRows.SampleRow;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.dao.DuplicateKeyException;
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
    private final ProblemReadinessChecks readiness;
    private final ProblemAuditWriter audit;

    public AdminProblemService(
            AdminProblemMapper mapper,
            UuidV7 ids,
            Clock clock,
            ObjectMapper json,
            ProblemReadinessChecks readiness,
            ProblemAuditWriter audit) {
        this.mapper = mapper;
        this.ids = ids;
        this.clock = clock;
        this.json = json;
        this.readiness = readiness;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public ProblemPage list(String q, ProblemStatus status, Visibility visibility, int page, int size) {
        if (page < 1 || size < 1 || size > 100) {
            throw validation("分页参数无效。");
        }
        String query = normalizeSearch(q);
        long total = mapper.countProblems(query, status, visibility);
        var items = summaries(query, status, visibility, (long) (page - 1) * size, size);
        return new ProblemPage(items, page, size, total, total == 0 ? 0 : (int) ((total + size - 1) / size));
    }

    /** 私有目录不接受关键词，避免从命中情况推断未授权的题名。 */
    public List<ProblemSummary> activeDirectory(Visibility visibility, String query, int offset, int limit) {
        if (visibility == null
                || visibility != Visibility.PUBLIC && query != null
                || offset < 0
                || limit < 1
                || limit > 100) throw validation("目录查询参数无效。");
        return summaries(normalizeSearch(query), ProblemStatus.ACTIVE, visibility, offset, limit);
    }

    private List<ProblemSummary> summaries(
            String query, ProblemStatus status, Visibility visibility, long offset, int size) {
        return mapper.listProblems(query, status, visibility, offset, size).stream()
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
    }

    public List<com.cherryoj.problem.api.AdminProblemDtos.InventoryEntry> inventory() {
        return mapper.inventory();
    }

    public com.cherryoj.problem.api.AdminProblemDtos.DataInspection inspectTestData(String problemId) {
        var snapshot = readiness.verifyData(readiness.load(problemId, false));
        var info = snapshot.info();
        return new com.cherryoj.problem.api.AdminProblemDtos.DataInspection(
                info == null ? null : info.digest(),
                info == null ? 0 : info.testcaseCount(),
                info == null ? 0 : info.totalBytes(),
                info != null);
    }

    @Transactional(readOnly = true)
    public Problem getProblem(String problemId) {
        return problem(readiness.load(problemId, false));
    }

    /** 代码模式在创建时选定，之后不可修改：更新接口不接收它。 */
    @Transactional
    public Problem create(CreateProblemRequest request, String actorUserId) {
        // 语言必须在平台语言表里（problem_language 对它有外键）；先查一遍，给出可读的错误而不是外键冲突。
        if (mapper.findLanguagePrefix(request.languageId()) == null) {
            throw validation("平台没有这门语言。");
        }
        LocalDateTime now = DatabaseTime.utcMicros(clock);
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
            mapper.insertLanguage(problemId, request.languageId(), 1, "", null, null);
            audit.append(problemId, actorUserId, "PROBLEM_CREATED", Map.of());
        } catch (DuplicateKeyException error) {
            throw slugConflict();
        }
        return getProblem(problemId);
    }

    @Transactional
    public Problem update(String problemId, UpdateProblemRequest request, String actorUserId) {
        ProblemRow current = lockEditable(problemId, request.rowVersion());
        return updateContent(problemId, current, request, actorUserId);
    }

    /** 仅用于受限写入方。在同一行锁下同时检查可见性和版本。 */
    @Transactional
    public Problem updateDraft(String problemId, UpdateProblemRequest request, String actorUserId) {
        ProblemRow current = lockEditable(problemId, request.rowVersion());
        if (current.visibility() != Visibility.PRIVATE) throw state("只允许修改私有草稿。");
        return updateContent(problemId, current, request, actorUserId);
    }

    static List<String> validateContent(Visibility visibility, CodeMode mode, UpdateProblemRequest request) {
        List<String> tags = normalizeTags(request.tags());
        validateSamples(request.samples(), visibility == Visibility.PUBLIC);
        validateJudgeTemplate(mode, request.judgeTemplate());
        // 公开题目的修改立即生效，所以不能把它改成用户看不懂的样子；要大改请先转为私有。
        if (visibility == Visibility.PUBLIC
                && (!hasContent(
                                request.title(),
                                request.statementMarkdown(),
                                request.inputDescriptionMarkdown(),
                                request.outputDescriptionMarkdown())
                        || request.samples().isEmpty())) {
            throw validation("已公开的题目必须保留完整题面和至少一个样例；需要大改请先转为私有。");
        }
        return tags;
    }

    private Problem updateContent(
            String problemId, ProblemRow current, UpdateProblemRequest request, String actorUserId) {
        List<String> tags = validateContent(current.visibility(), current.codeMode(), request);
        LocalDateTime now = DatabaseTime.utcMicros(clock);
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
        if ((templateChanged || !request.starterCode().equals(language.starterCode()))
                && mapper.updateLanguage(
                                problemId,
                                language.languageId(),
                                request.starterCode(),
                                judgeTemplate,
                                templateUpdatedAt)
                        != 1) {
            throw new IllegalStateException("Problem language row disappeared while updating " + problemId);
        }
        audit.append(
                problemId,
                actorUserId,
                "PROBLEM_UPDATED",
                Map.of("sampleCount", request.samples().size(), "tagCount", tags.size()));
        if (templateChanged) auditTemplate(problemId, actorUserId, language.languageId(), judgeTemplate);
        return getProblem(problemId);
    }

    /** 语言变更不要求已有测试数据。只持久化版本与摘要，不把原驱动或前缀交给助手。 */
    public record LanguageApproval(long rowVersion, String languageDigest) {}

    @Transactional(readOnly = true)
    public LanguageApproval reviewLanguages(String problemId, List<ProblemLanguageInput> changes) {
        var current = readiness.requireProblem(problemId, false);
        return languageApproval(current, mapper.findLanguages(problemId), changes, false);
    }

    private LanguageApproval languageApproval(
            ProblemRow problem, List<LanguageRow> previous, List<ProblemLanguageInput> changes, boolean lock) {
        if (problem.status() != ProblemStatus.ACTIVE || problem.visibility() != Visibility.PRIVATE)
            throw state("只允许修改在用私有题的语言配置。");
        var ids = new LinkedHashSet<String>();
        for (var change : changes) {
            if (!ids.add(change.id())) throw validation("语言配置不能重复。");
            validateJudgeTemplate(problem.codeMode(), change.judgeTemplate());
            if (problem.codeMode() == CodeMode.CORE && !hasContent(change.judgeTemplate()))
                throw validation("请为每门核心代码语言提供完整驱动。");
        }
        if (ids.isEmpty()) throw validation("至少需要配置一门语言。");
        previous.forEach(row -> ids.add(row.languageId()));
        if (ids.size() > ProblemRequests.MAX_LANGUAGES) throw validation("合并后的语言数量超过上限。");
        var prefixes = mapper.findLanguagePrefixes(List.copyOf(ids), lock);
        if (prefixes.size() != ids.size()) throw validation("平台没有这门语言。");
        var digest = Sha256.newDigest();
        for (var row : previous) digest.update(json.writeValueAsBytes(row));
        for (var id : ids) digest.update(json.writeValueAsBytes(prefixes.get(id)));
        return new LanguageApproval(
                problem.rowVersion(), java.util.HexFormat.of().formatHex(digest.digest()));
    }

    @Transactional
    public Problem upsertDraftLanguages(
            String problemId, List<ProblemLanguageInput> changes, LanguageApproval expected, String actorUserId) {
        var current = lockEditable(problemId, expected.rowVersion());
        var previous = mapper.findLanguages(problemId);
        if (!expected.equals(languageApproval(current, previous, changes, true))) throw conflict();
        var merged = new LinkedHashMap<String, ProblemLanguageInput>();
        for (var row : previous)
            merged.put(
                    row.languageId(),
                    new ProblemLanguageInput(row.languageId(), row.starterCode(), row.judgeTemplate()));
        if (changes.stream().allMatch(change -> change.equals(merged.get(change.id())))) return getProblem(problemId);
        changes.forEach(change -> merged.put(change.id(), change));
        return saveLanguages(problemId, current, List.copyOf(merged.values()), actorUserId);
    }

    @Transactional
    public Problem replaceLanguages(String problemId, ReplaceProblemLanguagesRequest request, String actorUserId) {
        ProblemRow current = lockEditable(problemId, request.rowVersion());
        return saveLanguages(problemId, current, request.allowedLanguages(), actorUserId);
    }

    private Problem saveLanguages(
            String problemId, ProblemRow current, List<ProblemLanguageInput> inputs, String actorUserId) {
        if (inputs == null || inputs.isEmpty() || inputs.size() > ProblemRequests.MAX_LANGUAGES) {
            throw validation("题目需要配置 1–" + ProblemRequests.MAX_LANGUAGES + " 门语言。");
        }
        var seen = new LinkedHashSet<String>();
        var supported = Set.copyOf(mapper.findLanguageIds());
        for (var input : inputs) {
            if (!seen.add(input.id()))
                throw new ProblemApiException(FailureKind.INVALID, "DUPLICATE_LANGUAGE", "语言配置不能重复。");
            if (!supported.contains(input.id()))
                throw new ProblemApiException(FailureKind.INVALID, "UNSUPPORTED_LANGUAGE", "平台没有这门语言。");
            validateJudgeTemplate(current.codeMode(), input.judgeTemplate());
        }
        var previous = mapper.findLanguages(problemId).stream()
                .collect(java.util.stream.Collectors.toMap(LanguageRow::languageId, value -> value));
        LocalDateTime now = DatabaseTime.utcMicros(clock);
        if (mapper.touchProblem(problemId, now, current.rowVersion()) != 1) throw conflict();
        mapper.preserveRemovedLanguageMaterials(problemId, List.copyOf(seen));
        mapper.deleteLanguages(problemId);
        int order = 0;
        for (var input : inputs) {
            LanguageRow old = previous.get(input.id());
            boolean templateChanged =
                    !java.util.Objects.equals(input.judgeTemplate(), old == null ? null : old.judgeTemplate());
            LocalDateTime templateAt =
                    input.judgeTemplate() == null ? null : templateChanged ? now : old.judgeTemplateUpdatedAt();
            mapper.insertLanguage(
                    problemId, input.id(), ++order, input.starterCode(), input.judgeTemplate(), templateAt);
            if (templateChanged) auditTemplate(problemId, actorUserId, input.id(), input.judgeTemplate());
        }
        audit.append(problemId, actorUserId, "PROBLEM_LANGUAGES_CHANGED", Map.of("languageIds", List.copyOf(seen)));
        return getProblem(problemId);
    }

    /** 驱动代码不能出现在审计日志中，只记指纹或删除标记。 */
    private void auditTemplate(String problemId, String actorUserId, String languageId, String template) {
        audit.append(
                problemId,
                actorUserId,
                "PROBLEM_JUDGE_TEMPLATE_CHANGED",
                template == null
                        ? Map.of("languageId", languageId, "judgeTemplateRemoved", true)
                        : Map.of("languageId", languageId, "judgeTemplateSha256", Sha256.hex(template)));
    }

    @Transactional
    public Problem archive(String problemId, long rowVersion, String actorUserId) {
        lockVersion(problemId, rowVersion);
        if (mapper.archiveProblem(problemId, DatabaseTime.utcMicros(clock), rowVersion) != 1) {
            throw state("题目已经归档或状态已改变。");
        }
        audit.append(problemId, actorUserId, "PROBLEM_ARCHIVED", Map.of());
        return getProblem(problemId);
    }

    /** 只能删从未公开过的题目：它不可能有提交。公开过的题目只能归档。 */
    @Transactional
    public void delete(String problemId, long rowVersion) {
        ProblemRow current = lockVersion(problemId, rowVersion);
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
        var value = readiness.requireProblem(problemId, false);
        return new PublicProblemDtos.ProblemDetail(
                value.id(),
                value.slug(),
                value.codeMode().name(),
                value.title(),
                value.difficulty().name(),
                readTags(value.tagsJson()),
                value.statementMarkdown(),
                value.inputDescriptionMarkdown(),
                value.outputDescriptionMarkdown(),
                value.constraintsMarkdown(),
                value.hintMarkdown(),
                mapper.findSamples(problemId).stream()
                        .map(sample -> new PublicProblemDtos.ProblemSample(
                                sample.ordinal(),
                                sample.inputText(),
                                sample.expectedOutputText(),
                                sample.explanationMarkdown()))
                        .toList(),
                mapper.findLanguages(problemId).stream()
                        .map(language -> new PublicProblemDtos.ProblemLanguage(
                                language.languageId(), language.displayName(), language.starterCode()))
                        .toList());
    }

    private Problem problem(ProblemReadinessChecks.PublicationSnapshot snapshot) {
        var row = snapshot.problem();
        List<AdminProblemDtos.AdminProblemSample> samples = snapshot.samples().stream()
                .map((SampleRow sample) -> new AdminProblemDtos.AdminProblemSample(
                        sample.ordinal(),
                        sample.inputText(),
                        sample.expectedOutputText(),
                        sample.explanationMarkdown()))
                .toList();
        var prefixes = snapshot.prefixes();
        List<AdminProblemDtos.Language> languages = snapshot.languages().stream()
                .map((LanguageRow language) -> new AdminProblemDtos.Language(
                        language.languageId(),
                        language.displayName(),
                        language.starterCode(),
                        language.judgeTemplate(),
                        prefixes.containsKey(language.languageId())
                                ? prefixes.get(language.languageId()).solutionPrefix()
                                : null))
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
                snapshot.info() == null ? null : TestDataDtos.TestData.from(snapshot.info(), row.testDataUpdatedAt()),
                row.createdAt(),
                row.updatedAt(),
                row.publishedAt(),
                row.rowVersion());
    }

    private ProblemRow lockVersion(String problemId, long version) {
        var row = readiness.requireProblem(problemId, true);
        if (row.rowVersion() != version) throw conflict();
        return row;
    }

    private ProblemRow lockEditable(String problemId, long version) {
        var row = lockVersion(problemId, version);
        if (row.status() != ProblemStatus.ACTIVE) throw state("归档题目不可修改。");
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

    private static void validateSamples(List<ProblemRequests.SampleInput> samples, boolean published) {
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

    private static List<String> normalizeTags(List<String> tags) {
        LinkedHashSet<String> values = new LinkedHashSet<>();
        for (String tag : tags) {
            String value = ProblemTag.normalize(tag);
            if (value == null || !values.add(value)) {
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

    private static String normalizeSearch(String query) {
        if (query == null || query.isBlank()) {
            return null;
        }
        String value = query.trim();
        if (value.codePointCount(0, value.length()) > ProblemTextLimits.MAX_KEYWORD_CODE_POINTS) {
            throw validation("查询关键词不能超过 " + ProblemTextLimits.MAX_KEYWORD_CODE_POINTS + " 个字符。");
        }
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static ProblemApiException validation(String message) {
        return new ProblemApiException(FailureKind.INVALID, "VALIDATION_FAILED", message);
    }

    private static ProblemApiException slugConflict() {
        return new ProblemApiException(FailureKind.CONFLICT, "SLUG_CONFLICT", "题目标识已存在。");
    }
}
