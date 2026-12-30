package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.invalid;

import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.agent.persistence.WorkHistory.Activity;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentDriverStatus;
import java.util.*;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;

/** 模型只定位所谈的工作。提交消息时在会话锁内读取事实，不信任生成答复中的数量、结论或历史快照。 */
record WorkReplies(AgentStore store, Tools tools) {
    String answer(Scope scope, JsonNode args) {
        var refs = args.required("evidenceRunIds");
        if (refs.isEmpty()) return AgentStore.text(args.required("text").asString(), 16000);
        var ids = refs.valueStream().map(JsonNode::asString).distinct().toList();
        var resolved = store.db.referencedWork(scope.conversationId(), ids).stream()
                .filter(run -> !run.dialogue()
                        && run.botVersion() == scope.run().botVersion()
                        && scope.conversationId().equals(run.conversationId()))
                .collect(Collectors.toMap(Work::id, run -> run));
        if (!resolved.keySet().containsAll(ids)) throw invalid("请仅引用本会话当前有权查看的后台工作编号。无法区分时先询问，不要猜测结果。");
        Predicate<String> allowed = name -> tools.allowed(scope.bot(), name);
        var histories = WorkEvidence.loadAll(store, tools, resolved.values(), allowed);
        var activity = activity(store, resolved.values(), allowed);
        var reply = new StringJoiner("\n\n");
        for (String id : ids) {
            var run = resolved.get(id);
            String title = ids.size() > 1 ? AgentStore.clip(run.objective(), 72) + "\n" : "";
            reply.add(title + describe(run, histories.get(id), activity.getOrDefault(id, List.of()), allowed));
        }
        return reply.toString();
    }

    static Map<String, List<Activity>> activity(AgentStore store, Collection<Work> runs, Predicate<String> allowed) {
        if (runs.isEmpty()) return Map.of();
        String chat = runs.iterator().next().conversationId();
        var work = runs.stream().collect(Collectors.toMap(Work::id, run -> run));
        if (runs.stream().anyMatch(run -> !chat.equals(run.conversationId())))
            throw new IllegalArgumentException("Mixed conversations");
        return store.db.workActivity(chat, List.copyOf(work.keySet())).stream()
                .filter(step -> work.containsKey(step.runId())
                        && Objects.equals(work.get(step.runId()).revisedAt(), step.revisedAt())
                        && step.tool() != null
                        && allowed.test(step.tool()))
                .collect(Collectors.groupingBy(Activity::runId));
    }

    private String describe(Work run, WorkEvidence evidence, List<Activity> activity, Predicate<String> allowed) {
        var ws = run.workspace(store.json);
        var pending = activity.stream().filter(Activity::open).toList();
        String status = switch (run.status()) {
            case COMPLETED -> "工作已结束。";
            case CANCELLED -> "工作已停止。";
            case FAILED -> "工作未完成，已停止。";
            case READY, RUNNING, WAITING ->
                pending.stream().anyMatch(s -> s.status() == AgentActionStatus.PENDING)
                        ? "正在等你确认。"
                        : ws != null && ws.waiting() != null ? "正在等待。" : "正在处理。";
        };
        String report = WorkOutcome.report(ws);
        if (ws != null
                && ws.problemId() == null
                && !report.isBlank()
                && ws.waiting() == null
                && !allowed.test("problem_create")) report = "还没有核对目标题目。";
        // 等待中的回执必须保留条件；已有验证批次由同一份历史摘要补充，不能覆盖条件或重复报数。
        var sections = new StringJoiner("\n").add(status + WorkReview.summarize(report, evidence));
        pendingChecks(ws, pending, allowed, sections);
        if (ws != null && ws.waiting() != null) return sections.toString();
        var last = activity.stream().filter(step -> !step.open()).findFirst().orElse(null);
        if (last != null
                && EnvironmentTools.WAIT.equals(last.tool())
                && (last.status() == AgentActionStatus.SUCCEEDED || last.status() == AgentActionStatus.FAILED)) {
            sections.add(last.summary());
        } else if (evidence.summary().isBlank() && (ws == null || ws.dataVerification() == null)) {
            if (last == null) sections.add("本次还没有已完成的操作回执。");
            else if (report.isBlank()) sections.add(operation(last));
        }
        return sections.toString();
    }

    private String operation(Activity step) {
        var label = tools.catalog().stream()
                .filter(t -> t.name().equals(step.tool()))
                .map(AgentDtos.Tool::label)
                .findFirst()
                .orElse("操作");
        return label
                + switch (step.status()) {
                    case SUCCEEDED -> "已执行。";
                    case REJECTED -> "已拒绝，未执行。";
                    case FAILED -> "执行失败。";
                    default -> "未完成。";
                };
    }

    private static void pendingChecks(
            Workspace ws, List<Activity> pending, Predicate<String> allowed, StringJoiner sections) {
        if (pending.stream().anyMatch(s -> DataChecks.TOOL.equals(s.tool()))) sections.add("有一批验证尚无完整回执，未计入结果。");
        if (pending.stream().anyMatch(s -> DriverChecks.TOOL.equals(s.tool()))) {
            sections.add("本轮驱动验证尚无完整回执。");
        } else if (ws != null && allowed.test(DriverChecks.TOOL)) {
            String untouched = ws.languages().stream()
                    .filter(l -> l.driverVerification() != null
                            && l.driverVerification().attempts() == 0
                            && l.driverVerification().status() == AgentDriverStatus.PENDING)
                    .map(AgentDtos.WorkspaceLanguage::displayName)
                    .collect(Collectors.joining("、"));
            if (!untouched.isBlank()) sections.add(untouched + " 驱动尚未执行。");
        }
    }
}
