package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.agent.model.AgentModel.Call;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;

@TestPropertySource(properties = "cherry.agent.sandbox-enabled=false")
class AgentTestDataHttpTests extends AgentBrowserHttpTest {
    @Test
    void verificationProgramsAreEditableWithoutGrantingExecution() throws Exception {
        var path = readySum("verify-off");
        var base = path + "/test-data/verification";
        assertThat(data(base).path("enabled").asBoolean()).isFalse();
        admin.request("PUT", base + "/programs/INPUT", Map.of("version", 0, "source", "int main(){}"), 200);
        var body = JSON.createObjectNode()
                .put("clientRequestId", java.util.UUID.randomUUID().toString())
                .put("kind", "INPUT")
                .put("version", 1)
                .putNull("candidateJobId")
                .put("testDataDigest", data(path).at("/testData/digest").asString());
        body.putArray("names");
        admin.post(base + "/runs", body, 503);
        assertThat(data(base).path("runs")).isEmpty();
    }

    private record Change(String op, String name, String input, String output) {}

    @Test
    void aMissingSandboxPreventsBotDeliveryButDoesNotChangeManualPublication() throws Exception {
        String id = coreFixture("no-sandbox", 31555);
        String chat = assistant("AUTONOMOUS", "problem_check", "problem_verify_driver", "problem_publish");
        model.answer(
                "",
                call(
                        "work_start",
                        Map.of(
                                "objective",
                                "发布",
                                "plan",
                                "我来检查。",
                                "delivery",
                                "PUBLISHED",
                                "publishOnly",
                                false,
                                "languageIds",
                                List.of("cpp"))));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        model.answer("已上线。");
        send(chat, "发布核心代码题");
        var result = done(chat);
        assertThat(result.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(result.at("/runs/0/workspace/languages/0/driverVerification/status")
                        .asString())
                .isEqualTo("BLOCKED");
        assertThat(result.path("messages").toString()).contains("隔离沙箱").doesNotContain("已上线");
        var path = ROOT + "/" + id;
        var draft = data(path);
        assertThat(draft.path("visibility").asString()).isEqualTo("PRIVATE");
        admin.post(
                path + "/publish", Map.of("rowVersion", draft.path("rowVersion").asLong()), 200);
        assertThat(data(path).path("visibility").asString()).isEqualTo("PUBLIC");
        register(31555);
    }

    private String assistant(String mode, String... grants) throws Exception {
        var req = config(grants);
        req.put("autonomy", mode);
        return CHATS + "/"
                + admin.post(BOTS, req, 200).at("/data/conversationId").asString();
    }

    private String problemId(String target) {
        return target.substring(ROOT.length() + 1);
    }

    private Call list(String target) {
        return call("testdata_list", Map.of("problemId", problemId(target), "page", 1));
    }

    private Call edit(String target, String base, String mode, Change... changes) {
        return call(
                "testdata_edit",
                Map.of("problemId", problemId(target), "baseDigest", base, "mode", mode, "changes", List.of(changes)));
    }

    private String start(String path, Call tool) throws Exception {
        model.answer("", tool);
        model.answer("操作结束");
        return send(path, "处理测试数据").required("runId").asString();
    }

    private void expectDenied(String path, Call tool) throws Exception {
        String runId = start(path, tool);
        var action = done(path).at("/actions/0");
        assertThat(action.required("runId").asString()).isEqualTo(runId);
        assertThat(action.required("tool").asString()).isEqualTo(tool.name());
        assertThat(action.required("status").asString()).isEqualTo("FAILED");
    }

    private List<String> offeredTools() {
        return model.requests
                .iterator()
                .next()
                .required("tools")
                .valueStream()
                .map(tool -> tool.required("name").asString())
                .toList();
    }

    private JsonNode actionField(String path, JsonNode action, String field) throws Exception {
        var detail = data(path + "/actions/" + action.required("id").asString());
        return JSON.readTree(detail.required(field).asString());
    }

    private String download(String target, String name, String digest) throws Exception {
        var url = "http://127.0.0.1:" + port + target + "/test-data/files/" + name + "?digest=" + digest;
        var request = HttpRequest.newBuilder(URI.create(url))
                .timeout(WAIT)
                .header("Cookie", admin.cookie)
                .GET()
                .build();
        var response = CLIENT.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(200);
        return response.body();
    }

    private String checkWrite(String path, String target, int expectedCount, boolean automatic) throws Exception {
        var action = done(path).at("/actions/0");
        assertThat(action.path("status").asString()).as(action.toString()).isEqualTo("SUCCEEDED");
        assertThat(action.required("problemId").asString()).isEqualTo(problemId(target));
        assertThat(action.required("approved").isNull()).isEqualTo(automatic);
        var current = data(target + "/test-data");
        var digest = current.required("digest").asString();
        assertThat(current.required("testcaseCount").asInt()).isEqualTo(expectedCount);
        assertThat(actionField(path, action, "result")).isEqualTo(JSON.readTree("""
            {"testcaseCount":%d,"testDataDigest":"%s","changed":true,"verified":false}
            """.formatted(expectedCount, digest)));
        return digest;
    }

    @Test
    void unavailableGeneratorCanOnlyDraftThroughAuthorizedArtifacts() throws Exception {
        String path = assistant("AUTONOMOUS", "testdata_generate", "artifact_create");
        model.answer("", call("artifact_create", Map.of("title", "生成器和标程草稿，尚未运行", "content", "C++ 生成器、标程与种子 42")));
        model.answer("草稿已保存，尚未运行");
        send(path, "请写程序生成测试数据");
        var state = done(path);
        assertThat(offeredTools()).containsExactly("work_start", "artifact_create");
        assertThat(model.requests.iterator().next().required("instructions").asString())
                .contains("草稿，尚未运行");
        assertThat(state.at("/artifacts/0/title").asString()).contains("尚未运行");
        assertThat(state.at("/actions/0/tool").asString()).isEqualTo("artifact_create");
        var target = draft(admin, "generation-disabled");
        expectDenied(path, call("testdata_generate", Map.of("problemId", problemId(target))));
        assertThat(data(target + "/authoring/jobs").required("items")).isEmpty();
    }

    @Test
    void autonomousBotCanCreateAndReplaceCasesWithoutASandbox() throws Exception {
        assertThat(data(CONFIG).required("sandboxEnabled").asBoolean()).isFalse();
        var target = draft(admin, "direct-create");
        var path = assistant(
                "AUTONOMOUS", "testdata_list", "testdata_edit", "code_run", "authoring_build", "calibration_run");
        start(path, list(target));
        var empty = done(path).at("/actions/0");
        assertThat(empty.required("problemId").asString()).isEqualTo(problemId(target));
        assertThat(actionField(path, empty, "result")).isEqualTo(JSON.readTree("""
            {"page":1,"names":[],"testcaseCount":0,"testDataDigest":"NONE"}
            """));
        assertThat(offeredTools())
                .contains("testdata_list", "testdata_edit")
                .doesNotContain("code_run", "authoring_build", "calibration_run");
        start(
                path,
                edit(
                        target,
                        "NONE",
                        "PATCH",
                        new Change("ADD", "sum", "2 3\n", "5\n"),
                        new Change("ADD", "zero", "0 0", "0")));
        var first = checkWrite(path, target, 2, true);
        assertThat(download(target, "sum.in", first)).isEqualTo("2 3\n");
        assertThat(download(target, "sum.out", first)).isEqualTo("5\n");
        start(path, edit(target, first, "REPLACE", new Change("ADD", "negative", "-1 0", "-1")));
        var second = checkWrite(path, target, 1, true);
        assertThat(second).isNotEqualTo(first);
        assertThat(download(target, "negative.out", second)).isEqualTo("-1");
    }

    @Test
    void approvedBatchPreservesUnspecifiedInputAndKeepsExistingFileContentsOutOfTheModel() throws Exception {
        var target = draft(admin, "direct-approval");
        var original = JSON.readTree("""
            {"baseDigest":null,"testcases":[{"name":"secret","input":"hidden-test-input","output":"hidden-expected"},
            {"name":"drop","input":"hidden-deleted","output":"0"},
            {"name":"keep","input":"hidden-preserved","output":"1"}]}
            """);
        var base = admin.patch(target + "/test-data", original, 200)
                .at("/data/digest")
                .asString();
        var before = data(target);
        var path = assistant("COPILOT", "testdata_list", "testdata_edit");
        model.answer("", list(target));
        start(
                path,
                edit(
                        target,
                        base,
                        "PATCH",
                        new Change("UPDATE", "secret", null, "42\n"),
                        new Change("DELETE", "drop", null, null),
                        new Change("ADD", "tail", " 0\n", "0\n"),
                        new Change("ADD", "another", "0 1", "1")));
        var action = pending(path);
        assertThat(action.required("problemId").asString()).isEqualTo(problemId(target));
        var baseline = actionField(path, action, "baseline");
        assertThat(baseline.required("rowVersion")).isEqualTo(before.required("rowVersion"));
        assertThat(baseline.required("currentCount").asInt()).isEqualTo(3);
        assertThat(baseline.required("testcaseCount").asInt()).isEqualTo(4);
        var route = path + "/actions/" + action.required("id").asString();
        anotherAccount("other-reviewer", "ADMIN").get(route, 404);
        admin.post(route + "/decision", Map.of("digest", "0".repeat(64), "approve", true), 409);
        assertThat(data(target).required("testData")).isEqualTo(before.required("testData"));
        decide(path, action, true, 204);
        decide(path, action, true, 204);
        var digest = checkWrite(path, target, 4, false);
        assertThat(download(target, "secret.in", digest)).isEqualTo("hidden-test-input");
        assertThat(download(target, "secret.out", digest)).isEqualTo("42\n");
        assertThat(download(target, "keep.in", digest)).isEqualTo("hidden-preserved");
        assertThat(download(target, "tail.in", digest)).isEqualTo(" 0\n");
        start(path, list(target));
        var result = actionField(path, done(path).at("/actions/0"), "result");
        assertThat(result.required("names")).isEqualTo(JSON.readTree("[\"secret\",\"keep\",\"tail\",\"another\"]"));
        assertThat(result.required("testDataDigest").asString()).isEqualTo(digest);
        var originals = List.of("hidden-test-input", "hidden-expected", "hidden-deleted", "hidden-preserved");
        assertThat(model.requests.toString()).contains(base, digest).doesNotContain(originals);
        assertThat(data(route).toString()).doesNotContain(originals);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void staleApprovalCanBeRejectedWithoutOverwritingInterveningWork(boolean dataChanged) throws Exception {
        var slug = dataChanged ? "direct-data-conflict" : "direct-problem-conflict";
        var target = draft(admin, slug);
        var path = assistant("COPILOT", "testdata_edit");
        start(path, edit(target, "NONE", "PATCH", new Change("ADD", "agent", "1 1", "2")));
        var action = pending(path);
        if (dataChanged) {
            admin.patch(target + "/test-data", JSON.readTree("""
                {"baseDigest":null,"testcases":[{"name":"manual","input":"1 2","output":"3"}]}
                """), 200);
        } else {
            admin.patch(target, ProblemHttpTests.content(slug), 200);
        }
        var newer = data(target);
        decide(path, action, true, 409);
        decide(path, action, false, 204);
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("REJECTED");
        assertThat(data(target)).isEqualTo(newer);
    }

    @ParameterizedTest
    @ValueSource(strings = {"ADVISOR", "AUTONOMOUS"})
    void advisorAndOldApplyPermissionCanListButCannotWrite(String mode) throws Exception {
        var target = draft(admin, "direct-denied-" + mode.toLowerCase(Locale.ROOT));
        var path = assistant(mode, "testdata_list", mode.equals("ADVISOR") ? "testdata_edit" : "testdata_apply");
        start(path, list(target));
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(offeredTools()).contains("testdata_list").doesNotContain("testdata_edit");
        expectDenied(path, edit(target, "NONE", "PATCH", new Change("ADD", "forbidden", "2 3", "5")));
        assertThat(data(target).required("testData").isNull()).isTrue();
    }

    @Test
    void evenAllScopeCannotListOrEditPublicAndArchivedProblems() throws Exception {
        var archived = draft(admin, "direct-archived");
        admin.post(archived + "/archive", Map.of("rowVersion", 0), 200);
        var req = config("testdata_list", "testdata_edit");
        req.put("scope", "ALL");
        req.put("autonomy", "AUTONOMOUS");
        var path = CHATS + "/"
                + admin.post(BOTS, req, 200).at("/data/conversationId").asString();
        for (var target : List.of(archived, publishedSum("direct-public"))) {
            var before = data(target);
            var base = before.at("/testData/digest").asString("NONE");
            expectDenied(path, list(target));
            expectDenied(path, edit(target, base, "PATCH", new Change("ADD", "forbidden", "2 3", "5")));
            assertThat(data(target)).isEqualTo(before);
        }
    }
}
