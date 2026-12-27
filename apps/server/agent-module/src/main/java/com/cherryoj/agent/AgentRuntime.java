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
    private final Tools tools;
    private final AgentEvents events;

    public AgentRuntime(
            AgentStore store,
            Tools tools,
            AgentModel model,
            AgentConnections connections,
            PlatformTransactionManager transactions) {
        this.store = store;
        this.db = store.db;
        this.events = store.events;
        this.tools = tools;
        this.model = model;
        this.connections = connections;
        this.context = new AgentContext(store, tools);
        this.tx = new TransactionTemplate(transactions);
        tx.setIsolationLevel(TransactionTemplate.ISOLATION_READ_COMMITTED);
    }

    private record Claim(Scope scope, Step step, long sequence, ConnectionRow connection) {}

    private <T> T locked(String id, int attempt, Function<Claim, T> body) {
        return tx.execute(t -> {
            String chat = db.location(id);
            if (chat == null) {
                events.settle(id, attempt);
                return null;
            }
            var bot = store.lock(null, chat);
            var step = db.step(chat, id);
            if (step.attemptNo() != attempt || !step.open()) {
                events.settle(id, attempt);
                return null;
            }
            if (step.kind() == Kind.ALARM) return body.apply(new Claim(null, step, 0, null));
            var work = db.run(chat, step.runId());
            // 与会话锁内的领取绑定。旧执行即使迟到也不能把已构造的上下文发到新地址。
            var connection = connections.resolve(bot);
            if (!work.active()
                    || bot.policyVersion() != work.botVersion()
                    || !events.administrator(bot.ownerId())
                    || connection == null
                    || !connection.configured()) {
                store.cancel(work, "授权或模型配置已变化，任务已停止。");
                events.settle(id, attempt);
                store.changed(bot.ownerId(), chat);
                return null;
            }
            return body.apply(new Claim(
                    new Scope(bot.ownerId(), bot.view(store.json), work), step, db.lastSequence(chat), connection));
        });
    }

    /** 定时器只处理指定租约。重复投递不生成新的一轮决策。 */
    public Instant recover(String id, int attempt) {
        return locked(id, attempt, c -> {
            var step = c.step();
            if (step.status() != AgentActionStatus.RUNNING) return null;
            if (step.leaseUntil().isAfter(store.now())) return step.leaseUntil();
            store.interrupt(id);
            if (attempt < MAX_MODEL_ATTEMPTS && step.kind() == Kind.MODEL) retry(c, store.now());
            else fail(c, "执行租约已到期，请核对原操作结果。");
            store.changed(c.scope().owner(), step.conversationId());
            return null;
        });
    }

    public void execute(String id, int attempt, Runnable claimed) {
        var claim = locked(id, attempt, c -> {
            var step = c.step();
            if (step.status() != AgentActionStatus.READY) return null;
            if (step.kind() == Kind.ALARM) {
                fire(step);
                return null;
            }
            var work = c.scope().run();
            if (step.kind() == Kind.MODEL) {
                // 退避期间的补充消息已有新的任务承接，首轮还没有产生工具效果。
                if (attempt > 1
                        && work.parentId() == null
                        && work.steps() == attempt - 1
                        && db.hasQueuedInput(step.conversationId())) {
                    db.finish(id, AgentActionStatus.CANCELLED, null, "已合并到后续消息", null, store.now());
                    events.settle(id, attempt);
                    store.end(work, AgentRunStatus.CANCELLED);
                    store.changed(c.scope().owner(), step.conversationId());
                    return null;
                }
                var root = db.run(step.conversationId(), work.rootId());
                if (root.steps() >= c.scope().bot().maxSteps()
                        || remaining(root, c.scope().bot()) <= 0) {
                    fail(c, "本次任务已达到调用次数或用量上限。");
                    store.changed(c.scope().owner(), step.conversationId());
                    return null;
                }
                debit(work, 1, 0, 0);
            }
            if (db.claim(
                            id,
                            attempt,
                            store.now().plus(Duration.ofMinutes(step.kind() == Kind.MODEL ? 4 : 12)),
                            store.now())
                    != 1) throw new IllegalStateException("Lost agent step");
            store.changed(c.scope().owner(), step.conversationId());
            return c;
        });
        if (claim == null) return;
        claimed.run();
        try {
            if (claim.step().kind() == Kind.MODEL) {
                var prompt = context.build(claim.scope(), claim.sequence(), attempt);
                var response = external(claim, () -> model.respond(connections.open(claim.connection()), prompt));
                if (response != null) {
                    var plans = response.calls().stream()
                            .map(call -> review(claim.scope(), call))
                            .toList();
                    commit(claim, c -> answer(c, response, claim.sequence(), plans));
                }
            } else {
                executeTool(claim);
            }
        } catch (ModelFailure failure) {
            commit(claim, c -> {
                var work = c.scope().run();
                if (failure.inputTokens() != 0 || failure.outputTokens() != 0)
                    debit(work, 0, failure.inputTokens(), failure.outputTokens());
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
                if (canRetry) retry(c, store.now().plusSeconds(attempt == 1 ? 1 : 3));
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

    /** 交接同一模型步骤的尝试，旧投递在同一事务结清，不重投已执行的工具。 */
    private void retry(Claim c, Instant due) {
        var step = c.step();
        events.settle(step.id(), step.attemptNo());
        db.retry(step.id(), store.now());
        events.enqueue(step.id(), step.attemptNo() + 1, due);
    }

    private static int remaining(Work root, Bot b) {
        return b.tokenBudget() - root.inputTokens() - root.outputTokens();
    }

    private void debit(Work work, int steps, int input, int output) {
        db.usage(work.id(), steps, input, output, store.now());
        if (!work.id().equals(work.rootId())) db.usage(work.rootId(), steps, input, output, store.now());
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
        return step.status() == AgentActionStatus.RUNNING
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
        if (error instanceof OperationFailure business) return "业务校验未通过（" + business.code() + "）。";
        return "执行失败，请核对操作记录。";
    }

    private void answer(Claim c, AgentModel.Reply reply, long seen, List<Plan> plans) {
        var step = c.step();
        var run = c.scope().run();
        String chat = step.conversationId();
        debit(run, 0, reply.inputTokens(), reply.outputTokens());
        if (remaining(db.run(chat, run.rootId()), c.scope().bot()) < 0) {
            fail(c, "模型用量超出本次预算，已停止后续调用。");
            return;
        }
        db.finish(step.id(), AgentActionStatus.SUCCEEDED, null, "模型已响应", null, store.now());
        events.settle(step.id(), step.attemptNo());
        // 首次决策尚未产生工具效果时收到新的输入，由下一次决策一并处理，避免发出过时的操作申请。
        if (run.parentId() == null
                && run.steps() == step.attemptNo()
                && c.sequence() > seen
                && db.hasNewInput(chat, seen)) {
            store.end(run, AgentRunStatus.CANCELLED);
            return;
        }
        if (reply.calls().isEmpty()) {
            store.message(chat, run.id(), AgentRole.ASSISTANT, reply.text(), null, null);
            store.end(run, AgentRunStatus.COMPLETED);
            return;
        }
        db.state(run.id(), AgentRunStatus.WAITING, store.now());
        for (var plan : plans) savePlan(c.scope(), plan);
        store.advance(chat, run.id());
    }

    private record Plan(AgentModel.Call call, String baseline, String problem, String failure) {}

    /** 构建预检可能需要题目快照，不占用会话锁，也不能因工具参数错误回滚整轮回复。 */
    private Plan review(Scope scope, AgentModel.Call call) {
        try {
            var entry = tools.authorize(scope.bot(), call.name());
            var input = tools.parse(entry, scope, call.arguments());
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
                entry.tool().label(),
                plan.problem(),
                store.now());
        if (!approval) events.enqueue(id, 1, store.now());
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
        if (tools.requiresApproval(c.scope().bot(), entry) && !Boolean.TRUE.equals(step.approved()))
            throw conflict("尚未批准此操作。");
        var input = tools.parse(entry, c.scope(), step.arguments());
        if (!Objects.equals(step.baseline(), entry.baseline().apply(input))) throw conflict("目标状态已变更，原确认失效。");
        return entry.handler().apply(input.bound(step.baseline(), step.id()));
    }

    private void finishTool(Step step, Outcome result) {
        String problem = result.problemId();
        if (problem != null) db.linkProblem(step.id(), problem);
        db.finish(
                step.id(),
                result.waiting()
                        ? AgentActionStatus.WAITING
                        : result.failed() ? AgentActionStatus.FAILED : AgentActionStatus.SUCCEEDED,
                clip(result.result(), 65536),
                clip(result.summary(), 1000),
                result.jobId(),
                store.now());
        events.settle(step.id(), step.attemptNo());
        if (!result.waiting()) store.advance(step.conversationId(), step.runId());
    }

    private void fail(Claim c, String reason) {
        var step = c.step();
        db.finish(step.id(), AgentActionStatus.FAILED, null, clip(reason, 1000), null, store.now());
        events.settle(step.id(), step.attemptNo());
        if (step.kind() == Kind.MODEL) {
            store.message(step.conversationId(), step.runId(), AgentRole.SYSTEM, reason, null, null);
            store.end(c.scope().run(), AgentRunStatus.FAILED);
        } else store.advance(step.conversationId(), step.runId());
    }

    /** 与出题任务终态同事务提交。订阅方只消费已登记的作业引用，不周期查询执行进度。 */
    public void jobFinished(String job) {
        for (String id : db.awaiting(job)) {
            String chat = db.location(id);
            BotRow b = store.lock(null, chat);
            var step = db.step(chat, id);
            if (step.status() != AgentActionStatus.WAITING) continue;
            var result = events.jobResult(step.problemId(), job);
            if (!result.waiting()) {
                finishTool(step, result);
                store.changed(b.ownerId(), chat);
            }
        }
    }

    private void fire(Step step) {
        String chat = step.conversationId();
        var reminder = db.trigger(chat, step.id());
        if (reminder != null && reminder.lastFiredAt() == null) wake(reminder, "定时提醒");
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
                store.lock(null, row.conversationId());
                var current = db.trigger(row.conversationId(), row.id());
                if (current != null
                        && (current.lastFiredAt() == null
                                || current.lastFiredAt().isBefore(before))) wake(current, description);
            });
        }
    }

    private void wake(Alarm row, String signal) {
        String chat = row.conversationId();
        var b = store.lock(null, chat);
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
