package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentStore.uuid;
import static com.cherryoj.agent.EnvironmentTools.WAIT;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.AgentDtos.Waiting;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.Tools.*;
import com.cherryoj.contract.States;
import com.cherryoj.error.OperationFailure;
import java.time.Instant;
import java.util.List;
import java.util.Set;

/** 条件只用于唤醒原步骤，不能代替权限、容量预留或交付验证。 */
public record ConditionWaits(AgentStore store, Probe probe) implements Provider {
    public record JobChanged(String id) {}

    public interface Probe {
        Observation language(String language, boolean capacity);

        Observation job(String problem, String job, boolean verification);
    }

    /** 满足时返回实际状态，否则仅在已知租约或冷却到期时定时复核。 */
    public record Observation(String status, Instant nextChange) {}

    record Check(Outcome outcome, Instant alarm) {}

    @Override
    public void register(Tools tools) {
        tools.register(
                new Tool(
                        WAIT,
                        "等待条件",
                        "环境感知",
                        "单独调用。按语言等待节点上线或正式判题容量，或按 problemId、jobId 等待构建或验证结束。"
                                + "无关参数填 null，timeoutSeconds 为 1–86400。自动唤醒，无需查询进度。作业结束不代表成功。",
                        false),
                Tools.workParameters(store.json).required(WAIT),
                store.events::enabled,
                Tools.Policy.of(WORK, RELEASE),
                Execution.ATOMIC,
                i -> null,
                i -> start(tools, i));
    }

    public List<String> affectedLanguages(Set<String> languages) {
        return languages.isEmpty() ? List.of() : store.conditions.byLanguages(languages);
    }

    public List<String> affectedJob(String job) {
        return store.conditions.byJob(job);
    }

    private Outcome start(Tools tools, Input input) {
        var run = input.scope().run();
        var workspace = run.workspace(store.json);
        if (workspace == null || workspace.waiting() != null) throw invalid("请在工作中单独等待一个条件。");
        var deadline =
                store.now().plusSeconds(input.args().required("timeoutSeconds").asInt());
        var check = inspect(tools, input, deadline);
        if (!check.outcome().waiting()) return check.outcome();
        store.conditions.add(
                input.actionId(),
                input.args().required("languageId").stringValue(null),
                input.args().required("jobId").stringValue(null));
        store.waiting(run, new Waiting(check.outcome().summary(), deadline));
        return check.outcome();
    }

    Check recheck(Tools tools, Scope scope, Step step) {
        var pending = require(scope.run().workspace(store.json)).waiting();
        if (pending == null) throw new IllegalStateException("Missing wait deadline");
        if (!pending.deadline().isAfter(store.now())) return failed("等待已超时，未确认条件达成。");
        try {
            var input = tools.parse(tools.authorize(scope.bot(), WAIT), scope, step.arguments());
            return inspect(tools, input, pending.deadline());
        } catch (AgentException | OperationFailure invalidated) {
            return failed("等待目标已不可用或授权已变化。");
        }
    }

    private static Check failed(String reason) {
        return new Check(new Outcome(reason, null, null, null, false, true), null);
    }

    private Check inspect(Tools tools, Input input, Instant deadline) {
        String condition = input.text("condition");
        String language = input.args().required("languageId").stringValue(null);
        String problem = input.args().required("problemId").stringValue(null);
        String job = input.args().required("jobId").stringValue(null);
        var bot = input.scope().bot();
        Observation observed;
        String reason;
        switch (condition) {
            case "LANGUAGE_AVAILABLE", "LANGUAGE_ONLINE" -> {
                if (!tools.allowed(bot, "judge_nodes") && !tools.allowed(bot, "language_list"))
                    throw invalid("等待语言需要节点或语言目录权限。");
                if (language == null || !language.matches(States.LANGUAGE_ID_PATTERN) || job != null || problem != null)
                    throw invalid("等待节点时请仅填写语言编号。");
                boolean capacity = condition.equals("LANGUAGE_AVAILABLE");
                observed = probe.language(language, capacity);
                reason = language + (capacity ? " 判题容量可用" : " 节点上线");
            }
            case "BUILD_FINISHED", "VERIFICATION_FINISHED" -> {
                boolean verification = condition.equals("VERIFICATION_FINISHED");
                tools.authorize(bot, verification ? DataChecks.TOOL : "authoring_result");
                if (language != null) throw invalid("等待作业时无需填写语言编号。");
                observed = probe.job(uuid(problem), uuid(job), verification);
                reason = verification ? "数据验证结束" : "构建任务结束";
            }
            default -> throw invalid("未知等待条件。");
        }
        if (observed.status() != null) {
            var result = store.json
                    .createObjectNode()
                    .put("condition", condition)
                    .put("status", observed.status())
                    .put("observedAt", store.now().toString());
            if (language != null) result.put("languageId", language);
            else result.put("problemId", problem).put("jobId", job);
            return new Check(Outcome.done("已确认" + reason + " · " + observed.status(), result.toString()), null);
        }
        var next = observed.nextChange();
        return new Check(
                new Outcome("等待" + reason, null, null, null, true),
                next != null && next.isBefore(deadline) ? next : deadline);
    }
}
