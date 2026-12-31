package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.agent.AgentRuntime;
import com.cherryoj.server.nodes.NodeRegistered;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import tools.jackson.databind.JsonNode;

class AgentLifecycleHttpTests extends AgentBrowserHttpTest {
    private static final JsonNode SUBSCRIPTION = JSON.readTree("""
            {"kind":"NODE_REGISTERED","instruction":"检查新节点","dueAt":null}
            """);

    private JsonNode enable(String bot, long version, boolean enabled) throws Exception {
        return admin.request("PUT", bot + "/enabled", Map.of("version", version, "enabled", enabled), 200)
                .required("data");
    }

    private String check(String path, long version) throws Exception {
        return "?version=" + version + "&revision="
                + data(path).at("/conversation/revision").asLong();
    }

    private String reminder(String path) throws Exception {
        var once = Map.of(
                "kind",
                "ONCE",
                "instruction",
                "检查题库",
                "dueAt",
                Instant.now().plusSeconds(3600).toString());
        return admin.post(path + "/triggers", once, 200).at("/data/id").asString();
    }

    @Test
    void onlyOwnerCanManageAndStaleConfirmationCannotDiscardNewMessages() throws Exception {
        String id = bot();
        String bot = BOTS + "/" + id;
        String path = chat(id);
        var disabled = Map.of("version", 0, "enabled", false);
        var copy = Map.of("version", 0, "name", "助手副本");
        var before = check(path, 0);
        for (var role : List.of("ADMIN", "USER")) {
            var other = anotherAccount("lifecycle-" + role.toLowerCase(java.util.Locale.ROOT), role);
            int status = role.equals("ADMIN") ? 404 : 403;
            other.request("PUT", bot + "/enabled", disabled, status);
            other.post(bot + "/copy", copy, status);
            other.request("DELETE", bot + "/history" + before, null, status);
            other.request("DELETE", bot + before, null, status);
        }
        admin.expected = UUID.randomUUID().toString();
        admin.request("DELETE", bot + before, null, 409);
        admin.expected = admin.id;
        var csrf = admin.token;
        admin.token = null;
        admin.request("DELETE", bot + "/history" + before, null, 403);
        admin.token = csrf;
        admin.request("PUT", bot + "/enabled", Map.of("version", 0), 400);
        admin.post(bot + "/copy", Map.of("version", 0, "name", " "), 422);
        admin.post(bot + "/copy", Map.of("version", 0, "name", "兔".repeat(41)), 422);
        admin.post(bot + "/copy", Map.of("version", 0, "name", "副本", "tools", List.of()), 400);
        admin.request("DELETE", bot + "/history?version=0", null, 400);
        admin.request("DELETE", bot + "?revision=0", null, 400);

        model.answer("不要清除新消息");
        send(path, "新消息");
        var state = done(path);
        admin.request("DELETE", bot + before, null, 409);
        admin.request("DELETE", bot + "/history" + before, null, 409);
        assertThat(data(path)).isEqualTo(state);
        enable(bot, 0, false);
        admin.request("PUT", bot + "/enabled", disabled, 409);
        admin.post(bot + "/copy", copy, 409);
        var staleBot = check(path, 0);
        admin.request("DELETE", bot + staleBot, null, 409);
        admin.request("DELETE", bot + "/history" + staleBot, null, 409);
        assertThat(data(path).required("messages")).isEqualTo(state.required("messages"));
    }

    @Test
    void disabledBotKeepsSettingsButCannotWorkOrReplayExpiredReminders(
            @Autowired ApplicationEventPublisher publisher, @Autowired AgentRuntime runtime) throws Exception {
        String id = bot("memory_save");
        String bot = BOTS + "/" + id;
        String path = chat(id);
        admin.post(path + "/triggers", SUBSCRIPTION, 200);
        String once = reminder(path);
        model.answer("", call("memory_save", Map.of("text", "原审批")));
        send(path, "等待确认");
        var approval = pending(path);
        var disabled = enable(bot, 0, false);
        assertThat(disabled.required("enabled").asBoolean()).isFalse();
        assertThat(disabled.required("version").asLong()).isOne();
        var stopped = done(path);
        assertThat(stopped.at("/actions/0/status").asString()).isEqualTo("CANCELLED");
        assertThat(stopped.at("/runs/0/status").asString()).isEqualTo("CANCELLED");
        assertThat(stopped.path("triggers")).hasSize(2);
        assertThat(stopped.at("/conversation/needsApproval").asBoolean()).isFalse();
        decide(path, approval, true, 409);
        admin.post(path + "/messages", Map.of("clientMessageId", UUID.randomUUID(), "text", "拒绝"), 409);
        admin.post(path + "/triggers", SUBSCRIPTION, 409);
        var edit = config("memory_save");
        edit.put("version", 1);
        edit.put("name", "更改名称");
        var saved = admin.request("PUT", bot, edit, 200).required("data");
        assertThat(saved.required("enabled").asBoolean()).isFalse();
        publisher.publishEvent(new NodeRegistered());
        assertThat(data(path).required("messages")).isEqualTo(stopped.required("messages"));

        // 模拟提醒在停用期间到期，但队列通知延迟到恢复后才送达。
        assertThat(jdbc.update("UPDATE agent_trigger SET due_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE id=?", once))
                .isOne();
        var enabled = enable(bot, saved.required("version").asLong(), true);
        assertThat(enabled.required("enabled").asBoolean()).isTrue();
        assertThat(enabled.required("name").asString()).isEqualTo("更改名称");
        runtime.execute(once, 1, () -> {
            throw new AssertionError("过期提醒不得重新领取");
        });
        decide(path, approval, true, 409);
        assertThat(data(path).required("triggers")).hasSize(1);
        assertThat(data(path).required("messages")).isEqualTo(stopped.required("messages"));
        assertThat(model.requests).hasSize(1);
        model.answer("新节点已检查");
        publisher.publishEvent(new NodeRegistered());
        assertThat(done(path).at("/conversation/lastMessage").asString()).isEqualTo("新节点已检查");
        assertThat(data(bot + "/memories").required("items")).isEmpty();
        admin.request("DELETE", bot + check(path, enabled.required("version").asLong()), null, 204);
    }

    @Test
    void copyOfDisabledBotHasOwnIdentityAndOnlyInheritsSettings() throws Exception {
        var settings = config("memory_save", "problem_update_public");
        settings.put("scope", "ALL");
        settings.put("autonomy", "AUTONOMOUS");
        settings.put(
                "connectionId", data(CONFIG).required("defaultConnectionId").asString());
        var original = admin.post(BOTS, settings, 200).required("data");
        assertThat(original.required("enabled").asBoolean()).isTrue();
        String source = BOTS + "/" + original.required("id").asString();
        String path = CHATS + "/" + original.required("conversationId").asString();
        admin.post(source + "/memories", Map.of("text", "仅原联系人知道"), 200);
        reminder(path);
        model.answer("原回复");
        send(path, "仅原聊天可见");
        done(path);
        var disabled = enable(source, 0, false);
        var copy = admin.post(source + "/copy", Map.of("version", 1, "name", "副本"), 200)
                .required("data");
        assertThat(copy.required("id")).isNotEqualTo(original.required("id"));
        assertThat(copy.required("conversationId")).isNotEqualTo(original.required("conversationId"));
        assertThat(copy.required("version").asLong()).isZero();
        assertThat(copy.required("enabled").asBoolean()).isTrue();
        assertThat(copy.required("name").asString()).isEqualTo("副本");
        for (String key : settings.keySet()) {
            if (!key.equals("name")) assertThat(copy.required(key)).as(key).isEqualTo(original.required(key));
        }
        String copyPath = CHATS + "/" + copy.required("conversationId").asString();
        var detail = data(copyPath);
        for (String key : List.of("messages", "runs", "artifacts", "actions", "triggers"))
            assertThat(detail.required(key)).as(key).isEmpty();
        assertThat(data(BOTS + "/" + copy.required("id").asString() + "/memories")
                        .required("items"))
                .isEmpty();
        assertThat(data(BOTS).required("items")).contains(disabled);
        assertThat(data(path).required("triggers")).hasSize(1);
        model.answer("独立工作");
        send(copyPath, "开始");
        done(copyPath);
        assertThat(model.requests.stream().toList().getLast().toString()).doesNotContain("仅原联系人知道", "仅原聊天可见");
        assertThat(data(path).at("/conversation/lastMessage").asString()).isEqualTo("原回复");
    }

    @Test
    void clearRotatesConversationAndMovesFutureTriggersWithoutLeakingOldContext(
            @Autowired ApplicationEventPublisher publisher) throws Exception {
        String id = bot("task_create", "artifact_create", "memory_save");
        String bot = BOTS + "/" + id;
        String path = chat(id);
        admin.post(bot + "/memories", Map.of("text", "保存的偏好"), 200);
        reminder(path);
        admin.post(path + "/triggers", SUBSCRIPTION, 200);
        model.answer("", call("task_create", Map.of("objective", "旧任务目标")));
        model.answer("", call("artifact_create", Map.of("title", "旧产物", "content", "旧正文")));
        model.answer("任务完成");
        model.answer("汇总完成");
        send(path, "旧消息");
        var previous = done(path);
        String artifact = previous.at("/artifacts/0/id").asString();
        model.answer("", call("memory_save", Map.of("text", "不应保存")));
        var request = Map.of("clientMessageId", UUID.randomUUID(), "text", "旧附件", "artifactId", artifact);
        admin.post(path + "/messages", request, 202);
        var approval = pending(path);
        String url = bot + "/history" + check(path, 0);
        var result = admin.request("DELETE", url, null, 200).required("data");
        assertThat(result.required("id").asString()).isEqualTo(id);
        assertThat(result.required("version").asLong()).isOne();
        String fresh = chat(id);
        assertThat(fresh)
                .isNotEqualTo(path)
                .endsWith(result.required("conversationId").asString());
        admin.request("DELETE", url, null, 409);
        admin.get(path, 404);
        admin.post(path + "/messages", request, 404);
        decide(path, approval, true, 404);
        admin.get(fresh + "/artifacts/" + artifact, 404);
        admin.post(fresh + "/messages", request, 404);
        var state = data(fresh);
        for (String key : List.of("messages", "runs", "artifacts", "actions"))
            assertThat(state.required(key)).as(key).isEmpty();
        assertThat(state.at("/conversation/unreadCount").asLong()).isZero();
        assertThat(state.at("/conversation/lastMessage").isNull()).isTrue();
        assertThat(state.required("triggers")).isEqualTo(previous.required("triggers"));
        assertThat(data(bot + "/memories").required("items")).hasSize(1);
        model.answer("重新开始");
        publisher.publishEvent(new NodeRegistered());
        assertThat(done(fresh).at("/conversation/lastMessage").asString()).isEqualTo("重新开始");
        assertThat(model.requests.stream().toList().getLast().toString())
                .contains("保存的偏好")
                .doesNotContain("旧消息", "旧附件", "旧任务目标", "旧产物", "旧正文", "不应保存");
        admin.request("DELETE", bot + check(fresh, 1), null, 204);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void oldModelDeliveryCannotCommitAfterClearOrDelete(boolean clear, @Autowired AgentRuntime runtime)
            throws Exception {
        String id = bot("memory_save");
        String bot = BOTS + "/" + id;
        String path = chat(id);
        var gate = model.pause("迟到的回复", call("memory_save", Map.of("text", "迟到的操作")));
        try {
            String run = send(path, "原来的任务").required("runId").asString();
            await().atMost(WAIT).until(() -> !model.requests.isEmpty());
            String step =
                    jdbc.queryForObject("SELECT id FROM agent_step WHERE run_id=? AND kind='MODEL'", String.class, run);
            var receipt = model.receipts.element();
            receipt.record(10, 7);
            var count = "SELECT COUNT(*) FROM agent_model_usage WHERE step_id=?";
            assertThat(jdbc.queryForObject(count, Integer.class, step)).isOne();
            admin.request("DELETE", bot + (clear ? "/history" : "") + check(path, 0), null, clear ? 200 : 204);
            receipt.record(10, 7);
            assertThat(jdbc.queryForObject(count, Integer.class, step)).isZero();
            gate.countDown();
            assertThat(runtime.recover(step, 1)).isNull();
            runtime.execute(step, 1, () -> {
                throw new AssertionError("旧步骤不得重新领取");
            });
            admin.get(path, 404);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM agent_run WHERE id=?", Integer.class, run))
                    .isZero();
            if (clear) {
                var fresh = chat(id);
                model.answer("新回复");
                send(fresh, "新问题");
                var state = done(fresh);
                assertThat(state.required("messages")).hasSize(2);
                assertThat(state.required("actions")).isEmpty();
                assertThat(state.at("/messages/1/text").asString()).isEqualTo("新回复");
            } else {
                admin.get(bot + "/memories", 404);
                assertThat(data(BOTS).required("items").toString()).doesNotContain(id);
            }
        } finally {
            gate.countDown();
        }
    }

    @Test
    void deletionKeepsTheEditedProblemAuditAndModelButRemovesBotAndPendingWork() throws Exception {
        var target = publishedSum("audit-lifecycle");
        var config = data(CONFIG);
        var settings = config("problem_update_public", "memory_save");
        settings.put("scope", "ALL");
        settings.put("connectionId", config.required("defaultConnectionId").asString());
        var bot = admin.post(BOTS, settings, 200).required("data");
        String route = BOTS + "/" + bot.required("id").asString();
        String path = CHATS + "/" + bot.required("conversationId").asString();
        admin.post(route + "/memories", Map.of("text", "本地记忆"), 200);
        String alarm = reminder(path);
        model.answer(
                "",
                call(
                        "problem_update_public",
                        Map.of("problemId", target.substring(ROOT.length() + 1), "draft", "{\"title\":\"保留的题面\"}")));
        model.answer("修改成功");
        send(path, "修改题目");
        var action = pending(path);
        decide(path, action, true, 204);
        done(path);
        var problem = data(target);
        assertThat(problem.required("title").asString()).isEqualTo("保留的题面");
        model.answer("", call("memory_save", Map.of("text", "待审批的记忆")));
        send(path, "等待审批");
        var pending = pending(path);
        String url = route + check(path, 0);
        admin.request("DELETE", url, null, 204);
        admin.request("DELETE", url, null, 404);
        admin.get(path, 404);
        admin.get(route + "/memories", 404);
        decide(path, pending, true, 404);
        admin.get(path + "/actions/" + action.required("id").asString(), 404);
        assertThat(data(CONFIG)).isEqualTo(config);
        assertThat(data(target)).isEqualTo(problem);
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM problem_agent_edit WHERE action_id=UUID_TO_BIN(?)",
                        Integer.class,
                        action.required("id").asString()))
                .isOne();
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM task_outbox WHERE task_id=UUID_TO_BIN(?) AND settled_at IS NULL",
                        Integer.class,
                        alarm))
                .isZero();
    }
}
