package com.cherryoj.agent;

import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.Tools.Entry;
import com.cherryoj.agent.Tools.Input;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.agent.model.AgentModel.Call;
import com.cherryoj.agent.persistence.AgentMapper.Effect;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentAutonomy;
import java.util.*;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;

/** 一批操作先核对共同基线，再决定是否允许按独立分区串行落库。 */
record OperationBatch(AgentStore store, Tools tools, WorkScope goals) {
    Object comparable(String raw) {
        try {
            var value = store.json.readTree(raw);
            return value == null ? raw : value;
        } catch (JacksonException ignored) {
            // 格式错误的参数只能按原串去重，不妨碍下一轮更正。
            return raw;
        }
    }

    List<Effect> prior(Work run, List<String> names) {
        if (names.isEmpty()) return List.of();
        var root = goals.owner(run);
        return store.db.effects(root.id(), root.revisedAt(), names, tools.mutations());
    }

    boolean tracked(String name) {
        return !tools.policy(name).readOnly() && !EnvironmentTools.WAIT.equals(name);
    }

    record Write(String tool, Set<String> keys) {
        boolean accept(String name, String key, AgentAutonomy autonomy) {
            if (keys.isEmpty()) return keys.add(key);
            return autonomy == AgentAutonomy.AUTONOMOUS
                    && tool.equals(name)
                    && key != null
                    && !keys.contains(null)
                    && keys.add(key);
        }
    }

    String check(
            Scope scope,
            Call call,
            Object args,
            String target,
            Map<String, Write> writes,
            List<Effect> history,
            boolean ownBudget,
            boolean latestBatchOnly) {
        var policy = tools.policy(call.name());
        if (policy.mutation() && target != null && args instanceof JsonNode node) {
            var write = writes.computeIfAbsent(target, k -> new Write(call.name(), new HashSet<>()));
            if (!write.accept(call.name(), policy.batchKey(node), scope.bot().autonomy()))
                return "同一目标的改动会使其他操作的版本失效，请合并为一次保存，或等回执后再继续。";
        }
        // 不用旧操作的成功状态证明本次观察仍有效。重复读取受单批判重、总步数和令牌预算约束。

        if (!tracked(call.name())) return null;
        int failed = 0;
        for (var old : history) {

            if (target != null && old.problemId() != null && !old.problemId().equals(target)) continue;
            if (old.tool().equals(call.name()) && old.arguments() != null && args.equals(comparable(old.arguments()))) {
                if (old.status() == AgentActionStatus.SUCCEEDED) return "相同操作已成功，请复用上次结果，继续下一步。";
                if (old.status() == AgentActionStatus.REJECTED) return "管理员已拒绝该操作，不可重提。";
                if (old.status() == AgentActionStatus.FAILED && !ownBudget && ++failed >= 2) return "相同参数已失败两次，请调整做法。";
            }

            if (latestBatchOnly && old.tool().equals(call.name()) && !Objects.equals(args, comparable(old.arguments())))
                break;
            if (tools.policy(old.tool()).mutation() && old.status() == AgentActionStatus.SUCCEEDED) break;
        }

        return null;
    }

    /** 只有已声明互相独立的分区可接续写事务内的新快照。已审批、不同基线和不同目标均不参与。 */
    void advance(Step written, Input input, Entry entry) {
        var key = entry.policy().batchKey(input.args());
        if (key == null || written.digest() != null || written.problemId() == null || written.baseline() == null)
            return;
        String next = null;
        for (var step : store.db.outstanding(written.runId())) {
            if (step.status() != AgentActionStatus.READY
                    || step.digest() != null
                    || !written.tool().equals(step.tool())
                    || !written.problemId().equals(step.problemId())
                    || !written.baseline().equals(step.baseline())) continue;
            var peer = tools.parse(entry, input.scope(), step.arguments());

            var other = entry.policy().batchKey(peer.args());
            if (other == null || key.equals(other)) continue;
            if (next == null) next = entry.baseline().apply(input);
            store.db.advanceBaseline(step.id(), step.tool(), written.baseline(), next);
        }
    }
}
