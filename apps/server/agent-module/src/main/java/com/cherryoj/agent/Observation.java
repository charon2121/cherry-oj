package com.cherryoj.agent;

import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.contract.States.AgentActionStatus;
import java.util.*;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.node.ObjectNode;

/** 历史回执只证明观测当时的状态。数据库的操作审计不等于允许再次发给模型的内容。 */
final class Observation {
    private Observation() {}

    // 落库时超出上限的文本以省略号结尾，不能再宣称已经完整读取。
    static boolean truncated(String text) {
        return text.endsWith("…") && text.codePointCount(0, text.length()) == 65536;
    }

    static String visibleResult(AgentStore store, Scope scope, Step step) {
        if (step.result() == null || !"memory_search".equals(step.tool())) return step.result();
        if (!scope.bot().memoryEnabled()) return null;
        try {
            var live = new HashMap<String, AgentDtos.Memory>();
            for (var memory : store.db.memories(scope.bot().id())) live.put(memory.id(), memory);
            var visible = store.json.createArrayNode();
            for (var item : store.json.readTree(step.result())) {
                var entry = live.get(item.path("id").stringValue(null));
                if (entry != null && entry.version() == item.path("version").asLong(-1))
                    visible.add(store.json.valueToTree(entry));
            }
            return store.json.writeValueAsString(visible);
        } catch (JacksonException invalid) {
            // 未能校验版本的旧结果不再提供。
            return null;
        }
    }

    static ObjectNode project(AgentStore store, Tools tools, Scope scope, Step step) {
        var item = store.json
                .createObjectNode()
                .put("actionId", step.id())
                .put("tool", step.tool())
                .put("status", step.status().name())
                .put("observedAt", step.updatedAt().toString())
                .put("source", step.tool())
                .put("attemptNo", step.attemptNo());
        if (!tools.allowed(scope.bot(), step.tool())) return item.put("availability", "RESTRICTED");
        var text = visibleResult(store, scope, step);
        boolean previous = scope.run().revisedAt() != null
                && step.createdAt().isBefore(scope.run().revisedAt());
        item.put("freshness", previous ? "PREVIOUS_REVISION" : "HISTORICAL")
                .put("summary", step.summary())
                .put("problemId", step.problemId())
                .put("jobId", step.jobId())
                .put(
                        "availability",
                        step.open()
                                ? "PENDING"
                                : step.status() == AgentActionStatus.SUCCEEDED ? "CONFIRMED" : "UNCONFIRMED");
        if (text == null) return item;
        boolean page = EnvironmentTools.exploration(step.tool());
        int length = text.codePointCount(0, text.length());
        boolean truncated = truncated(text);
        boolean clipped = length > 4096 && !page && !"language_list".equals(step.tool());
        item.put("completeness", clipped ? "PARTIAL" : "COMPLETE").put("totalCodePoints", length);
        if (clipped) {
            item.put("nextOffset", 4096).put("result", text.substring(0, text.offsetByCodePoints(0, 4096)));
        } else item.put("result", text);
        if (truncated) return item.put("completeness", "PARTIAL").put("truncated", true);
        if (page && step.status() == AgentActionStatus.SUCCEEDED && !step.tool().equals(EnvironmentTools.WAIT)) {
            var resource = store.json.readTree(text);
            for (String key : List.of("source", "version", "type", "offset", "nextOffset", "completeness"))
                if (resource.has(key)) item.set(key, resource.get(key));
            if ("STALE".equals(resource.path("freshness").stringValue(null))) item.put("freshness", "STALE");
        }
        return item;
    }
}
