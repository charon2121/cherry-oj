package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Execution.*;
import static com.cherryoj.agent.Tools.Outcome.done;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos;
import com.cherryoj.agent.AgentEdits;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.*;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;
import com.cherryoj.problem.api.ProblemRequests.*;
import com.cherryoj.problem.application.*;
import jakarta.validation.Validator;
import java.util.*;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.*;
import tools.jackson.databind.node.ObjectNode;

record ProblemTools(
        ObjectMapper json,
        Validator validator,
        AdminProblemService admin,
        ProblemAgentEdits edits,
        PublicProblemService catalog,
        ProblemPublicationService publication)
        implements Provider, AgentEdits {
    private static final String GROUP = "题目";
    private static final Field PROBLEM = id("problemId");
    private static final Field DRAFT = field(
            "draft",
            "JSON 对象字符串。可写 slug、title、difficulty（EASY/MEDIUM/HARD/UNRATED）、statementMarkdown、inputDescriptionMarkdown、outputDescriptionMarkdown、constraintsMarkdown、hintMarkdown、tags（字符串数组）、samples（含 ordinal 从 1 开始、input、output、explanationMarkdown 的数组）、第一门语言的 starterCode 和 CORE 的 judgeTemplate。",
            48000);

    @Override
    public void register(Tools tools) {
        tools.add(
                "problem_search",
                "查找公开题",
                GROUP,
                "按题名搜索公开题，空串表示最近更新的题目。",
                false,
                Tools.Policy.of(READ),
                ATOMIC,
                i -> null,
                i -> done(
                        "已查找公开题",
                        json.writeValueAsString(catalog.list(
                                        null,
                                        i.text("query").isBlank() ? null : i.text("query"),
                                        null,
                                        List.of(),
                                        null,
                                        null,
                                        Sort.UPDATED_DESC,
                                        null,
                                        10)
                                .items())),
                field("query", "题名关键词", 100));
        tools.add(
                "problem_read",
                "查看题目概况",
                GROUP,
                "按编号查状态、版本、样例数量、测试数据摘要和语言。仅公开题提供题面，永不提供驱动或隐藏数据。",
                false,
                Tools.Policy.of(READ, RELEASE),
                ATOMIC,
                i -> null,
                this::read,
                PROBLEM);
        tools.add(
                "problem_compare",
                "比较公开题",
                GROUP,
                "按两道公开题的 slug 比较题面、难度、知识点和样例。",
                false,
                Tools.Policy.of(READ),
                ATOMIC,
                i -> null,
                this::compare,
                field("left", "第一道题的 slug", 128),
                field("right", "第二道题的 slug", 128));
        tools.add(
                "catalog_statistics",
                "查看题库分布",
                "运营",
                "按在用或归档、可见性与难度汇总题数和已有测试数据的题数。",
                false,
                Tools.Policy.of(READ),
                ATOMIC,
                i -> null,
                i -> done("已统计题库分布", json.writeValueAsString(admin.inventory())));
        tools.add(
                "testdata_inspect",
                "检查测试数据",
                "测试数据",
                "校验文件完整性与执行容量，仅返回数量、总大小、指纹及检查结论。",
                false,
                Tools.Policy.of(READ),
                EXTERNAL,
                i -> null,
                i -> done("已检查测试数据", json.writeValueAsString(admin.inspectTestData(i.text("problemId")))),
                PROBLEM);
        tools.add(
                "problem_check",
                "检查公开条件",
                GROUP,
                "核对工作台的公开条件，返回未通过的检查项代号和各语言就绪情况。工作台允许单门通过，交付必须另看 workspace 中全部目标。",
                false,
                Tools.Policy.of(READ, RELEASE),
                EXTERNAL,
                i -> null,
                this::check,
                PROBLEM);
        tools.add(
                "problem_create",
                "创建私有题",
                GROUP,
                "新建一份私有草稿，需提供 slug、title、difficulty 和完整题面。返回新题编号与版本。",
                true,
                Tools.Policy.of(MUTATION, WORK, DELEGATE),
                ATOMIC,
                i -> {
                    content(i, null);
                    return "新建私有题";
                },
                this::create,
                choice("codeMode", "不可变的代码模式", CodeMode.values()),
                field("languageId", "首门语言编号，如 cpp", 32),
                DRAFT);
        tools.add(
                "problem_update",
                "修改私有题",
                GROUP,
                "按编号局部修改在用私有题。省略的字段保持原值，数组需整组提供。",
                true,
                Tools.Policy.of(MUTATION, DELEGATE),
                ATOMIC,
                i -> {
                    var p = draft(i);
                    content(i, p);
                    return json.writeValueAsString(baseline(p));
                },
                this::update,
                PROBLEM,
                DRAFT);
        var publicEdit = Tools.Policy.of(MUTATION, DELEGATE)
                .when(bot -> bot.scope() == AgentScope.ALL && bot.tools().contains("problem_update_public"));
        tools.add(
                "problem_update_public",
                "修改公开题面",
                GROUP,
                "按编号局部修改在用公开题面，保存后立即生效。省略的字段保持原值，数组需整组提供。",
                true,
                publicEdit,
                ATOMIC,
                i -> {
                    var p = admin.getProblem(i.text("problemId"));
                    edits.preview(p, patch(i));
                    return json.writeValueAsString(baseline(p));
                },
                this::updatePublic,
                PROBLEM,
                field(
                        "draft",
                        "JSON 对象字符串。仅可写 title、difficulty（EASY/MEDIUM/HARD/UNRATED）、statementMarkdown、inputDescriptionMarkdown、outputDescriptionMarkdown、constraintsMarkdown、hintMarkdown、tags（字符串数组）、samples（含 ordinal 从 1 开始、input、output、explanationMarkdown 的数组）。",
                        48000));
        tools.add(
                "problem_revert",
                "撤销公开题面修改",
                GROUP,
                "用原 problem_update_public 操作的 actionId 撤销本 Bot 对指定公开题面的修改。题目已有后续修改时不可撤销。",
                true,
                publicEdit,
                ATOMIC,
                this::revertBaseline,
                this::revertPublic,
                PROBLEM,
                id("actionId"));
    }

    ObjectNode baseline(Problem p) {
        return json.createObjectNode()
                .put("problemId", p.id())
                .put("rowVersion", p.rowVersion())
                .put(
                        "testDataDigest",
                        p.testData() == null ? null : p.testData().digest());
    }

    Problem draft(Input i) {
        var p = admin.getProblem(i.text("problemId"));
        if (p.visibility() != Visibility.PRIVATE || p.status() != ProblemStatus.ACTIVE) throw conflict("只能操作在用的私有题。");
        return p;
    }

    ObjectNode overview(Problem p) {
        var data = baseline(p)
                .put("visibility", p.visibility().name())
                .put("status", p.status().name())
                .put("codeMode", p.codeMode().name())
                .put("sampleCount", p.samples().size())
                .put("testcaseCount", p.testData() == null ? 0 : p.testData().testcaseCount());
        var languages = data.putArray("languages");
        for (var lang : p.allowedLanguages()) languages.add(lang.id());
        if (p.visibility() == Visibility.PUBLIC && p.status() == ProblemStatus.ACTIVE) {
            data.put("slug", p.slug())
                    .put("title", p.title())
                    .put("difficulty", p.difficulty().name());
        }
        return data;
    }

    private Outcome read(Input i) {
        var p = admin.getProblem(i.text("problemId"));
        var data = overview(p);
        if (p.visibility() == Visibility.PUBLIC && p.status() == ProblemStatus.ACTIVE) {
            data.put("statementMarkdown", p.statementMarkdown())
                    .put("inputDescriptionMarkdown", p.inputDescriptionMarkdown())
                    .put("outputDescriptionMarkdown", p.outputDescriptionMarkdown())
                    .put("constraintsMarkdown", p.constraintsMarkdown())
                    .put("hintMarkdown", p.hintMarkdown());
            data.set("tags", json.valueToTree(p.tags()));
            data.set("samples", json.valueToTree(p.samples()));
        }
        return done("已读取题目概况", json.writeValueAsString(data));
    }

    private Outcome compare(Input i) {
        var left = catalog.detail(i.text("left"));
        var right = catalog.detail(i.text("right"));
        var shared = new LinkedHashSet<>(left.tags());
        shared.retainAll(right.tags());
        return done(
                "已比较两道公开题",
                json.writeValueAsString(Map.of(
                        "sameStatement",
                        left.statementMarkdown()
                                .strip()
                                .equals(right.statementMarkdown().strip()),
                        "sameSamples",
                        left.samples().equals(right.samples()),
                        "sharedTags",
                        shared,
                        "difficulty",
                        List.of(left.difficulty(), right.difficulty()))));
    }

    private Outcome check(Input i) {
        var check = publication.publishCheck(i.text("problemId"), i.owner());
        var data = json.createObjectNode().put("ready", check.ready());
        var issues = data.putArray("failed");
        check.checks().stream()
                .filter(c -> !c.passed())
                .forEach(c -> issues.add(c.code().name()));
        var languages = data.putArray("languages");
        for (var language : check.languages()) {
            var failed = languages
                    .addObject()
                    .put("languageId", language.languageId())
                    .put("ready", language.ready())
                    .putArray("failed");
            language.checks().stream()
                    .filter(c -> !c.passed())
                    .forEach(c -> failed.add(c.code().name()));
        }
        return done("已核对工作台公开条件", json.writeValueAsString(data));
    }

    private Outcome create(Input i) {
        var body = content(i, null);
        var created = admin.create(
                valid(new CreateProblemRequest(
                        body.slug(),
                        body.title(),
                        body.difficulty(),
                        CodeMode.valueOf(i.text("codeMode")),
                        i.text("languageId"))),
                i.owner());
        return saved("已创建私有题", admin.updateDraft(created.id(), body, i.owner()));
    }

    private Outcome update(Input i) {
        var p = draft(i);
        if (p.rowVersion() != json.readTree(i.baseline()).required("rowVersion").asLong())
            throw conflict("题目版本已变化，请重新准备。");
        return saved("已更新私有题", admin.updateDraft(p.id(), content(i, p), i.owner()));
    }

    private JsonNode patch(Input i) {
        try {
            return json.readTree(i.text("draft"));
        } catch (JacksonException e) {
            throw invalid("题面 JSON 无效，请核对字段和类型。");
        }
    }

    private Outcome updatePublic(Input i) {
        var source = new ProblemAgentEdits.Source(
                i.owner(), i.scope().bot().id(), i.scope().run().id(), i.actionId());
        var version = json.readTree(i.baseline()).required("rowVersion").asLong();
        return saved("已更新公开题面", edits.update(source, i.text("problemId"), version, patch(i)));
    }

    private String revertBaseline(Input i) {
        var edit = edits.describe(i.owner(), i.scope().bot().id(), i.text("actionId"));
        if (edit == null || !edit.problemId().equals(i.text("problemId"))) throw missing();
        var p = admin.getProblem(edit.problemId());
        if (edit.reverted()
                || p.rowVersion() != edit.version()
                || p.status() != ProblemStatus.ACTIVE
                || p.visibility() != Visibility.PUBLIC) throw conflict("这次题面修改已撤销或题目已变化。");
        var data = baseline(p);
        data.set("fields", json.valueToTree(edit.fields()));
        return json.writeValueAsString(data);
    }

    private Outcome revertPublic(Input i) {
        long version = json.readTree(i.baseline()).required("rowVersion").asLong();
        revert(i.owner(), i.scope().bot().id(), i.text("actionId"), version);
        return saved("已撤销公开题面修改", admin.getProblem(i.text("problemId")));
    }

    @Override
    public AgentDtos.Edit describe(String owner, String botId, String actionId) {
        var edit = edits.describe(owner, botId, actionId);
        return edit == null ? null : new AgentDtos.Edit(edit.fields(), edit.version(), edit.reverted());
    }

    @Override
    public void revert(String owner, String botId, String actionId, long version) {
        edits.revert(owner, botId, actionId, version);
    }

    private Outcome saved(String label, Problem p) {
        return new Outcome(label, json.writeValueAsString(baseline(p)), p.id(), null, false);
    }

    private <T> T valid(T value) {
        var error = validator.validate(value).stream().findFirst();
        if (error.isPresent()) throw invalid("题面字段不符合要求，请检查 " + error.get().getPropertyPath() + "。");
        return value;
    }

    /** 只在内存中合并保留字段，不把原题内容写入操作参数、基线或模型上下文。 */
    private UpdateProblemRequest content(Input i, Problem p) {
        try {
            var submitted = json.readTree(i.text("draft"));
            if (submitted == null || !submitted.isObject() || submitted.isEmpty() || submitted.has("rowVersion"))
                throw invalid("请提供题面字段，版本由系统核对。");
            var full = json.createObjectNode();
            if (p == null) {
                full.put("rowVersion", 0)
                        .put("starterCode", "")
                        .putNull("constraintsMarkdown")
                        .putNull("hintMarkdown");
                full.putArray("tags");
                full.putArray("samples");
            } else {
                full.put("rowVersion", p.rowVersion())
                        .put("slug", p.slug())
                        .put("title", p.title())
                        .put("statementMarkdown", p.statementMarkdown())
                        .put("inputDescriptionMarkdown", p.inputDescriptionMarkdown())
                        .put("outputDescriptionMarkdown", p.outputDescriptionMarkdown())
                        .put("constraintsMarkdown", p.constraintsMarkdown())
                        .put("hintMarkdown", p.hintMarkdown())
                        .put("difficulty", p.difficulty().name())
                        .put("starterCode", p.allowedLanguages().getFirst().starterCode());
                full.set("tags", json.valueToTree(p.tags()));
                full.set("samples", json.valueToTree(p.samples()));
            }
            submitted.properties().forEach(e -> full.set(e.getKey(), e.getValue()));
            var result = valid(json.treeToValue(full, UpdateProblemRequest.class));
            var language = p == null
                    ? i.text("languageId")
                    : p.allowedLanguages().getFirst().id();
            if (p != null && (submitted.has("starterCode") || submitted.has("judgeTemplate"))) {
                var ws = i.scope().run().workspace(json);
                if (ws != null
                        && ws.targetLanguageIds() != null
                        && !ws.targetLanguageIds().isEmpty()
                        && !ws.targetLanguageIds().contains(language)) throw invalid("首门语言不在目标范围内。请使用配置私有题语言工具修改目标语言。");
            }
            if ("cpp".equals(language))
                CppDriverCheck.requireValid(CppDriverCheck.brokenLiteral(result.judgeTemplate()));
            if (p == null)
                valid(new CreateProblemRequest(
                        result.slug(),
                        result.title(),
                        result.difficulty(),
                        CodeMode.valueOf(i.text("codeMode")),
                        i.text("languageId")));
            return result;
        } catch (JacksonException e) {
            throw invalid("题面 JSON 无效，请核对字段和类型。");
        }
    }
}
