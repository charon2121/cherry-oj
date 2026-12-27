package com.cherryoj.problem.application;

import static com.cherryoj.problem.application.ProblemReadinessChecks.conflict;
import static com.cherryoj.problem.application.ProblemReadinessChecks.state;

import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.ProblemRequests.UpdateProblemRequest;
import com.cherryoj.problem.persistence.ProblemAgentEditMapper;
import jakarta.validation.Validator;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** 仅为助手对在用公开题的题面操作提供撤销。题目仍保留原编号和当前内容。 */
@Service
public class ProblemAgentEdits {
    public record Source(String owner, String botId, String runId, String actionId) {}

    public record Edit(String problemId, List<String> fields, long version, boolean reverted) {}

    private final AdminProblemService admin;
    private final ProblemReadinessChecks checks;
    private final ProblemAgentEditMapper edits;
    private final ProblemAuditWriter audit;
    private final Validator validator;
    private final ObjectMapper json;
    private final Clock clock;

    public ProblemAgentEdits(
            AdminProblemService admin,
            ProblemReadinessChecks checks,
            ProblemAgentEditMapper edits,
            ProblemAuditWriter audit,
            Validator validator,
            ObjectMapper json,
            Clock clock) {
        this.admin = admin;
        this.checks = checks;
        this.edits = edits;
        this.audit = audit;
        this.validator = validator;
        this.json = json;
        this.clock = clock;
    }

    public Edit describe(String owner, String botId, String actionId) {
        var row = edits.describe(owner, botId, actionId);
        if (row == null) return null;
        return new Edit(
                row.problemId(),
                List.of(json.readValue(row.fields(), String[].class)),
                row.afterVersion(),
                row.reverted());
    }

    /** 白名单也是保存快照的边界。合并时仅从当前题目取回 slug 和起始代码。 */
    private ObjectNode statement(Problem p) {
        if (p.status() != ProblemStatus.ACTIVE || p.visibility() != Visibility.PUBLIC) throw state("只能修改在用的公开题面。");
        var fields = json.createObjectNode()
                .put("title", p.title())
                .put("difficulty", p.difficulty().name())
                .put("statementMarkdown", p.statementMarkdown())
                .put("inputDescriptionMarkdown", p.inputDescriptionMarkdown())
                .put("outputDescriptionMarkdown", p.outputDescriptionMarkdown())
                .put("constraintsMarkdown", p.constraintsMarkdown())
                .put("hintMarkdown", p.hintMarkdown());
        fields.set("tags", json.valueToTree(p.tags()));
        fields.set("samples", json.valueToTree(p.samples()));
        return fields;
    }

    public void preview(Problem problem, JsonNode patch) {
        var request = merge(problem, patch);
        AdminProblemService.validateContent(problem.visibility(), problem.codeMode(), request);
    }

    private UpdateProblemRequest merge(Problem p, JsonNode patch) {
        var fields = statement(p);
        if (patch == null
                || !patch.isObject()
                || patch.isEmpty()
                || !fields.propertyNames().containsAll(patch.propertyNames())) throw invalid("请仅提供公开题面允许修改的字段。");
        fields.setAll((ObjectNode) patch);
        fields.put("rowVersion", p.rowVersion())
                .put("slug", p.slug())
                .put("starterCode", p.allowedLanguages().getFirst().starterCode());
        try {
            var request = json.treeToValue(fields, UpdateProblemRequest.class);
            var error = validator.validate(request).stream().findFirst();
            if (error.isPresent()) throw invalid("题面字段不符合要求，请检查 " + error.get().getPropertyPath() + "。");
            return request;
        } catch (JacksonException e) {
            throw invalid("题面 JSON 无效，请核对字段和类型。");
        }
    }

    @Transactional
    public Problem update(Source source, String problemId, long version, JsonNode patch) {
        var current = lock(problemId, version);
        var saved = admin.update(problemId, merge(current, patch), source.owner());
        var before = statement(current);
        var after = statement(saved);
        // 按完成规范化后的实际值计算差异，不能把未改动的字段或整份题目存入操作记录。
        for (String field : List.copyOf(before.propertyNames())) {
            if (Objects.equals(before.get(field), after.get(field))) {
                before.remove(field);
                after.remove(field);
            }
        }
        if (before.isEmpty()) throw invalid("题面没有变化。");
        edits.insert(
                source.actionId(),
                problemId,
                source.owner(),
                source.botId(),
                source.runId(),
                version,
                saved.rowVersion(),
                json.writeValueAsString(before),
                json.writeValueAsString(after),
                DatabaseTime.utcMicros(clock));
        audit.append(
                problemId,
                source.owner(),
                "AGENT_STATEMENT_EDITED",
                Map.of(
                        "actionId",
                        source.actionId(),
                        "botId",
                        source.botId(),
                        "fields",
                        before.propertyNames(),
                        "version",
                        saved.rowVersion()));
        return saved;
    }

    @Transactional
    public void revert(String owner, String botId, String actionId, long version) {
        var edit = edits.lock(owner, botId, actionId);
        if (edit == null) throw new ProblemApiException(FailureKind.NOT_FOUND, "AGENT_NOT_FOUND", "找不到该操作。");
        if (version != edit.afterVersion()) throw conflict();
        if (edit.reverted()) return;
        var current = lock(edit.problemId(), version);
        var fields = statement(current);
        var after = json.readTree(edit.afterJson());
        var before = json.readTree(edit.beforeJson());
        if (!before.propertyNames().equals(after.propertyNames())) throw conflict();
        for (var field : after.properties()) {
            if (!field.getValue().equals(fields.get(field.getKey()))) throw conflict();
        }
        var saved = admin.update(edit.problemId(), merge(current, before), owner);
        if (edits.markReverted(owner, botId, actionId, version, DatabaseTime.utcMicros(clock)) != 1) throw conflict();
        audit.append(
                edit.problemId(),
                owner,
                "AGENT_STATEMENT_REVERTED",
                Map.of(
                        "actionId",
                        actionId,
                        "botId",
                        botId,
                        "fields",
                        before.propertyNames(),
                        "version",
                        saved.rowVersion()));
    }

    private Problem lock(String problemId, long version) {
        var row = checks.requireProblem(problemId, true);
        if (row.rowVersion() != version
                || row.status() != ProblemStatus.ACTIVE
                || row.visibility() != Visibility.PUBLIC) throw conflict();
        var current = admin.getProblem(problemId);
        if (current.rowVersion() != version) throw conflict();
        return current;
    }

    private static ProblemApiException invalid(String message) {
        return new ProblemApiException(FailureKind.INVALID, "VALIDATION_FAILED", message);
    }
}
