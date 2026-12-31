package com.cherryoj.agent;

import static com.cherryoj.agent.AgentDtos.*;
import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentRows.*;
import static com.cherryoj.agent.AgentStore.*;
import static com.cherryoj.agent.Tools.*;

import com.cherryoj.agent.model.AgentModel;
import com.cherryoj.agent.model.ModelFailure;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentRole;
import com.cherryoj.contract.States.AgentRunStatus;
import com.cherryoj.contract.States.AgentTriggerKind;
import com.cherryoj.error.OperationFailure;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Function;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 只认识执行步骤、工具、权限和预算。用户消息的含义由模型结合上下文判断。 */
public final class AgentRuntime {
    private static final int MAX_MODEL_ATTEMPTS = 3;
    private final AgentStore store;
    private final AgentMapper db;
    private final TransactionTemplate tx;
    private final AgentModel model;
    private final AgentConnections connections;
    private final AgentContext context;
    private final AgentWork coordination;
    private final Tools tools;
    private final AgentEvents events;
    private final ConditionWaits waits;

    public AgentRuntime(
            AgentStore store,
            Tools tools,
            AgentModel model,
            AgentConnections connections,
            ProblemDelivery delivery,
            ConditionWaits waits,
            PlatformTransactionManager transactions) {
        this.waits = waits;
        this.store = store;
        this.db = store.db;
        this.events = store.events;
        this.tools = tools;
        this.model = model;
        this.connections = connections;
        this.context = new AgentContext(store, tools);
        this.coordination = new AgentWork(store, tools, delivery);
        this.tx = new TransactionTemplate(transactions);
        tx.setIsolationLevel(TransactionTemplate.ISOLATION_READ_COMMITTED);
    }

    private record Claim(Scope scope, Step step, long sequence, ConnectionRow connection, boolean busy) {}

    private record Dispatch(Claim claim, Workspace workspace, boolean checkOnly) {
        boolean needsInspection() {
            return WorkOutcome.needsInspection(workspace);
        }
    }

    private BotRow lockStepBot(String id) {
        // 读到步骤到取得锁之间可能发生清空。提醒随 Bot 迁移，其他旧步骤在新会话中无效。
        var botId = db.stepBot(id);
        return botId == null ? null : db.lockCurrentBot(botId);
    }

    private <T> T locked(String id, int attempt, Function<Claim, T> body) {
        return tx.execute(t -> {
            var bot = lockStepBot(id);
            var step = bot == null ? null : db.lockStep(bot.conversationId(), id);
            if (step == null || step.attemptNo() != attempt || !step.open()) {
                events.settle(id, attempt);
                return null;
            }
            String chat = step.conversationId();
            if (step.kind() == Kind.ALARM) return body.apply(new Claim(null, step, 0, null, false));
            var work = db.run(chat, step.runId());
            // 与会话锁内的领取绑定。旧执行即使迟到也不能把已构造的上下文发到新地址。
            var connection = connections.resolve(bot);
            if (!bot.enabled()
                    || !work.active()
                    || bot.policyVersion() != work.botVersion()
                    || !events.administrator(bot.ownerId())
                    || connection == null
                    || !connection.configured()) {
                store.cancel(work, "授权或模型配置已变化，任务已停止。");
                events.settle(id, attempt);
                store.changed(bot.ownerId(), chat);
                return null;
            }
            boolean busy = work.dialogue() && db.active(chat).stream().anyMatch(w -> !w.dialogue());
            long sequence = work.inputSequence() == null ? db.lastSequence(chat) : work.inputSequence();
            return body.apply(
                    new Claim(new Scope(bot.ownerId(), bot.view(store.json), work), step, sequence, connection, busy));
        });
    }

    /** 同一个 Outbox 事件负责启动恢复、登记后的二次核对和单次到期提醒。重复信号在原步骤锁内去重。 */
    public Instant recover(String id, int attempt) {
        return locked(id, attempt, c -> {
            var step = c.step();
            if (step.status() == AgentActionStatus.WAITING && EnvironmentTools.WAIT.equals(step.tool())) {
                var check = waits.recheck(tools, c.scope(), step);
                if (check.outcome().waiting()) return check.alarm();
                store.clearWait(c.scope().run(), step);
                finishTool(step, check.outcome());
                store.changed(c.scope().owner(), step.conversationId());
                return null;
            }
            if (step.status() != AgentActionStatus.RUNNING) return null;
            if (step.leaseUntil().isAfter(store.now())) return step.leaseUntil();
            store.interrupt(id);
            if (attempt < MAX_MODEL_ATTEMPTS && step.kind() == Kind.MODEL) retry(c, store.now(), ModelFailure.TIMEOUT);
            else fail(c, "执行租约已到期，请核对原操作结果。");
            store.changed(c.scope().owner(), step.conversationId());
            return null;
        });
    }

    public void execute(String id, int attempt, Runnable claimed) {
        var dispatch = locked(id, attempt, c -> {
            var step = c.step();
            if (step.status() != AgentActionStatus.READY) return null;
            if (step.kind() == Kind.ALARM) {
                fire(step);
                return null;
            }
            var work = c.scope().run();
            boolean checkOnly = false;
            if (step.kind() == Kind.MODEL) {
                // 退避期间的补充消息已有新的任务承接，首轮还没有产生工具效果。
                if (attempt > 1
                        && work.dialogue()
                        && !c.busy()
                        && work.steps() == attempt - 1
                        && db.hasQueuedInput(step.conversationId())) {
                    db.finish(id, AgentActionStatus.CANCELLED, null, "已合并到后续消息", null, store.now());
                    events.settle(id, attempt);
                    store.end(work, AgentRunStatus.CANCELLED);
                    store.changed(c.scope().owner(), step.conversationId());
                    return null;
                }
                var root = db.run(step.conversationId(), work.rootId());
                // 最后一次写入也要核对实际结果。核对不发起模型请求，不占用额度。
                checkOnly = root.steps() >= c.scope().bot().maxSteps()
                        || remaining(root, c.scope().bot()) <= 0;
            }
            var next = new Dispatch(c, step.kind() == Kind.MODEL ? work.workspace(store.json) : null, checkOnly);
            // 已绑定题目的工作先重查交付结果，确需再请求模型时才扣本次额度。
            if (step.kind() == Kind.MODEL && !checkOnly && !next.needsInspection()) debit(work, 1, 0, 0);
            if (db.claim(
                            id,
                            attempt,
                            store.now().plus(Duration.ofMinutes(step.kind() == Kind.MODEL ? 4 : 12)),
                            store.now())
                    != 1) throw new IllegalStateException("Lost agent step");
            store.changed(c.scope().owner(), step.conversationId());
            return next;
        });
        if (dispatch == null) return;
        var claim = dispatch.claim();
        claimed.run();
        try {
            if (claim.step().kind() == Kind.MODEL) {
                respond(dispatch);
            } else {
                executeTool(claim);
            }
        } catch (ModelFailure failure) {
            commit(claim, c -> {
                var work = c.scope().run();
                var root = db.run(work.conversationId(), work.rootId());
                boolean canRetry = c.step().kind() == Kind.MODEL
                        && failure.retryable()
                        && attempt < MAX_MODEL_ATTEMPTS
                        && root.steps() < c.scope().bot().maxSteps()
                        && remaining(root, c.scope().bot()) > 0;
                LoggerFactory.getLogger(AgentRuntime.class)
                        .warn(
                                "agent.model.failure step={} attempt={} reason={} retry={}",
                                id,
                                attempt,
                                failure.code(),
                                canRetry);
                if (canRetry) retry(c, store.now().plusSeconds(attempt == 1 ? 1 : 3), failure.code());
                else fail(c, failure.getMessage());
            });
        } catch (RuntimeException error) {
            var reason = safeFailure(error);
            if (!(error instanceof AgentException))
                LoggerFactory.getLogger(AgentRuntime.class)
                        .warn(
                                "agent.step.failed step={} type={}",
                                id,
                                error.getClass().getSimpleName());
            commit(claim, c -> fail(c, reason));
        }
    }

    private void respond(Dispatch dispatch) {
        var claim = dispatch.claim();
        var scope = claim.scope();
        var ws = dispatch.workspace();
        // 只在工作被唤醒时重新核对，已有结果可能在管理员操作或节点变化后失效。
        if (dispatch.needsInspection()) {
            ws = external(claim, () -> coordination.domain.inspect(scope));
            if (ws == null) return;
        }
        var history = db.history(scope.run().id());
        if (dispatch.needsInspection() || dispatch.checkOnly()) {
            var checked = ws;
            boolean delivered =
                    WorkOutcome.completedByReceipt(scope.run(), checked, tools, history, dispatch.checkOnly());
            boolean finish = delivered || dispatch.checkOnly();
            commit(claim, c -> {
                coordination.verified(c.scope().run(), checked);
                if (finish) finishFromReceipt(c, checked, delivered);
                else debit(c.scope().run(), 1, 0, 0);
            });
            if (finish) return;
        }
        var review = coordination.review(scope, ws);
        var offer = coordination.offer(scope, ws, claim.busy(), review);
        var prompt = context.build(
                scope,
                claim.sequence(),
                claim.step(),
                offer,
                ws,
                history,
                (input, output) -> recordUsage(claim, input, output));
        var reply = external(claim, () -> model.respond(connections.open(claim.connection()), prompt));
        if (reply == null) return;
        boolean command = reply.calls().stream().anyMatch(call -> coordination.command(call.name()));
        List<Plan> plans = command || offer.requiresCommand()
                ? List.of()
                : reply.calls().stream().map(call -> review(scope, call, offer)).toList();
        // 模型可能想提前结束，或在它回复前题库又发生变化。最终结论不能取自模型本身。
        var verified = reply.calls().isEmpty() && WorkOutcome.needsInspection(ws)
                ? external(claim, () -> coordination.domain.inspect(scope))
                : ws;
        commit(claim, c -> answer(c, reply, claim.sequence(), plans, command, offer, verified));
    }

    private void finishFromReceipt(Claim claim, Workspace checked, boolean delivered) {
        var run = claim.scope().run();
        String gap = coordination.missingReceipt(run, checked);
        if (gap != null || !delivered) {
            fail(claim, gap != null ? gap : "本次任务已达到调用次数或用量上限。", checked);
            return;
        }
        var step = claim.step();
        db.finish(step.id(), AgentActionStatus.SUCCEEDED, null, "已核对验证和交付结果", null, store.now());
        events.settle(step.id(), step.attemptNo());
        if (db.active(run.conversationId()).stream().anyMatch(Work::dialogue)) {
            store.end(run, AgentRunStatus.READY);
            return;
        }
        store.message(
                run.conversationId(), run.id(), AgentRole.ASSISTANT, coordination.report(run, checked), null, null);
        store.end(run, AgentRunStatus.COMPLETED);
    }

    /** 交接同一模型步骤的尝试，旧投递在同一事务结清，不重投已执行的工具。 */
    private void retry(Claim c, Instant due, String reason) {
        var step = c.step();
        var work = c.scope().run();
        // 接单请求与后台出题会沿用同一个工作编号。前台中断不应改变新工作的起始策略。
        if (!work.authoringInterrupted() && ModelFailure.requiresRecovery(reason)) {
            var workspace = work.workspace(store.json);
            if (workspace != null && workspace.delivery() != AgentDelivery.GENERAL)
                db.markAuthoringInterrupted(work.id(), store.now());
        }
        events.settle(step.id(), step.attemptNo());
        db.retry(step.id(), reason, store.now());
        events.enqueue(step.id(), step.attemptNo() + 1, due);
    }

    private static int remaining(Work root, Bot b) {
        return b.tokenBudget() - root.inputTokens() - root.outputTokens();
    }

    private void debit(Work work, int steps, int input, int output) {
        db.usage(work.id(), steps, input, output, store.now());
        if (!work.id().equals(work.rootId())) db.usage(work.rootId(), steps, input, output, store.now());
    }

    // 在模型调用线程独立提交。旧尝试即使已失去执行权，仍须计入真实用量，但不能结清事件或恢复已清空的会话。
    private void recordUsage(Claim claim, int input, int output) {
        var step = claim.step();
        var scope = claim.scope();
        tx.executeWithoutResult(t -> {
            var bot = db.lockCurrentBot(scope.bot().id());
            if (bot == null || !bot.conversationId().equals(step.conversationId())) return;
            if (db.hasUsage(step.id(), step.attemptNo())) return;
            db.addUsage(step.id(), step.attemptNo(), input, output);
            debit(scope.run(), 0, input, output);
            store.changed(scope.owner(), step.conversationId());
        });
    }

    private <T> T external(Claim claim, Callable<T> call) {
        var step = claim.step();
        var future = new FutureTask<>(call);
        Runnable stop = () -> future.cancel(true);
        store.register(step.id(), stop);
        try {
            if (!owns(db.step(step.conversationId(), step.id()), step.attemptNo())) return null;
            Thread.startVirtualThread(future);
            return future.get();
        } catch (CancellationException cancelled) {
            return null;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return null;
        } catch (ExecutionException e) {
            if (e.getCause() instanceof RuntimeException known) throw known;
            throw new IllegalStateException("Agent execution interrupted");
        } finally {
            store.unregister(step.id(), stop);
            future.cancel(true);
        }
    }

    private boolean owns(Step step, int attempt) {
        return step != null
                && step.status() == AgentActionStatus.RUNNING
                && step.attemptNo() == attempt
                && step.leaseUntil().isAfter(store.now());
    }

    private void commit(Claim claim, java.util.function.Consumer<Claim> action) {
        locked(claim.step().id(), claim.step().attemptNo(), current -> {
            if (owns(current.step(), claim.step().attemptNo())) {
                action.accept(current);
                store.changed(current.scope().owner(), current.step().conversationId());
            }
            return null;
        });
    }

    private String safeFailure(RuntimeException error) {
        if (error instanceof AgentException known) return known.getMessage();
        if (error instanceof OperationFailure business) {

            return ProblemWork.failure(business.code());
        }
        return "执行失败，请核对操作记录。";
    }

    private void answer(
            Claim c,
            AgentModel.Reply reply,
            long seen,
            List<Plan> plans,
            boolean command,
            AgentWork.Offer offer,
            Workspace verified) {
        var step = c.step();
        var run = c.scope().run();
        String chat = step.conversationId();
        if (remaining(db.run(chat, run.rootId()), c.scope().bot()) < 0) {
            fail(c, "模型用量超出本次预算，已停止后续调用。");
            return;
        }
        db.finish(step.id(), AgentActionStatus.SUCCEEDED, null, "模型已响应", null, store.now());
        events.settle(step.id(), step.attemptNo());
        if (offer.requiresCommand() && !command) {
            coordination.correct(
                    run,
                    offer.busy()
                            ? "请在 work_reply、work_update 和 work_start 中选择一项。改变现有要求必须用 work_update。"
                            : "需要执行或查询必须用 work_start，仅纯问答用 work_reply。");
            return;
        }
        // 尚未采取任何行动的连续输入可以合并。已在后台工作的任务只听取明确的修订。
        if (run.dialogue() && !c.busy() && !command && db.hasNewInput(chat, seen)) {
            store.end(run, AgentRunStatus.CANCELLED);
            return;
        }
        if (command) {
            if (reply.calls().size() != 1
                    || !offer.includes(reply.calls().getFirst().name())) {
                coordination.correct(run, "工作协调需单独调用，不能与其他操作混用。");
                return;
            }
            try {
                coordination.coordinate(c.scope(), reply.calls().getFirst(), reply.text(), seen);
            } catch (AgentException error) {
                coordination.correct(run, error.getMessage());
            }
            return;
        }
        if (reply.calls().isEmpty()) {
            if (!run.dialogue() && db.active(chat).stream().anyMatch(Work::dialogue)) {
                store.end(run, AgentRunStatus.READY);
                return;
            }
            coordination.verified(run, verified);

            coordination.finish(c.scope(), verified, offer.review(), reply.text());
            return;
        }
        for (var call : reply.calls()) {
            if (offer.includes(call.name())) continue;
            var reason = offer.review().rejection(call.name());
            if (reason != null) {
                coordination.correct(run, reason);
                return;
            }
        }
        var issue = coordination.domain.batch().duplicate(c.scope(), offer, reply.calls());
        if (issue != null) {
            coordination.correct(run, issue);
            return;
        }
        if (run.dialogue()) db.start(run.id(), run.objective(), null, seen, false, store.now());
        db.state(run.id(), AgentRunStatus.WAITING, store.now());
        for (var plan : plans) savePlan(c.scope(), plan);
        store.advance(chat, run.id());
    }

    private record Plan(AgentModel.Call call, String baseline, String problem, String failure) {}

    /** 构建预检可能需要题目快照，不占用会话锁，也不能因工具参数错误回滚整轮回复。 */
    private Plan review(Scope scope, AgentModel.Call call, AgentWork.Offer offer) {
        try {
            var entry = tools.authorize(scope.bot(), call.name());
            if (!offer.includes(call.name())) throw invalid("当前步骤不允许此操作，请先确认工作目标。");
            var input = tools.parse(entry, scope, call.arguments());
            coordination.goals.requireTarget(entry, input);
            return new Plan(
                    call,
                    entry.baseline().apply(input),
                    input.args().path("problemId").asString(null),
                    null);
        } catch (AgentException | OperationFailure e) {
            return new Plan(call, null, null, safeFailure(e));
        }
    }

    private void savePlan(Scope scope, Plan plan) {
        String id = store.id();
        Work run = scope.run();
        var call = plan.call();
        if (plan.failure() != null) {
            db.addStep(
                    id,
                    run.conversationId(),
                    run.id(),
                    Kind.TOOL,
                    call.name(),
                    call.arguments(),
                    null,
                    null,
                    AgentActionStatus.FAILED,
                    clip(plan.failure(), 1000),
                    null,
                    store.now());
            return;
        }
        var entry = tools.authorize(scope.bot(), call.name());

        String label = coordination.domain.label(entry, call, run);
        boolean approval = tools.requiresApproval(scope.bot(), entry);
        String digest = approval ? digest(id, scope, call, plan.baseline()) : null;
        db.addStep(
                id,
                run.conversationId(),
                run.id(),
                Kind.TOOL,
                call.name(),
                call.arguments(),
                plan.baseline(),
                digest,
                approval ? AgentActionStatus.PENDING : AgentActionStatus.READY,
                label,
                plan.problem(),
                store.now());
        if (!approval) db.hold(id, true);
    }

    private String digest(String id, Scope scope, AgentModel.Call call, String baseline) {
        String input = store.json.writeValueAsString(Arrays.asList(
                id,
                scope.owner(),
                scope.run().id(),
                scope.run().botVersion(),
                call.name(),
                call.arguments(),
                baseline));
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private void executeTool(Claim claim) {
        var tool = tools.authorize(claim.scope().bot(), claim.step().tool());
        if (tool.execution() == Execution.ATOMIC) {
            commit(claim, c -> finishTool(c.step(), perform(c, tool)));
        } else {
            var result = external(claim, () -> perform(claim, tool));
            if (result != null) commit(claim, c -> finishTool(c.step(), result));
        }
    }

    private Outcome perform(Claim c, Entry entry) {
        var step = c.step();

        if (!coordination.permits(c.scope(), step.tool())) throw conflict("当前工作不允许此操作。");
        if (tools.requiresApproval(c.scope().bot(), entry) && !Boolean.TRUE.equals(step.approved()))
            throw conflict("尚未批准此操作。");
        var input = tools.parse(entry, c.scope(), step.arguments());
        coordination.goals.requireTarget(entry, input);
        if (!Objects.equals(step.baseline(), entry.baseline().apply(input))) throw conflict("目标状态已变更，原确认失效。");
        var result = entry.handler().apply(input.bound(step.baseline(), step.id(), () -> {
            // 在业务最终写事务内锁步骤，拒绝已取消、改计划、清空或租约过期的外部结果。
            if (!owns(db.lockStep(step.conversationId(), step.id()), step.attemptNo())) throw conflict("原操作已失效。");
        }));

        if (!result.failed() && !result.waiting()) coordination.batch.advance(step, input, entry);
        return result;
    }

    private void finishTool(Step step, Outcome result) {

        result = coordination.evidence(step, result);
        String problem = result.problemId();
        if (problem != null) db.linkProblem(step.id(), problem);
        db.finish(
                step.id(),
                result.waiting()
                        ? AgentActionStatus.WAITING
                        : result.failed() ? AgentActionStatus.FAILED : AgentActionStatus.SUCCEEDED,
                result.result() == null ? null : clip(result.result(), 65536),
                clip(result.summary(), 1000),
                result.jobId(),
                store.now());
        // 等待期间立即释放消费者，保留未结清事件供恢复和到期回调使用。
        if (!result.waiting() || !EnvironmentTools.WAIT.equals(step.tool())) events.settle(step.id(), step.attemptNo());

        if (!result.waiting() && ProblemWork.hasReceipt(step, result))
            coordination.recorded(step, problem != null ? problem : step.problemId(), result.result());
        if (!result.waiting()) store.advance(step.conversationId(), step.runId());
        else store.schedule(step.conversationId());
    }

    private void fail(Claim c, String reason) {
        fail(c, reason, c.scope().run().workspace(store.json));
    }

    private void fail(Claim c, String reason, Workspace ws) {
        var step = c.step();
        db.finish(step.id(), AgentActionStatus.FAILED, null, clip(reason, 1000), null, store.now());
        events.settle(step.id(), step.attemptNo());
        if (step.kind() == Kind.MODEL) {
            store.message(
                    step.conversationId(),
                    step.runId(),
                    AgentRole.ASSISTANT,
                    coordination.report(c.scope().run(), ws) + reason,
                    null,
                    null);
            store.end(c.scope().run(), AgentRunStatus.FAILED);
        } else {

            coordination.failed(step);
            store.advance(step.conversationId(), step.runId());
        }
    }

    /** 与出题任务终态同事务提交。订阅方只消费已登记的作业引用，不周期查询执行进度。 */
    public void jobFinished(String job) {
        for (String id : db.awaiting(job)) {
            var b = lockStepBot(id);
            if (b == null || !b.enabled()) continue;
            String chat = b.conversationId();
            var step = db.lockStep(chat, id);
            if (step == null || step.status() != AgentActionStatus.WAITING) continue;
            var result = events.jobResult(step.tool(), step.problemId(), job);
            if (!result.waiting()) {
                finishTool(step, result);
                store.changed(b.ownerId(), chat);
            }
        }
    }

    private void fire(Step step) {
        String chat = step.conversationId();
        var bot = store.lock(null, chat);
        if (!bot.enabled()) {
            store.removeTrigger(chat, step.id());
            store.changed(bot.ownerId(), chat);
            return;
        }
        var reminder = db.trigger(chat, step.id());
        if (reminder != null && reminder.lastFiredAt() == null) wake(bot, reminder, "定时提醒");
        db.finish(step.id(), AgentActionStatus.SUCCEEDED, null, "提醒已处理", null, store.now());
        events.settle(step.id(), step.attemptNo());
    }

    public void signal(AgentTriggerKind kind, String description, Duration interval) {
        if (kind == AgentTriggerKind.ONCE || !interval.isPositive())
            throw new IllegalArgumentException("Invalid subscription");
        if (!events.enabled()) return;
        var before = store.now().minus(interval);
        for (var row : db.subscriptions(kind, before)) {
            tx.executeWithoutResult(t -> {
                var bot = db.lock(row.conversationId());
                if (bot == null) return;
                var b = db.bot(bot);
                if (!b.enabled()) return;
                var current = db.trigger(row.conversationId(), row.id());
                if (current != null
                        && (current.lastFiredAt() == null
                                || current.lastFiredAt().isBefore(before))) wake(b, current, description);
            });
        }
    }

    private void wake(BotRow b, Alarm row, String signal) {
        String chat = row.conversationId();
        db.fired(row.id(), store.now());
        if (b.policyVersion() != row.botVersion()
                || !connections.available(connections.resolve(b))
                || !events.administrator(b.ownerId())) {
            store.message(chat, null, AgentRole.SYSTEM, "模型或授权已变化，未执行主动任务。", null, null);
        } else if (db.active(chat).size() >= 24) {
            store.message(chat, null, AgentRole.SYSTEM, "任务数量已达上限，未执行主动任务。", null, null);
        } else {
            String run = store.newRun(chat, b.policyVersion(), row.instruction(), null);
            store.message(chat, run, AgentRole.SYSTEM, signal + " · " + row.instruction(), null, null);
            store.schedule(chat);
        }
        store.changed(b.ownerId(), chat);
    }
}
