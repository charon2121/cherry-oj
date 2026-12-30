package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.agent.model.AgentModel.Call;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

class AgentObservationHttpTests extends AgentBrowserHttpTest {
    private Call resource(String method, String type, String id) {
        return call(
                method,
                JSON.createObjectNode()
                        .put("type", type)
                        .put("id", id)
                        .putNull("query")
                        .putNull("problemId")
                        .putNull("compareId")
                        .put("offset", 0));
    }

    @Test
    void rereadAfterMemoryChangeUsesCurrentVersionAndDoesNotResendDeletedResults() throws Exception {
        var id = bot("memory_search", "resource_list", "resource_inspect", "environment_describe", "evidence_read");
        var path = chat(id);
        var memory = BOTS + "/" + id + "/memories";
        var note = admin.post(memory, Map.of("text", "original-preference"), 200)
                .at("/data/id")
                .asString();
        var search = call("memory_search", Map.of("query", ""));
        model.answer("", search);
        var paused = model.pause("", search);
        var again = model.pause("", resource("resource_list", "MEMORY", null));
        model.answer("已确认");
        try {
            send(path, "核对偏好");
            await().atMost(WAIT).until(() -> model.requests.size() == 2);
            assertThat(model.requests.stream().toList().getLast().toString()).contains("original-preference");
            admin.request("PUT", memory + "/" + note, Map.of("version", 0, "text", "revised-preference"), 200);
            paused.countDown();
            await().atMost(WAIT).until(() -> model.requests.size() == 3);
            assertThat(model.requests.stream().toList().getLast().toString())
                    .contains("revised-preference")
                    .doesNotContain("original-preference");
            admin.request("DELETE", memory + "/" + note + "?version=1", null, 204);
            again.countDown();
            var state = done(path);
            assertThat(state.path("actions")).hasSize(3);
            assertThat(model.requests.stream().toList().getLast().toString())
                    .doesNotContain("revised-preference", "original-preference");
            var snapshot = facts(model.requests.stream().toList().getLast());
            assertThat(snapshot.at("/environment/capabilities/available").toString())
                    .contains("resource_list", "environment_describe");
            assertThat(snapshot.at("/environment/capabilities/notGranted").toString())
                    .contains("testdata_edit");
            assertThat(snapshot.at("/toolResults/0/observedAt").asString()).isNotEmpty();
        } finally {
            paused.countDown();
            again.countDown();
        }
    }

    @Test
    void evidenceContinuationIsBoundToCurrentWorkAndOnlyTheSafeResult() throws Exception {
        var path = chat(bot(
                "artifact_create",
                "artifact_read",
                "evidence_read",
                "resource_list",
                "resource_relations",
                "task_list",
                "task_inspect",
                "environment_changes"));
        model.answer("", call("artifact_create", Map.of("title", "分段报告", "content", "🍒".repeat(1300) + "最终结论")));
        model.followUp(req -> call(
                "artifact_read",
                Map.of("artifactId", facts(req).at("/toolResults/0/result").asString(), "offset", "0")));
        model.followUp(req -> call(
                "evidence_read",
                Map.of("actionId", facts(req).at("/toolResults/0/actionId").asString(), "offset", 1300)));
        model.answer("", resource("resource_list", "ARTIFACT", null));
        model.followUp(req -> resource(
                "resource_relations", "TASK", facts(req).required("currentRun").asString()));
        model.answer("", resource("environment_changes", "TASK", null));
        model.answer("核对完成");
        send(path, "生成报告");
        var state = done(path);
        assertThat(state.path("actions")).hasSize(6);
        assertThat(state.path("actions")
                        .valueStream()
                        .map(row -> row.path("status").asString()))
                .containsOnly("SUCCEEDED");
        var page = JSON.readTree(facts(model.requests.stream().toList().get(3))
                .at("/toolResults/0/result")
                .asString());
        assertThat(page.path("content").asString()).isEqualTo("最终结论");
        assertThat(page.path("offset").asInt()).isEqualTo(1300);
        assertThat(page.path("freshness").asString()).isEqualTo("HISTORICAL");
        var links = JSON.readTree(facts(model.requests.stream().toList().get(5))
                .at("/toolResults/0/result")
                .asString());
        assertThat(links.at("/items/0/type").asString()).isEqualTo("ARTIFACT");
        assertThat(links.at("/items/0/id")).isEqualTo(state.at("/artifacts/0/id"));
        var action = state.at("/actions/4/id").asString();
        model.reset();
        model.answer("", call("evidence_read", Map.of("actionId", action, "offset", 0)));
        model.answer("本轮不可回放");
        send(path, "再次查看旧操作");
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("FAILED");
        assertThat(model.requests.toString()).doesNotContain("最终结论");
    }

    @Test
    void revisionCarriesTheOriginalMessageAndAttachmentWithoutInterveningChatter() throws Exception {
        String path = chat(bot("artifact_create", "artifact_read", "environment_describe"));
        model.answer(
                "",
                call("artifact_create", Map.of("title", "边界卡", "content", "THIS-ARTIFACT-BELONGS-TO-THE-REVISION")));
        model.answer("已保存");
        send(path, "先生成一张卡");
        var artifact = done(path).at("/artifacts/0/id").asString();
        model.reset();
        model.answer("", call("work_start", JSON.readTree("""
            {"objective":"核对范围","plan":"我会核对。","delivery":"GENERAL","publishOnly":false,"languageIds":null}
            """)));
        var pause = model.pause("原工作");
        try {
            var first = send(path, "开始核对");
            await().atMost(WAIT).until(() -> model.requests.size() == 2);
            model.answer("", call("work_reply", Map.of("text", "随时可以继续发消息。", "evidenceRunIds", List.of())));
            send(path, "unrelated-question");
            await().atMost(WAIT)
                    .until(() -> data(path).path("messages").toString().contains("随时可以继续发消息。"));
            model.answer(
                    "",
                    call(
                            "work_update",
                            JSON.createObjectNode()
                                    .put("runId", first.required("runId").asString())
                                    .put("requirement", "调整范围")
                                    .putNull("languageIds")
                                    .put("publishOnly", false)));
            model.answer("完成");
            var edit = admin.post(
                            path + "/messages",
                            Map.of(
                                    "text",
                                    "仅限 C 语言，保留原文件",
                                    "artifactId",
                                    artifact,
                                    "clientMessageId",
                                    UUID.randomUUID()),
                            202)
                    .path("data");
            var result = done(path);
            var req = model.requests.stream().toList().getLast();
            assertThat(req.required("tools")
                            .valueStream()
                            .map(tool -> tool.required("name").asString()))
                    .contains("environment_describe");
            assertThat(req.toString())
                    .contains("仅限 C 语言，保留原文件", "THIS-ARTIFACT-BELONGS-TO-THE-REVISION")
                    .doesNotContain("unrelated-question");
            var ws = result.path("runs")
                    .valueStream()
                    .filter(r -> first.path("runId").equals(r.path("id")))
                    .findFirst()
                    .orElseThrow()
                    .required("workspace");
            assertThat(ws.required("sourceSequences").valueStream().map(JsonNode::asLong))
                    .containsExactly(
                            first.required("sequence").asLong(),
                            edit.required("sequence").asLong());
        } finally {
            pause.countDown();
        }
    }
}
