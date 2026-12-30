package com.cherryoj.server.agent;

import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Execution.EXTERNAL;
import static com.cherryoj.agent.Tools.Outcome.done;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentEvents;
import com.cherryoj.agent.Tools;
import com.cherryoj.judging.api.JudgeNodeDtos.NodeStatus;
import com.cherryoj.judging.application.JudgeNodeRegistry;
import com.cherryoj.judging.formal.EventJudge;
import com.cherryoj.messaging.TaskDelivery;
import com.cherryoj.problem.application.AuthoringService;
import com.cherryoj.submission.application.SubmissionService;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.ObjectMapper;

record OperationsTools(
        AgentEvents events,
        ObjectProvider<TaskDelivery> delivery,
        ObjectProvider<EventJudge> judge,
        ObjectProvider<JudgeNodeRegistry> nodes,
        SubmissionService submissions,
        AuthoringService authoring,
        ObjectMapper json,
        Clock clock)
        implements Provider {
    private static final String OPS = "运营";

    @Override
    public void register(Tools tools) {
        tools.add(
                "system_health",
                "查看系统状态",
                OPS,
                "查看任务订阅连接、构建能力及在线节点数。连接状态不代表所有任务均健康。",
                false,
                Tools.Policy.of(READ),
                EXTERNAL,
                i -> null,
                this::health);
        tools.add(
                "judge_nodes",
                "查看判题节点",
                OPS,
                "查看注册节点的在线状态、语言和最后心跳时间，不含内部地址。",
                false,
                Tools.Policy.of(READ),
                EXTERNAL,
                i -> null,
                this::nodesStatus);
        tools.add(
                "task_overview",
                "查看业务队列",
                OPS,
                "聚合当前未完成的判题和出题任务数量。只统计业务状态，不触发重试。",
                false,
                Tools.Policy.of(READ),
                EXTERNAL,
                i -> null,
                this::queues);
        tools.add(
                "submission_statistics",
                "查看提交统计",
                OPS,
                "最近 24 小时平台正式提交的状态及判题结果计数。",
                false,
                Tools.Policy.of(READ),
                EXTERNAL,
                i -> null,
                i -> statistics(null));
        tools.add(
                "problem_statistics",
                "查看单题统计",
                OPS,
                "最近 24 小时指定题目的正式提交状态和判题结果计数。",
                false,
                Tools.Policy.of(READ),
                EXTERNAL,
                i -> null,
                i -> statistics(i.text("problemId")),
                id("problemId"));
    }

    private Outcome health(Input i) {
        var registry = nodes.getIfAvailable();
        var session = delivery.getIfAvailable();
        var state = json.createObjectNode()
                .put("tasksEnabled", events.enabled())
                .put("subscribed", session != null && session.subscribed())
                .put("agentSandboxEnabled", events.sandboxEnabled())
                .put("nodeRegistrationEnabled", registry != null);
        if (registry != null)
            state.put(
                    "onlineNodes",
                    registry.status().items().stream()
                            .filter(NodeStatus::online)
                            .count());
        return done("已核对系统状态", json.writeValueAsString(state));
    }

    private Outcome nodesStatus(Input i) {
        var registry = nodes.getIfAvailable();
        if (registry == null) return done("未启用节点注册", "nodeRegistrationEnabled=false");
        var status = registry.status().items();
        return done(
                "已读取节点状态",
                json.writeValueAsString(Map.of(
                        "total",
                        status.size(),
                        "items",
                        status.stream().limit(64).toList())));
    }

    private Outcome queues(Input i) {
        var dispatcher = judge.getIfAvailable();
        var state = json.createObjectNode().put("judgeEnabled", dispatcher != null);
        if (dispatcher != null) state.set("judge", json.valueToTree(dispatcher.pendingCounts()));
        state.set("authoring", json.valueToTree(authoring.pendingCounts()));
        return done("已读取任务队列", json.writeValueAsString(state));
    }

    private Outcome statistics(String problem) {
        var since = clock.instant().minus(Duration.ofDays(1));
        var counts = submissions.recentOutcomes(since, problem);
        return done(
                "已统计最近 24 小时的提交",
                json.writeValueAsString(Map.of(
                        "since",
                        since,
                        "outcomes",
                        counts,
                        "total",
                        counts.values().stream().mapToLong(Long::longValue).sum())));
    }
}
