package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentStore.*;
import static com.cherryoj.agent.WorkOutcome.*;

import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.Tools.*;
import com.cherryoj.agent.model.AgentModel.Call;
import com.cherryoj.agent.model.AgentModel.Function;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentRole;
import com.cherryoj.contract.States.AgentRunStatus;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.dialect.Dialects;
import java.util.*;

/** 对话接单、修订与完成；实际工具能力由注册表、当前阶段和执行证据共同约束。 */
final class AgentWork {
    private static final String START = "work_start";
    private static final String REPLY = "work_reply";
    private static final String UPDATE = "work_update";
    private static final String PROGRESS = "work_progress";
    private static final int MAX_CORRECTIONS = 2;
    private final AgentStore store;
    private final Tools tools;

    final ProblemWork domain;
    final OperationBatch batch;
    final WorkScope goals;
    private final Map<String, Function> commands = new HashMap<>();
    private final Map<String, Schema> schemas = new HashMap<>();

    AgentWork(AgentStore store, Tools tools, ProblemDelivery delivery) {
        this.store = store;
        this.tools = tools;
        this.goals = new WorkScope(store, delivery);

        this.batch = new OperationBatch(store, tools, goals);
        this.domain = new ProblemWork(store, tools, goals, new ProblemBatch(batch));
        var registry = SchemaRegistry.withDefaultDialect(Dialects.getDraft7());
        var parameters = Tools.workParameters(store.json);
        Map.of(
                        START,
                                "把工作交给后台执行。plan 直接作为给对方的一句简短回复，说明先做什么。出题默认 READY，明确要求上线或正式提交用 PUBLISHED，只要草稿用 DRAFT，仅保存测试点用 TEST_DATA。其他工作用 GENERAL。",
                        REPLY,
                                "答复已有工作的执行情况、进度、结果或历史比较时，必须引用对应 tasks[].id 到 evidenceRunIds，text 留空，系统根据最新回执回答。仅普通交谈、澄清时才填空数组和文字。不会安排后续工作。",
                        UPDATE, "补充、纠正或收紧正在进行的工作要求。禁止仅作口头承诺。要求按现状直接发布时用 publishOnly=true。",
                        PROGRESS, "仅在需要解释重要取舍时更新计划和进展。普通操作有自动进度，不要为报进度单独调用。")
                .forEach((name, description) -> {
                    var schema = parameters.required(name);
                    commands.put(name, new Function(name, description, schema));
                    schemas.put(name, registry.getSchema(schema));
                });
    }

    boolean command(String name) {
        return commands.containsKey(name);
    }

    /** 同一轮的提示、模型参数和回执校验共享领取时的工具范围。 */
    record Offer(
            List<Function> functions,
            boolean busy,
            boolean requiresCommand,
            Set<String> configured,
            Set<String> recheck,
            WorkReview review) {
        boolean includes(String name) {
            return functions.stream().anyMatch(f -> f.name().equals(name));
        }
    }

    WorkReview review(Scope scope, Workspace ws) {
        var evidence = scope.run().dialogue() && !tools.allowed(scope.bot(), "code_run")
                ? WorkEvidence.empty()
                : WorkEvidence.load(store, tools, scope.run(), name -> tools.allowed(scope.bot(), name), ws);
        return new WorkReview(evidence, domain.completed(ws));
    }

    Offer offer(Scope scope, Workspace ws, boolean busy, WorkReview review) {
        var run = scope.run();
        var functions = new ArrayList<Function>();

        var stage = domain.stage(scope, ws);
        if (stage.finished()) return new Offer(List.of(), false, false, Set.of(), Set.of(), review);
        if (ws == null && run.parentId() == null) {
            functions.add(commands.get(START));
            if (busy) functions.add(commands.get(UPDATE));
            if (run.dialogue() && (busy || tools.needsWork(scope.bot()))) {
                functions.add(commands.get(REPLY));
                return new Offer(List.copyOf(functions), busy, true, Set.of(), Set.of(), review);
            }

        } else if (ws != null && stage.mayProgress()) functions.add(commands.get(PROGRESS));
        for (var tool : tools.functions(scope.bot())) {
            if (domain.allowed(stage, tool.name(), ws != null)) functions.add(tool);
        }
        var proof = review.evidence();
        var available = review.available(
                functions, name -> tools.canInvestigate(scope.bot(), name, proof.problemId(), proof.readableReceipt()));
        return new Offer(available, false, false, stage.configured(), stage.recheck(), review);
    }

    private List<Long> sources(Work run, long seen, List<Long> previous) {
        var sequences = new LinkedHashSet<>(previous);
        for (var input : store.db.inputs(run.conversationId(), run.id(), seen)) sequences.add(input.sequence());
        return List.copyOf(sequences);
    }

    void coordinate(Scope scope, Call call, String reply, long seen) {
        var run = scope.run();
        var args = tools.parse(schemas.get(call.name()), call.arguments());
        String chat = run.conversationId();
        switch (call.name()) {
            case REPLY -> {
                store.message(
                        chat,
                        run.id(),
                        AgentRole.ASSISTANT,
                        new WorkReplies(store, tools).answer(scope, args),
                        null,
                        null);
                store.end(run, AgentRunStatus.COMPLETED);
            }
            case START -> {
                String objective = text(args.required("objective").asString(), 1000);
                String plan = text(args.required("plan").asString(), 1000);
                var goal = AgentDelivery.valueOf(args.required("delivery").asString());
                boolean publishOnly = args.required("publishOnly").asBoolean();
                if (publishOnly && goal != AgentDelivery.PUBLISHED) throw invalid("按现状发布仅适用于明确要求公开的工作。");

                var ws = Workspace.start(
                        1, plan, goal, goals.requested(run, seen, args, null), sources(run, seen, List.of()));
                store.db.start(run.id(), objective, store.json.writeValueAsString(ws), seen, publishOnly, store.now());
                store.message(chat, run.id(), AgentRole.ASSISTANT, reply.isBlank() ? plan : reply, null, null);
                store.end(run, AgentRunStatus.READY);
            }
            case UPDATE -> {
                var target = require(store.db.run(chat, args.required("runId").asString()));
                if (!target.active() || target.dialogue() || target.parentId() != null)
                    throw conflict("刚才的工作已经结束，未追加要求。请核对结果后再继续。");
                var ws = target.workspace(store.json);

                if (ws == null) ws = Workspace.start(0, target.objective(), AgentDelivery.GENERAL, null, List.of());
                boolean publishOnly =
                        target.publishOnly() || args.required("publishOnly").asBoolean();
                var requirement = text(args.required("requirement").asString(), 2000);
                var languageIds = goals.requested(run, seen, args, ws);

                store.revise(
                        target,
                        ws.revise(requirement, publishOnly, languageIds, sources(run, seen, ws.sourceSequences())),
                        publishOnly);
                store.message(
                        chat,
                        target.id(),
                        AgentRole.ASSISTANT,
                        publishOnly ? "好，我会保留当前版本，只核对并发布。" : reply.isBlank() ? "好的，我会一起处理。" + requirement : reply,
                        null,
                        null);
                store.end(run, AgentRunStatus.COMPLETED);
            }
            case PROGRESS -> {
                var ws = require(run.workspace(store.json));
                String plan = text(args.required("plan").asString(), 1000);
                String progress = text(args.required("progress").asString(), 1000);
                if (progress.equals(ws.progress()) || run.corrections() > 0) {
                    correct(run, "请直接执行下一步或回答，暂时无需再次说明计划。");
                    return;
                }

                save(run, ws.progress(plan, progress));
                store.db.correction(run.id(), 1, "已记录计划。请推进下一步。", store.now());
                store.message(chat, run.id(), AgentRole.ASSISTANT, progress, null, null);
                store.end(run, AgentRunStatus.READY);
            }
            default -> throw invalid("此工作操作不可用。");
        }
    }

    private void save(Work run, Workspace workspace) {
        store.db.workspace(run.id(), store.json.writeValueAsString(workspace), store.now());
    }

    boolean permits(Scope scope, String name) {
        var ws = scope.run().workspace(store.json);
        return domain.allowed(domain.stage(scope, ws), name, ws != null);
    }

    void finish(Scope scope, Workspace verified, WorkReview review, String reply) {
        var run = scope.run();
        String gap = missingReceipt(run, verified);
        if (gap != null) {
            store.message(run.conversationId(), run.id(), AgentRole.ASSISTANT, gap, null, null);
            store.end(run, AgentRunStatus.FAILED);
            return;
        }
        if (!delivered(verified)) {
            incomplete(scope, verified);
            return;
        }
        var facts = WorkReview.summarize(WorkOutcome.report(verified), review.evidence());
        boolean useFacts = VerificationReceipt.text(verified) != null
                || !review.evidence().summary().isBlank();
        store.message(run.conversationId(), run.id(), AgentRole.ASSISTANT, useFacts ? facts : reply, null, null);
        store.end(run, AgentRunStatus.COMPLETED);
    }

    Outcome evidence(Step step, Outcome result) {
        return domain.evidence(step, result);
    }

    void failed(Step step) {
        if (domain.invalidateOnFailure(step)) recorded(step, step.problemId(), null);
    }

    void recorded(Step step, String problem, String result) {
        var run = store.db.run(step.conversationId(), step.runId());
        store.db.correction(run.id(), 0, null, store.now());

        var updated = domain.record(run.workspace(store.json), step, problem, result);
        if (updated != null) save(run, updated);
    }

    void verified(Work run, Workspace ws) {
        if (ws == null || ws.checkedAt() == null) return;
        save(run, ws);
    }

    String report(Work run, Workspace ws) {
        if (run.dialogue()) return WorkOutcome.report(ws);
        return WorkReview.summarize(WorkOutcome.report(ws), WorkEvidence.load(store, tools, run, name -> true, ws));
    }

    String missingReceipt(Work run, Workspace ws) {
        return domain.missingReceipt(run, ws);
    }

    void incomplete(Scope scope, Workspace ws) {
        var run = store.db.run(scope.conversationId(), scope.run().id());
        String next = domain.permissionHint(scope, ws);
        if (next == null) {
            correct(run, missing(ws));
            return;
        }
        store.message(run.conversationId(), run.id(), AgentRole.ASSISTANT, report(run, ws) + next, null, null);
        store.end(run, AgentRunStatus.FAILED);
    }

    void correct(Work run, String issue) {
        if (run.corrections() >= MAX_CORRECTIONS) {
            var ws = run.workspace(store.json);
            var status = report(run, ws);
            String reason = status.contains(issue) || ws != null && issue.equals(missing(ws)) ? "" : issue;
            store.message(
                    run.conversationId(),
                    run.id(),
                    AgentRole.ASSISTANT,
                    status + reason + "我先停在这里，已保存的内容会保留。",
                    null,
                    null);
            store.end(run, AgentRunStatus.FAILED);
            return;
        }
        store.db.correction(run.id(), run.corrections() + 1, clip(issue, 1000), store.now());
        store.end(run, AgentRunStatus.READY);
    }
}
