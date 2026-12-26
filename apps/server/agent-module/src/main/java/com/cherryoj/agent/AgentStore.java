package com.cherryoj.agent;

import static com.cherryoj.agent.AgentDtos.*;
import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentRows.*;

import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentEventType;
import com.cherryoj.contract.States.AgentRole;
import com.cherryoj.contract.States.AgentRunStatus;
import com.cherryoj.contract.States.AgentTriggerKind;
import com.cherryoj.id.UuidV7;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.ObjectMapper;

/** 每个会话的状态转换都持有同一行锁。外部执行和通知浏览器不占用事务。 */
public final class AgentStore {
    final AgentMapper db;
    final AgentEvents events;
    final ObjectMapper json;
    private final Clock clock;
    private final UuidV7 ids;
    private final Map<String, Runnable> interrupts = new ConcurrentHashMap<>();

    public AgentStore(AgentMapper db, AgentEvents events, ObjectMapper json, Clock clock, UuidV7 ids) {
        this.db = db;
        this.events = events;
        this.json = json;
        this.clock = clock;
        this.ids = ids;
    }

    String id() {
        return ids.next().toString();
    }

    Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    static String uuid(String id) {
        if (id == null || !id.matches(States.UUID_PATTERN)) throw invalid("编号格式无效。");
        return id;
    }

    static String text(String value, int max) {
        if (value == null || value.isBlank() || value.codePointCount(0, value.length()) > max)
            throw invalid("请检查必填内容和长度。");
        return value;
    }

    public static String clip(String input, int size) {
        return input.codePointCount(0, input.length()) > size
                ? input.substring(0, input.offsetByCodePoints(0, size - 1)) + "…"
                : input;
    }

    BotRow lock(String owner, String chat) {
        var conversation = require(db.lock(uuid(chat)));
        var bot = require(db.bot(conversation.botId()));
        if (owner != null && !owner.equals(bot.ownerId())) throw missing();
        return bot;
    }

    void afterCommit(Runnable handle) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                handle.run();
            }
        });
    }

    void changed(String owner, String chat) {
        db.touch(chat, now());
        var event = new Event(AgentEventType.CHANGE, chat, db.revision(chat), null, null);
        afterCommit(() -> events.publish(owner, event));
    }

    void register(String step, Runnable interrupt) {
        interrupts.put(step, interrupt);
    }

    void unregister(String step, Runnable interrupt) {
        interrupts.remove(step, interrupt);
    }

    void interrupt(String step) {
        // 只中断观察到的旧执行。提交后新尝试可能已在同一进程注册。
        var stop = interrupts.get(step);
        if (stop != null) afterCommit(stop);
    }

    Message message(String chat, String run, AgentRole role, String value, String client, String artifact) {
        long sequence = db.lastSequence(chat) + 1;
        if (sequence == 1) db.title(chat, clip(value.strip().replaceAll("\\s+", " "), 64));
        var message = new Message(id(), sequence, role, clip(value, 65536), client, artifact, run, now());
        db.addMessage(chat, message);
        return message;
    }

    String newRun(String chat, long version, String objective, Work parent) {
        if (db.active(chat).size() >= 24) throw invalid("此对话已有 24 个未完成任务，请先完成或停止部分任务。");
        String run = id();
        if (parent != null && db.familySize(parent.rootId()) >= 16) throw invalid("本次任务的子任务数量已达上限。");
        db.addRun(
                run,
                chat,
                parent == null ? null : parent.id(),
                parent == null ? run : parent.rootId(),
                version,
                clip(objective, 1000),
                now());
        return run;
    }

    void schedule(String chat) {
        var active = db.active(chat);
        if (active.stream().anyMatch(r -> r.status() == AgentRunStatus.RUNNING)) return;
        for (var work : active) {
            if (work.status() != AgentRunStatus.READY) continue;
            String step = id();
            db.state(work.id(), AgentRunStatus.RUNNING, now());
            db.addStep(
                    step,
                    chat,
                    work.id(),
                    Kind.MODEL,
                    null,
                    null,
                    null,
                    null,
                    AgentActionStatus.READY,
                    "等待模型",
                    null,
                    now());
            events.enqueue(step, 1, now());
            return;
        }
    }

    void advance(String chat, String run) {
        if (db.run(chat, run).status() == AgentRunStatus.WAITING
                && db.outstanding(run).isEmpty()
                && db.active(chat).stream().noneMatch(w -> run.equals(w.parentId())))
            db.state(run, AgentRunStatus.READY, now());
        schedule(chat);
    }

    void end(Work run, AgentRunStatus status) {
        db.state(run.id(), status, now());
        if (run.parentId() != null) advance(run.conversationId(), run.parentId());
        else schedule(run.conversationId());
    }

    void cancel(Work target, String reason) {
        if (!target.active()) return;
        var chat = target.conversationId();
        var active = db.active(chat);
        Set<String> cancelled = new HashSet<>();
        cancelled.add(target.id());
        boolean added;
        do {
            added = false;
            for (var w : active) if (cancelled.contains(w.parentId())) added |= cancelled.add(w.id());
        } while (added);
        for (var work : active) {
            if (!cancelled.contains(work.id())) continue;
            cancelWork(work, reason);
        }
        message(chat, target.id(), AgentRole.SYSTEM, reason, null, null);
        if (target.parentId() != null) advance(chat, target.parentId());
        else schedule(chat);
    }

    // 批量停止时不能调度下一项，即使任务服务暂时关闭也要能撤回连接。
    void cancelAll(String owner, String chat, String reason) {
        lock(owner, chat);
        for (var work : db.active(chat)) {
            cancelWork(work, reason);
            if (work.parentId() == null) message(chat, work.id(), AgentRole.SYSTEM, reason, null, null);
        }
        for (var trigger : db.triggers(chat)) removeTrigger(chat, trigger.id());
        changed(owner, chat);
    }

    private void cancelWork(Work work, String reason) {
        db.state(work.id(), AgentRunStatus.CANCELLED, now());
        for (var step : db.outstanding(work.id())) {
            db.finish(step.id(), AgentActionStatus.CANCELLED, null, reason, null, now());
            events.settle(step.id(), step.attemptNo());
            interrupt(step.id());
        }
    }

    Memory remember(String bot, String value) {
        if (db.memories(bot).size() >= 64) throw invalid("每个 Bot 最多保存 64 条记忆。");
        String id = id();
        db.addMemory(id, bot, text(value, 1000), now());
        return db.memory(bot, id);
    }

    Trigger trigger(String chat, long version, TriggerRequest request) {
        text(request.instruction(), 1000);
        if (db.triggers(chat).size() >= 16) throw invalid("每个对话最多保留 16 项提醒和订阅。");
        if (request.kind() == null) throw invalid("请选择触发条件。");
        var due = request.dueAt();
        if (request.kind() == AgentTriggerKind.ONCE) {
            if (due == null || !due.isAfter(now()) || due.isAfter(now().plus(Duration.ofDays(365))))
                throw invalid("提醒时间应在未来一年内。");
        } else if (due != null) throw invalid("节点订阅不需要提醒时间。");
        String id = id();
        db.addTrigger(id, chat, version, request, now());
        if (request.kind() == AgentTriggerKind.ONCE) {
            db.addStep(
                    id, chat, null, Kind.ALARM, null, null, null, null, AgentActionStatus.READY, "等待提醒", null, now());
            events.enqueue(id, 1, due);
        }
        return db.trigger(chat, id).view();
    }

    void removeTrigger(String chat, String id) {
        if (db.deleteTrigger(chat, id) != 1) throw missing();
        var step = db.step(chat, id);
        if (step != null && step.open()) {
            db.finish(id, AgentActionStatus.CANCELLED, null, "已撤销提醒", null, now());
            events.settle(id, step.attemptNo());
        }
    }
}
