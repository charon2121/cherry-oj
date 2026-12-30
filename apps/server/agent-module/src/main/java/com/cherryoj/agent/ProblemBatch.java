package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.AgentWork.Offer;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.agent.model.AgentModel.Call;
import com.cherryoj.agent.persistence.AgentMapper.Effect;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentDelivery;
import java.util.*;
import tools.jackson.databind.JsonNode;

/** 交付目标对同批操作的额外约束。通用判重只处理调用、版本和分区。 */
record ProblemBatch(OperationBatch batch) {
    private boolean currentEdit(Workspace ws, Effect old) {
        return old.status() == AgentActionStatus.SUCCEEDED
                && old.tool().equals("problem_update")
                && ws.problemId().equals(old.problemId());
    }

    boolean alreadyEdited(Work run, Workspace ws) {
        return batch.prior(run, List.of("problem_update")).stream().anyMatch(step -> currentEdit(ws, step));
    }

    private Set<String> editedFields(Object arguments) {
        if (!(arguments instanceof JsonNode node) || !node.path("draft").isString()) return Set.of();
        var draft = batch.comparable(node.path("draft").asString());
        return draft instanceof JsonNode body && body.isObject() ? new HashSet<>(body.propertyNames()) : Set.of();
    }

    String check(Offer offer, List<Call> calls) {
        if (calls.stream().anyMatch(c -> c.name().equals(DataChecks.TOOL)) && calls.size() != 1)
            return "请单独验证这批数据，收到回执后再继续。";
        if (!offer.recheck().isEmpty()
                && calls.stream()
                        .anyMatch(c -> !EnvironmentTools.exploration(c.name())
                                && !c.name().equals(DriverChecks.TOOL)
                                && !c.name().equals(DataChecks.TOOL)))
            return "改动已保存，驱动尚未复验。请先用 problem_verify_driver 复验修改过的语言，不要再次写入。";
        if (calls.size() > 1 && calls.stream().anyMatch(c -> c.name().equals("problem_create")))
            return "每次只创建一道题，取得新题编号后再继续。";
        if (calls.stream().filter(c -> c.name().equals("problem_set_languages")).count() > 1)
            return "请将各语言配置放在同一次操作里，或先保存一批再继续。";

        if (calls.stream().anyMatch(call -> call.name().equals(DriverChecks.TOOL))) {
            var verifying = new HashSet<String>();
            String problem = null;
            for (var call : calls) {
                if (!call.name().equals(DriverChecks.TOOL)) return "验证驱动必须单独执行，不得同时修改或发布。";
                if (!(batch.comparable(call.arguments()) instanceof JsonNode args)) continue;
                String id = args.path("problemId").asString("");
                if (problem != null && !problem.equals(id)) return "请只验证本次目标题目。";
                problem = id;
                String language = args.path("languageId").asString("");
                if (!offer.recheck().isEmpty() && !offer.recheck().contains(language)) return "请先复验已修复的驱动，再处理其他语言。";
                if (!verifying.add(language)) return "每门语言一次只验证一轮。";
            }
        }

        return null;
    }

    String checkWrite(Offer offer, Workspace ws, List<Effect> history, Call call, Object args) {
        if (call.name().equals("problem_set_languages")
                && args instanceof JsonNode node
                && node.path("languages")
                        .valueStream()
                        .anyMatch(row -> offer.configured()
                                .contains(row.path("languageId").asString(""))))
            return "这门语言已按本次要求保存并就绪，请保留它，只处理缺项。全部目标已达到时直接回复。";

        if (call.name().equals("problem_update") && args instanceof JsonNode node) {
            var fields = editedFields(args);
            var id = node.path("problemId").asString("");
            // 就绪后重复生成驱动等大字段，哪怕只换了局部变量名，也不应导致一次新的覆盖。
            if (ws != null && ws.delivery() == AgentDelivery.PUBLISHED && ws.ready() && id.equals(ws.problemId())) {
                for (var old : history) {
                    if (currentEdit(ws, old)
                            && !Collections.disjoint(fields, editedFields(batch.comparable(old.arguments()))))
                        return "这些字段已保存且题目已通过公开检查。没有新的修订要求，请保留现状，继续发布。";
                }
            }
        }

        return null;
    }

    /** 同批去重，跨轮只拦截重复写入。上一次观测不能证明当前对象仍未变化。 */
    String duplicate(Scope scope, Offer offer, List<Call> calls) {
        var run = scope.run();
        if (calls.stream().anyMatch(c -> c.name().equals(EnvironmentTools.WAIT)) && calls.size() != 1)
            return "等待条件应单独登记。";

        var conflict = check(offer, calls);
        if (conflict != null) return conflict;
        var names =
                calls.stream().map(Call::name).filter(batch::tracked).distinct().toList();
        var history = batch.prior(run, names);
        var ws = batch.goals().owner(run).workspace(batch.store().json);
        var writes = new HashMap<String, OperationBatch.Write>();
        var unique = new HashSet<Map.Entry<String, Object>>();
        for (var call : calls) {
            var args = batch.comparable(call.arguments());
            if (!unique.add(Map.entry(call.name(), args))) return "这批操作有重复项，请只提交一次。";

            var issue = checkWrite(offer, ws, history, call, args);
            if (issue != null) return issue;
            var target = args instanceof JsonNode node ? node.path("problemId").asString(null) : null;
            var repeated = batch.check(
                    scope,
                    call,
                    args,
                    target,
                    writes,
                    history,
                    call.name().equals(DriverChecks.TOOL),
                    call.name().equals(DataChecks.TOOL));
            if (repeated != null) return repeated;
        }
        return null;
    }
}
