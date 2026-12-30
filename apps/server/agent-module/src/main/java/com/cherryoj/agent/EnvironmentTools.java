package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentStore.uuid;
import static com.cherryoj.agent.Tools.Outcome.done;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.agent.EnvironmentResources.*;
import com.cherryoj.agent.Tools.*;
import java.util.*;
import java.util.function.Predicate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** 统一只读入口。目录授权只控制访问方式，读取对象时仍受原领域权限限制。 */
public final class EnvironmentTools implements Provider {
    private final AgentStore store;
    private final EnvironmentResources resources;
    static final String WAIT = "condition_wait";
    static final String DESCRIBE = "environment_describe";
    static final String EVIDENCE = "evidence_read";
    static final String CHANGES = "environment_changes";
    private static final Map<String, String> METHODS = Map.of(
            "resource_list",
            "浏览资源",
            "resource_inspect",
            "查看资源详情",
            "resource_relations",
            "查看关联资源",
            "resource_compare",
            "比较资源",
            CHANGES,
            "查看变化记录");

    public EnvironmentTools(AgentStore store, EnvironmentResources resources) {
        this.store = store;
        this.resources = resources;
    }

    static boolean exploration(String name) {
        return METHODS.containsKey(name) || DESCRIBE.equals(name) || EVIDENCE.equals(name) || WAIT.equals(name);
    }

    private boolean canInvestigate(String method, String problem, Predicate<String> allowed) {
        if (problem != null) return resources.canInvestigate(method, problem, allowed);
        // 会话目录和变化列表不能指定当前任务，只有按编号读取才算针对本次操作的调查。
        return (method.equals("resource_inspect") || method.equals("resource_relations"))
                && allowed.test("task_inspect");
    }

    @Override
    public void register(Tools tools) {
        var schemas = Tools.workParameters(store.json);
        for (var entry : new TreeMap<>(METHODS).entrySet()) {
            var name = entry.getKey();
            tools.register(
                    new Tool(
                            name,
                            entry.getValue(),
                            "环境感知",
                            entry.getValue()
                                    + "。offset 从 0 起，按 nextOffset 续读。题目附属资源需 problemId，id 定位对象或语言，比较再填 compareId，不用的字段为 null。PROBLEM 默认公开，可 query=PRIVATE 查私有元信息。变化记录支持 TASK、BUILD、VERIFICATION_REPORT、SUBMISSION_STATS。",
                            false),
                    schemas.required(name),
                    () -> true,
                    Tools.Policy.of(READ, RELEASE)
                            .investigate((allowed, problem, receipt) -> canInvestigate(name, problem, allowed)),
                    Execution.EXTERNAL,
                    i -> null,
                    i -> readPage(tools, i, name));
        }
        tools.register(
                new Tool(DESCRIBE, "了解运行环境", "环境感知", "查看本人 Bot 模式、授权、部署限制与预算。实际可用工具以本轮列表为准。", false),
                schemas.required(DESCRIBE),
                () -> true,
                Tools.Policy.of(READ, RELEASE),
                Execution.ATOMIC,
                i -> null,
                i -> done(
                        "已核对环境与权限",
                        store.json.writeValueAsString(describe(
                                store,
                                tools,
                                i.scope(),
                                require(store.db.run(
                                        i.scope().conversationId(),
                                        i.scope().run().rootId())),
                                Set.of(),
                                true))));
        tools.register(
                new Tool(
                        EVIDENCE,
                        "续读执行证据",
                        "环境感知",
                        "按本工作 actionId 读取已授权的历史工具结果。offset 是码点位置，从 0 起，不能用历史结果证明当前状态。",
                        false),
                schemas.required(EVIDENCE),
                () -> true,
                Tools.Policy.of(READ, RELEASE).investigate((allowed, problem, receipt) -> receipt),
                Execution.ATOMIC,
                i -> null,
                i -> evidence(tools, i));
    }

    static ObjectNode describe(
            AgentStore store,
            Tools tools,
            Scope scope,
            AgentRows.Work root,
            Set<String> offered,
            boolean coordinating) {
        var bot = scope.bot();
        var data = store.json
                .createObjectNode()
                .put("observedAt", store.now().toString())
                .put("source", "agent")
                .put("version", bot.version())
                .put("name", bot.name())
                .put("mode", bot.autonomy().name())
                .put("scope", bot.scope().name())
                .put("sandboxEnabled", store.events.sandboxEnabled())
                .put("tasksEnabled", store.events.enabled())
                .put("stepsRemaining", Math.max(0, bot.maxSteps() - root.steps()))
                .put("budgetRemaining", Math.max(0, bot.tokenBudget() - root.inputTokens() - root.outputTokens()));
        var groups = tools.capabilityGroups(bot, offered, coordinating);
        data.set("capabilities", store.json.valueToTree(groups));
        return data;
    }

    private static String nullable(Input input, String field) {
        return input.args().required(field).stringValue(null);
    }

    private Outcome readPage(Tools tools, Input input, String method) {
        var q = new Query(
                method,
                input.text("type"),
                nullable(input, "id"),
                nullable(input, "problemId"),
                nullable(input, "query"),
                nullable(input, "compareId"),
                input.args().required("offset").asInt(),
                10);
        if (q.problemId() != null) uuid(q.problemId());
        var scope = input.scope();
        Page page = switch (q.type()) {
            case "TASK", "MEMORY", "ARTIFACT" -> local(tools, scope, q);
            default -> resources.read(scope, q);
        };
        if (page.hasMore() && page.items().isEmpty()) throw invalid("查询没有可继续读取的位置，请重新定位对象。");
        var data = store.json
                .createObjectNode()
                .put("source", page.source())
                .put("type", q.type())
                .put("version", page.version())
                .put("observedAt", store.now().toString())
                .put("freshness", page.stale() ? "STALE" : "CURRENT")
                .put("completeness", page.hasMore() || q.offset() > 0 ? "PARTIAL" : "COMPLETE")
                .put("offset", q.offset());
        if (page.hasMore()) data.put("nextOffset", q.offset() + page.items().size());
        data.set("items", store.json.valueToTree(page.items()));
        if (q.type().equals("QUEUE") && !page.items().isEmpty() && data.at("/items/0") instanceof ObjectNode queues) {
            queues.set("agent", store.json.valueToTree(store.db.backlog()));
            data.put("version", com.cherryoj.text.Utf8.sha256(store.json.writeValueAsString(data.path("items"))));
        }
        return done(
                METHODS.get(method) + " · " + q.type() + " · " + page.items().size() + " 项",
                store.json.writeValueAsString(data));
    }

    private Page local(Tools tools, Scope scope, Query q) {
        if (q.problemId() != null || q.query() != null || q.compareId() != null) throw invalid("会话资源按编号或分页读取。");
        var chat = scope.conversationId();
        var db = store.db;
        boolean listing = q.method().equals("resource_list");
        boolean relations = q.method().equals("resource_relations") && q.type().equals("TASK");
        boolean changes = q.method().equals(CHANGES) && q.type().equals("TASK");
        if (!(listing || changes || q.method().equals("resource_inspect") || relations))
            throw invalid("会话资源支持浏览、详情和任务变化记录。");
        if (listing || changes) {
            if (q.id() != null) throw invalid("列表无需指定编号。");
        } else {
            uuid(q.id());
            if (!relations && q.offset() != 0) throw invalid("详情请从 0 开始。");
        }
        List<?> rows;
        switch (q.type()) {
            case "TASK" -> {
                tools.authorize(scope.bot(), listing ? "task_list" : "task_inspect");
                if (relations) {
                    var task = require(db.run(chat, q.id()));
                    var related = new ArrayList<Map<String, String>>();
                    if (task.parentId() != null)
                        related.add(Map.of("type", "TASK", "id", task.parentId(), "relation", "PARENT"));
                    var ws = task.workspace(store.json);
                    if (ws != null && ws.problemId() != null && tools.allowed(scope.bot(), "problem_read"))
                        related.add(Map.of("type", "PROBLEM", "id", ws.problemId()));
                    if (tools.allowed(scope.bot(), "task_list")) {
                        for (var child : db.subTasks(chat, task.id()))
                            related.add(Map.of("type", "TASK", "id", child, "relation", "CHILD"));
                    }
                    int skip = Math.max(0, q.offset() - related.size());
                    int start = Math.min(q.offset(), related.size());
                    if (tools.allowed(scope.bot(), "artifact_read")) {
                        for (var id : db.taskArtifacts(chat, task.id(), skip))
                            related.add(Map.of("type", "ARTIFACT", "id", id));
                    }
                    rows = related.subList(start, related.size());
                } else if (changes) {
                    // 旧步骤只提供索引与状态。已撤销的业务能力不能通过历史查询恢复。
                    rows = db.actionPage(chat, q.offset()).stream()
                            .map(step -> {
                                var item = store.json
                                        .createObjectNode()
                                        .put("runId", step.runId())
                                        .put("at", step.updatedAt().toString());
                                if (tools.allowed(scope.bot(), step.tool()))
                                    item.put("actionId", step.id())
                                            .put("tool", step.tool())
                                            .put("status", step.status().name());
                                else item.put("restricted", true);
                                return item;
                            })
                            .toList();
                } else {
                    var runs = listing ? db.runPage(chat, q.offset()) : List.of(require(db.run(chat, q.id())));
                    rows = runs.stream()
                            .map(w -> {
                                var item = store.json
                                        .createObjectNode()
                                        .put("id", w.id())
                                        .put("status", w.status().name())
                                        .put("parentId", w.parentId())
                                        .put("rootId", w.rootId())
                                        .put("updatedAt", w.updatedAt().toString());
                                var ws = w.workspace(store.json);
                                if (ws != null) {
                                    item.put("version", ws.version())
                                            .put("checkedAt", Objects.toString(ws.checkedAt(), null));
                                    if (tools.allowed(scope.bot(), "problem_read"))
                                        item.put("problemId", ws.problemId());
                                }
                                return item;
                            })
                            .toList();
                }
            }
            case "ARTIFACT" -> {
                tools.authorize(scope.bot(), "artifact_read");
                rows = listing
                        ? db.artifactPage(chat, q.offset())
                        : List.of(require(db.artifact(chat, q.id())).view().artifact());
            }
            case "MEMORY" -> {
                tools.authorize(scope.bot(), "memory_search");
                // 回执不复制可以随时撤回的记忆正文。
                rows = db.memories(scope.bot().id()).stream()
                        .filter(m -> listing || q.id().equals(m.id()))
                        .skip(q.offset())
                        .limit(q.limit() + 1)
                        .map(m -> Map.of("id", m.id(), "version", m.version(), "updatedAt", m.updatedAt()))
                        .toList();
                if (!listing && rows.isEmpty()) throw missing();
            }
            default -> throw invalid("未知的资源类型。");
        }
        List<JsonNode> items = rows.stream()
                .limit(q.limit())
                .map(r -> (JsonNode) store.json.valueToTree(r))
                .toList();
        return new Page(
                "agent",
                com.cherryoj.text.Utf8.sha256(store.json.writeValueAsString(items)),
                false,
                items,
                rows.size() > q.limit());
    }

    private Outcome evidence(Tools tools, Input input) {
        var scope = input.scope();
        var step = require(store.db.step(scope.conversationId(), uuid(input.text("actionId"))));
        if (!step.runId().equals(scope.run().id())
                || step.tool() == null
                || EVIDENCE.equals(step.tool())
                || "memory_search".equals(step.tool())
                || step.open()
                || step.result() == null
                || !tools.allowed(scope.bot(), step.tool())) throw missing();
        var text = Observation.visibleResult(store, scope, step);
        if (text == null) throw missing();
        int offset = input.args().required("offset").asInt();
        int length = text.codePointCount(0, text.length());
        if (offset >= length) throw invalid("没有更多内容，请核对偏移量。");
        int end = Math.min(length, offset + 3000);
        var item = store.json
                .createObjectNode()
                .put("source", step.tool())
                .put("actionId", step.id())
                .put("version", step.id())
                .put("observedAt", step.updatedAt().toString())
                .put("freshness", "HISTORICAL")
                .put("status", step.status().name())
                .put("offset", offset)
                .put("total", length)
                .put("completeness", offset == 0 && end == length ? "COMPLETE" : "PARTIAL")
                .put("content", text.substring(text.offsetByCodePoints(0, offset), text.offsetByCodePoints(0, end)));
        if (end < length) item.put("nextOffset", end);
        if (Observation.truncated(text)) item.put("truncated", true);
        return done("已读取历史回执", store.json.writeValueAsString(item));
    }
}
