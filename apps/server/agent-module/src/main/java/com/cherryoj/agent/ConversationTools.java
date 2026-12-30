package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.AgentStore.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Execution.ATOMIC;
import static com.cherryoj.agent.Tools.Outcome.done;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.contract.States.AgentTriggerKind;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.*;

public final class ConversationTools implements Provider {
    private final AgentStore store;

    public ConversationTools(AgentStore store) {
        this.store = store;
    }

    @Override
    public void register(Tools tools) {
        tools.add(
                "task_create",
                "创建子任务",
                "任务",
                "将一个可独立完成的目标交给同一 Bot。父任务等子任务结束后汇总，共用步数和预算。",
                false,
                Tools.Policy.of(),
                ATOMIC,
                i -> null,
                this::create,
                field("objective", "子任务的具体目标", 1000));
        tools.add(
                "task_list",
                "列出任务",
                "任务",
                "查看本对话中的任务状态和编号。",
                false,
                Tools.Policy.of(READ),
                ATOMIC,
                i -> null,
                i -> done(
                        "已读取任务",
                        store.json.writeValueAsString(
                                store.db.recentRuns(i.scope().conversationId()).stream()
                                        .map(work -> work.view(store.json))
                                        .toList())));
        tools.add(
                "task_inspect",
                "查看任务",
                "任务",
                "按编号读取本对话任务和最近的工具结果。",
                false,
                Tools.Policy.of(READ),
                ATOMIC,
                i -> null,
                i -> inspect(tools, i),
                id("runId"));
        tools.add(
                "task_cancel",
                "停止其他任务",
                "任务",
                "停止本对话内另一项工作及其子任务，不撤销已生效操作。",
                true,
                Tools.Policy.of(),
                ATOMIC,
                i -> store.json.writeValueAsString(cancelTarget(i).view(store.json)),
                this::cancel,
                id("runId"));
        tools.add(
                "artifact_create",
                "保存对话产物",
                "产物",
                "生成不可变草稿、程序、计划或报告，返回产物 ID。此操作不修改题库。",
                false,
                Tools.Policy.of(),
                ATOMIC,
                i -> null,
                this::artifact,
                field("title", "标题", 160),
                field("content", "纯文本、Markdown 或 JSON", 48000));
        tools.add(
                "artifact_read",
                "读取对话产物",
                "产物",
                "按编号分段读取本对话内生成的产物。返回下一段偏移量，直至读完。",
                false,
                Tools.Policy.of(READ),
                ATOMIC,
                i -> null,
                this::read,
                id("artifactId"),
                field("offset", "从第几个 Unicode 码点开始，首段填字符串 0", 5));
        tools.add(
                "memory_save",
                "保存长期记忆",
                "记忆",
                "保存管理员明确要求记住的偏好。不得记录凭据、源码或测试数据。",
                true,
                Tools.Policy.of(DELEGATE).when(Bot::memoryEnabled),
                ATOMIC,
                i -> null,
                i -> done(
                        "已保存记忆",
                        store.remember(i.scope().bot().id(), i.text("text")).id()),
                field("text", "偏好内容", 1000));
        tools.add(
                "memory_search",
                "检索记忆",
                "记忆",
                "在本 Bot 已获准记住的偏好中检索。",
                false,
                Tools.Policy.of(READ).when(Bot::memoryEnabled),
                ATOMIC,
                i -> null,
                i -> done(
                        "已检索记忆",
                        store.json.writeValueAsString(
                                store.db.memories(i.scope().bot().id()).stream()
                                        .filter(m -> m.text().contains(i.text("query")))
                                        .limit(8)
                                        .toList())),
                field("query", "搜索关键词，可留空", 100));
        tools.add(
                "reminder_create",
                "创建提醒",
                "主动任务",
                "在指定 UTC 时间唤醒此对话一次。",
                true,
                Tools.Policy.of(DELEGATE),
                ATOMIC,
                i -> null,
                this::reminder,
                field("dueAt", "ISO 8601 时间，使用 UTC 的 Z 后缀", 40),
                field("instruction", "届时处理的任务", 1000));
        tools.add(
                "event_subscribe",
                "订阅节点注册",
                "主动任务",
                "有判题节点注册时唤醒本对话，每小时最多一次。",
                true,
                Tools.Policy.of(DELEGATE),
                ATOMIC,
                i -> null,
                i -> add(i, AgentTriggerKind.NODE_REGISTERED, null),
                field("instruction", "事件触发后要处理的任务", 1000));
    }

    private Outcome create(Input i) {
        var parent = i.scope().run();
        String id = store.newRun(parent.conversationId(), parent.botVersion(), text(i.text("objective"), 1000), parent);
        store.schedule(parent.conversationId());
        return done("已创建子任务", id);
    }

    private Outcome inspect(Tools tools, Input i) {
        var work = require(store.db.run(i.scope().conversationId(), i.text("runId")));
        var calls = store.db.history(work.id()).stream()
                .filter(step -> tools.allowed(i.scope().bot(), step.tool()))
                .map(step -> Map.of("tool", step.tool(), "status", step.status(), "summary", step.summary()))
                .toList();
        return done("已读取任务", store.json.writeValueAsString(Map.of("run", work.view(store.json), "tools", calls)));
    }

    private AgentRows.Work cancelTarget(Input i) {
        var run = require(store.db.run(i.scope().conversationId(), i.text("runId")));
        if (run.rootId().equals(i.scope().run().rootId())) throw invalid("不能通过工具停止当前任务或其所属任务。");
        if (!run.active()) throw invalid("此任务已结束。");
        return run;
    }

    private Outcome cancel(Input i) {
        var run = cancelTarget(i);
        store.cancel(run, "助手停止了任务。已生效操作保持不变。");
        return done("已停止任务", run.id());
    }

    private Outcome artifact(Input i) {
        String id = store.id();
        store.db.addArtifact(
                id, i.scope().run().id(), text(i.text("title"), 160), text(i.text("content"), 48000), store.now());
        return done("已生成「" + i.text("title") + "」", id);
    }

    private Outcome read(Input i) {
        var artifact = require(store.db.artifact(i.scope().conversationId(), i.text("artifactId")));
        if (!i.text("offset").matches("0|[1-9][0-9]{0,4}")) throw invalid("请提供有效的产物偏移量。");
        var content = artifact.content();
        int offset = Integer.parseInt(i.text("offset")), size = content.codePointCount(0, content.length());
        if (offset >= size) throw invalid("偏移量超过产物内容。");
        int next = Math.min(offset + 3000, size);
        String part = content.substring(content.offsetByCodePoints(0, offset), content.offsetByCodePoints(0, next));
        return done(next == size ? "已读至产物末尾" : "已读取产物，下一段 offset=" + next, part);
    }

    private Outcome reminder(Input i) {
        try {
            return add(i, AgentTriggerKind.ONCE, Instant.parse(i.text("dueAt")));
        } catch (DateTimeParseException invalidDate) {
            throw invalid("提醒时间格式无效。");
        }
    }

    private Outcome add(Input i, AgentTriggerKind kind, Instant time) {
        var t = store.trigger(
                i.scope().conversationId(),
                i.scope().run().botVersion(),
                new TriggerRequest(kind, i.text("instruction"), time));
        return done("已设置主动任务", t.id());
    }
}
