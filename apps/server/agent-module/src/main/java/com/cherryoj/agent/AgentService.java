package com.cherryoj.agent;

import static com.cherryoj.agent.AgentDtos.*;
import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentRows.*;
import static com.cherryoj.agent.AgentStore.*;

import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentRole;
import com.cherryoj.contract.States.AgentRunStatus;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;

public class AgentService {
    private final AgentMapper db;
    private final AgentStore store;
    private final AgentConnections connections;
    private final Tools tools;
    private final AgentAvatars avatars;
    private final AgentEdits edits;

    public AgentService(
            AgentStore store, AgentConnections connections, Tools tools, AgentAvatars avatars, AgentEdits edits) {
        this.store = store;
        this.db = store.db;
        this.connections = connections;
        this.tools = tools;
        this.avatars = avatars;
        this.edits = edits;
    }

    private void requireConnection(ConnectionRow row) {
        if (!store.events.enabled() || !connections.available(row)) throw unavailable();
    }

    public List<Bot> bots(String owner) {
        return db.bots(owner).stream().map(r -> r.view(store.json)).toList();
    }

    private String validate(BotRequest b) {
        text(b.name(), 40);
        if (b.avatarFileId() != null) uuid(b.avatarFileId());
        if (b.instructions() == null
                || b.instructions().codePointCount(0, b.instructions().length()) > 4000
                || b.avatar() == null) throw invalid("请检查 Bot 的头像与工作指令。");
        if (b.tools() == null
                || b.tools().size() > 64
                || new HashSet<>(b.tools()).size() != b.tools().size()
                || b.tools().stream().anyMatch(t -> !tools.known(t))) throw invalid("工具列表包含重复或未知工具。");
        if (b.maxSteps() < 1 || b.maxSteps() > 32 || b.tokenBudget() < 1024 || b.tokenBudget() > 500000)
            throw invalid("请检查模型调用次数和用量预算。");
        return store.json.writeValueAsString(b.tools());
    }

    @Transactional
    public Bot createBot(String owner, BotRequest b) {
        connections.share(owner);
        connections.validateSelection(owner, b.connectionId());
        String id = store.id();
        String chat = store.id();
        db.addBot(id, owner, b, validate(b), store.now());
        db.addConversation(chat, id, store.now());
        if (b.avatarFileId() != null) avatars.replace(owner, id, null, b.avatarFileId());
        store.changed(owner, chat);
        return db.bot(id).view(store.json);
    }

    @Transactional
    public Bot updateBot(String owner, String bot, BotUpdate change) {
        connections.share(owner);
        var row = require(db.lockBot(owner, uuid(bot)));
        connections.validateSelection(owner, change.connectionId());
        var current = row.view(store.json);
        if (current.version() != change.version()) throw conflict("Bot 已修改，请重新核对。");
        var names = validate(change.request());
        boolean selectionChanged = !Objects.equals(current.connectionId(), change.connectionId());
        boolean policyChanged = current.autonomy() != change.autonomy()
                || current.scope() != change.scope()
                || (selectionChanged
                        && connections.endpointChanged(owner, current.connectionId(), change.connectionId()))
                || !current.instructions().equals(change.instructions())
                || current.memoryEnabled() != change.memoryEnabled()
                || current.maxSteps() != change.maxSteps()
                || current.tokenBudget() != change.tokenBudget()
                || !Set.copyOf(current.tools()).equals(Set.copyOf(change.tools()));
        boolean newFile = !Objects.equals(current.avatarFileId(), change.avatarFileId());
        if (!policyChanged
                && !selectionChanged
                && !newFile
                && current.name().equals(change.name())
                && current.avatar() == change.avatar()) return current;
        if (newFile) avatars.replace(owner, bot, current.avatarFileId(), change.avatarFileId());
        long policyVersion = row.policyVersion() + (policyChanged ? 1 : 0);
        if (db.editBot(bot, owner, change, names, policyVersion, store.now()) != 1) throw conflict("Bot 已修改，请重新核对。");
        // 资料编辑不影响授权。新指令、预算或权限不能追授给旧的计划和订阅。
        if (policyChanged) store.cancelAll(owner, current.conversationId(), "Bot 设置已更改，原任务已停止。");
        else store.changed(owner, current.conversationId());
        return db.bot(bot).view(store.json);
    }

    private BotRow owned(String owner, String bot) {
        BotRow row = require(db.bot(uuid(bot)));
        if (!row.ownerId().equals(owner)) throw missing();
        return row;
    }

    public List<Memory> memories(String owner, String bot) {
        owned(owner, bot);
        return db.memories(bot);
    }

    @Transactional
    public Memory remember(String owner, String bot, MemoryRequest req) {
        if (!require(db.lockBot(owner, uuid(bot))).memoryEnabled()) throw conflict("此 Bot 未开启长期记忆。");
        return store.remember(bot, req.text());
    }

    @Transactional
    public Memory editMemory(String owner, String bot, String id, MemoryUpdate req) {
        require(db.lockBot(owner, uuid(bot)));
        text(req.text(), 1000);
        if (db.editMemory(bot, uuid(id), req, store.now()) != 1) throw conflict("记忆已更新或已删除。");
        return db.memory(bot, id);
    }

    @Transactional
    public void deleteMemory(String owner, String bot, String id, long version) {
        require(db.lockBot(owner, uuid(bot)));
        if (db.deleteMemory(bot, uuid(id), version) != 1) throw conflict("记忆已更新或已删除。");
    }

    public List<Conversation> conversations(String owner) {
        return db.conversations(owner);
    }

    private Conversation conversation(String owner, String chat) {
        return require(db.chat(owner, uuid(chat)));
    }

    @Transactional
    public void markRead(String owner, String chat, long sequence) {
        store.lock(owner, chat);
        if (sequence < 0 || sequence > db.lastSequence(chat)) throw invalid("消息序号无效。");
        if (db.markRead(chat, sequence) == 1) store.changed(owner, chat);
    }

    @Transactional(readOnly = true)
    public Detail detail(String owner, String chat, Long before) {
        var c = conversation(owner, chat);
        if (before != null && before < 1) throw invalid("消息序号无效。");
        var latest = db.recent(chat, before == null ? Long.MAX_VALUE : before, 101);
        return new Detail(
                c,
                latest.subList(0, Math.min(100, latest.size())).reversed(),
                latest.size() > 100,
                db.runs(chat).stream().map(Work::view).toList(),
                db.actions(chat),
                db.artifacts(chat),
                db.triggers(chat).stream().map(Alarm::view).toList());
    }

    @Transactional
    public Message send(String owner, String chat, MessageRequest request) {
        connections.share(owner);
        var b = store.lock(owner, chat);
        String value = text(request.text(), 16000);
        String client = uuid(request.clientMessageId());
        var old = db.resend(chat, client);
        if (old != null) {
            if (old.text().equals(value) && Objects.equals(old.artifactId(), request.artifactId())) return old;
            throw conflict("此编号已用于另一条消息。");
        }
        requireConnection(connections.resolve(b));
        if (request.artifactId() != null) require(db.artifact(chat, uuid(request.artifactId())));
        // 尚未取出上下文的消息共享一次模型请求，已经开始的调用不丢弃新消息。
        var waiting = db.active(chat).stream()
                .filter(w -> w.parentId() == null
                        && w.steps() == 0
                        && w.botVersion() == b.policyVersion()
                        && (w.status() == AgentRunStatus.READY || w.status() == AgentRunStatus.RUNNING))
                .findFirst();
        var run = waiting.map(Work::id).orElseGet(() -> store.newRun(chat, b.policyVersion(), value, null));
        var message = store.message(chat, run, AgentRole.USER, value, client, request.artifactId());
        store.schedule(chat);
        store.changed(owner, chat);
        return message;
    }

    @Transactional
    public void stop(String owner, String chat, String id) {
        store.lock(owner, chat);
        var work = require(db.run(chat, uuid(id)));
        if (!work.active()) return;
        store.cancel(work, "已停止任务。已经提交的业务操作不会自动撤销。");
        store.changed(owner, chat);
    }

    public ArtifactDetail artifact(String owner, String chat, String id) {
        conversation(owner, chat);
        return require(db.artifact(chat, uuid(id))).view();
    }

    public ActionDetail action(String owner, String chat, String id) {
        var contact = conversation(owner, chat);
        var step = require(db.step(chat, uuid(id)));
        if (step.kind() != Kind.TOOL) throw missing();
        var edit = isPublicEdit(step) ? edits.describe(owner, contact.botId(), id) : null;
        return new ActionDetail(step.action(), step.arguments(), step.result(), step.baseline(), edit);
    }

    private boolean isPublicEdit(Step step) {
        return step.kind() == Kind.TOOL
                && step.status() == AgentActionStatus.SUCCEEDED
                && "problem_update_public".equals(step.tool());
    }

    @Transactional
    public void revert(String owner, String chat, String id, long version) {
        if (version < 0) throw invalid("题目版本无效。");
        var bot = store.lock(owner, chat).view(store.json);
        var step = require(db.step(chat, uuid(id)));
        if (!isPublicEdit(step)) throw missing();
        // 手动撤销须保留原编辑权限。模型自行提出撤销还需单独的 problem_revert 授权。
        if (!tools.allowed(bot, "problem_update_public")) throw conflict("该 Bot 的公开题编辑权限已变更。");
        var edit = require(edits.describe(owner, bot.id(), id));
        if (edit.version() != version) throw conflict("请重新核对原操作版本。");
        if (edit.reverted()) return;
        edits.revert(owner, bot.id(), id, version);
        store.changed(owner, chat);
    }

    @Transactional
    public void decide(String owner, String chat, String id, Decision decision) {
        if (decision.approve()) connections.share(owner);
        var bot = store.lock(owner, chat);
        var step = require(db.step(chat, uuid(id)));
        if (step.kind() != Kind.TOOL || step.digest() == null) throw missing();
        if (decision.digest() == null || !decision.digest().matches(States.TEST_DATA_DIGEST)) throw invalid("请核对操作摘要。");
        if (!step.digest().equals(decision.digest())) throw conflict("操作内容已变化，请重新核对。");
        if (step.approved() != null && step.approved() == decision.approve()) return;
        Work work = require(db.run(chat, step.runId()));
        if (step.status() != AgentActionStatus.PENDING || !work.active() || bot.policyVersion() != work.botVersion())
            throw conflict("该操作已处理或已失效。");
        if (decision.approve()) {
            requireConnection(connections.resolve(bot));
            var current = bot.view(store.json);
            var tool = tools.authorize(current, step.tool());
            var input = tools.parse(tool, new Tools.Scope(owner, current, work), step.arguments());
            if (!tools.requiresApproval(current, tool)
                    || !Objects.equals(step.baseline(), tool.baseline().apply(input)))
                throw conflict("目标已经变化，请拒绝旧操作并让助手重新准备。");
        }
        if (db.decide(
                        id,
                        decision.approve(),
                        decision.approve() ? AgentActionStatus.READY : AgentActionStatus.REJECTED,
                        store.now())
                != 1) throw conflict("该操作已处理。");
        if (decision.approve()) store.events.enqueue(id, 1, store.now());
        else {
            db.finish(id, AgentActionStatus.REJECTED, "管理员拒绝了此次操作，未经新授权不要重试。", "已拒绝", null, store.now());
            store.advance(chat, step.runId());
        }
        store.changed(owner, chat);
    }

    @Transactional
    public Trigger addTrigger(String owner, String chat, TriggerRequest request) {
        connections.share(owner);
        var b = store.lock(owner, chat);
        requireConnection(connections.resolve(b));
        var trigger = store.trigger(chat, b.policyVersion(), request);
        store.changed(owner, chat);
        return trigger;
    }

    @Transactional
    public void deleteTrigger(String owner, String chat, String id) {
        store.lock(owner, chat);
        store.removeTrigger(chat, uuid(id));
        store.changed(owner, chat);
    }
}
