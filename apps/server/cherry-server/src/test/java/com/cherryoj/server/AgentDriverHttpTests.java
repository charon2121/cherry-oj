package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.agent.model.AgentModel.Call;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** 从接单到审批和发布都经真实队列。模拟判题器让 C 驱动在空输入时跳过用户代码。 */
@TestPropertySource(properties = "cherry.agent.sandbox-enabled=true")
class AgentDriverHttpTests extends AgentBrowserHttpTest {
    private HttpServer judge;
    private String id;
    private String problem;
    private String digest;
    private int formalCount = 1;
    private volatile boolean busyOnce;
    private final List<JsonNode> seen = new CopyOnWriteArrayList<>();

    @BeforeEach
    void node() throws Exception {
        judge = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        String slug = "driver-" + java.util.UUID.randomUUID().toString().substring(0, 10);
        id = coreFixture(slug, judge.getAddress().getPort());
        problem = ROOT + "/" + id;
        digest = data(problem).at("/testData/digest").asString();
        judge.createContext("/judge", exchange -> {
            try (exchange) {
                var request = JSON.readTree(exchange.getRequestBody());
                seen.add(request);
                if (busyOnce) {
                    busyOnce = false;
                    exchange.sendResponseHeaders(503, -1);
                    return;
                }
                boolean independent = !request.has("solutionSource");
                boolean wrong = request.path("solutionSource").asString("").endsWith("wrong");
                boolean trial = request.get("mode").asString().equals("trial");
                boolean skipped = trial && request.get("source").asString().equals("skips-empty");
                String code = wrong && !skipped ? "WA" : "AC";
                var reply = JSON.createObjectNode().put("verdict", code).put("message", "private-log");
                if (!trial) reply.put("testDataDigest", digest);
                int count = trial ? request.required("testcases").size() : formalCount;
                var results = reply.putArray("testcaseResults");
                for (int n = 1; n <= count; n++) {
                    var point = results.addObject()
                            .put("idx", n)
                            .put("verdict", code)
                            .put("output", "private-output")
                            .put("stderr", "private-log");
                    if (independent) {
                        point.remove("output");
                        point.remove("stderr");
                        if (request.path("testcases")
                                .get(n - 1)
                                .path("expected")
                                .asString("")
                                .equals("[1,3,2,4]")) {
                            reply.put("verdict", "WA");
                            point.put("verdict", "WA")
                                    .putObject("output")
                                    .put("excerpt", "[1,3,4,2]")
                                    .put("bytes", 9);
                        }
                    }
                }
                byte[] body = JSON.writeValueAsBytes(reply);
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        judge.start();
    }

    @AfterEach
    void stopJudge() {
        judge.stop(0);
    }

    private String assistant(String mode) throws Exception {
        return assistant(mode, 16);
    }

    private String assistant(String mode, int maxSteps) throws Exception {
        return assistant(mode, maxSteps, false);
    }

    private String assistant(String mode, int maxSteps, boolean independent) throws Exception {
        var req = config(
                "environment_describe",
                "problem_read",
                "problem_limits",
                "language_list",
                "problem_check",
                "problem_verify_driver",
                "problem_publish",
                "problem_set_languages",
                "problem_set_limits",
                "problem_update",
                independent ? "testdata_verify" : "testdata_edit");
        req.put("autonomy", mode);
        req.put("maxSteps", maxSteps);
        return CHATS + "/"
                + admin.post(BOTS, req, 200).at("/data/conversationId").asString();
    }

    private void start(String delivery, String... targets) {
        model.answer(
                "",
                call(
                        "work_start",
                        Map.of(
                                "objective",
                                "核对驱动",
                                "plan",
                                "我来检查。",
                                "delivery",
                                delivery,
                                "publishOnly",
                                false,
                                "languageIds",
                                List.of(targets))));
        model.answer("", call("problem_check", Map.of("problemId", id)));
    }

    private Call verify(String language) {
        return call(
                "problem_verify_driver",
                Map.of(
                        "problemId",
                        id,
                        "languageId",
                        language,
                        "referenceSource",
                        "correct",
                        "wrongSource",
                        "wrong",
                        "cases",
                        List.of(Map.of("input", "", "expected", "0"))));
    }

    private Call change(String language) {
        return call(
                "problem_set_languages",
                Map.of(
                        "problemId",
                        id,
                        "languages",
                        List.of(Map.of(
                                "languageId", language, "starterCode", "// fixed", "judgeTemplate", "repaired"))));
    }

    @Test
    void mismatchedOrUnverifiedExamplesAreRejectedWithoutSpendingADriverRound() throws Exception {
        String chat = assistant("AUTONOMOUS", 24, true);
        start("READY", "cpp");
        var wrong = VerificationHttpTests.exampleCheck(id, false);
        var good = VerificationHttpTests.exampleCheck(id, true);
        var driver = (ObjectNode) JSON.readTree(verify("cpp").arguments());
        model.answer("", verify("cpp"));
        model.answer("", call("testdata_verify", wrong));
        model.answer("", call("testdata_verify", good));
        driver.set("cases", wrong.required("cases"));
        model.answer("", call("problem_verify_driver", driver));
        driver.set("cases", good.required("cases"));
        model.answer("", call("problem_verify_driver", driver));
        send(chat, "请先核对对照再验驱动。");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages") + " " + state.path("actions"))
                .isEqualTo("COMPLETED");
        var ws = state.at("/runs/0/workspace");
        assertThat(ws.at("/dataVerification/counts/passed").asInt()).isEqualTo(2);
        var proof = ws.at("/languages/0/driverVerification");
        assertThat(proof.path("attempts").asInt()).isOne();
        assertThat(proof.at("/edge/executed").asInt()).isEqualTo(4);
        assertThat(proof.at("/formal/executed").asInt()).isEqualTo(2);
        assertThat(seen).hasSize(6);
        assertThat(state.path("messages").toString())
                .contains("自编对照", "6/6", "边界 4 项", "正式数据 2 项")
                .doesNotContain("已经正式提交", "private-output", "private-log");
        var requests = model.requests.stream().toList();
        assertThat(requests).hasSize(7);
        assertThat(requests.get(3).toString()).contains("未消耗驱动轮次");
        assertThat(offered(requests.get(4))).containsExactly("testdata_verify");
        assertThat(requests.get(6).toString()).contains("重新独立核对");
        assertThat(requests.toString()).doesNotContain("42 36", "private-log", "private-output");
        assertThat(data(problem).at("/testData/digest").asString()).isEqualTo(digest);
    }

    @Test
    void aFollowUpAndARejectedRollbackKeepTheVerifiedBatchForTheDriver() throws Exception {
        String chat = assistant("AUTONOMOUS", 16, true);
        start("READY", "cpp");
        var first = VerificationHttpTests.exampleCheck(id, false);
        var corrected = VerificationHttpTests.exampleCheck(id, true);
        model.answer("", call("testdata_verify", first));
        model.answer("", call("testdata_verify", corrected));
        // 换一份程序再带回旧预期，不能靠对完全相同参数的去重挡住这次回退。
        var rollback = first.deepCopy().put("source", VerificationHttpTests.TREE + "\n// another attempt");
        var pause = model.pause("", call("testdata_verify", rollback));
        var accepted = send(chat, "先独立核对两组对照，只检查 C++ 评测驱动。");
        try {
            await().atMost(WAIT).until(() -> model.requests.size() == 5);
            var next = model.requests.stream().toList().getLast();
            assertThat(offered(next)).contains("problem_verify_driver").doesNotContain("testdata_verify");
            var verified = facts(next).at("/workspace/dataVerification");
            assertThat(verified.required("passed").asBoolean()).isTrue();
            assertThat(verified.at("/coverage/changedOrdinals").toString()).isEqualTo("[2]");
            model.answer(
                    "所有正式提交均已通过。",
                    call(
                            "work_reply",
                            Map.of(
                                    "text",
                                    "第一轮 9/9，驱动已跑完。",
                                    "evidenceRunIds",
                                    List.of(accepted.required("runId").asString()))));
            var question = send(chat, "之前和现在各通过了几组？驱动跑过了吗？");
            var answered = expect(chat, "/runs/0/status", "COMPLETED");
            assertThat(answered.at("/messages/" + question.required("sequence").asLong() + "/text")
                            .asString())
                    .contains("第 1 轮 1/2", "第 2 轮", "历史最佳", "2/2 通过", "驱动尚未执行")
                    .containsOnlyOnce("1/2")
                    .containsOnlyOnce("2/2")
                    .doesNotContain("9/9", "驱动已跑完", "所有正式提交均已通过", "private-log", "private-output");
            var task = facts(model.requests.stream().toList().getLast()).at("/tasks/0");
            assertThat(task.required("id")).isEqualTo(accepted.required("runId"));
            assertThat(task.required("receipt").asString())
                    .containsOnlyOnce("1/2")
                    .containsOnlyOnce("2/2");
            assertThat(task.at("/workspace/dataVerification/runId")).isEqualTo(verified.required("runId"));
            assertThat(task.at("/workspace/languages/0/driverVerification/attempts")
                            .asInt())
                    .isZero();
            assertThat(seen).hasSize(2);
            var driver = (ObjectNode) JSON.readTree(verify("cpp").arguments());
            driver.set("cases", corrected.required("cases"));
            model.answer("", call("problem_verify_driver", driver));
        } finally {
            pause.countDown();
        }
        var state = done(chat);
        var run = state.required("runs")
                .valueStream()
                .filter(r -> r.required("id").equals(accepted.required("runId")))
                .findFirst()
                .orElseThrow();
        assertThat(run.required("status").asString()).isEqualTo("COMPLETED");
        assertThat(run.at("/workspace/sourceSequences").valueStream().map(JsonNode::asLong))
                .containsExactly(accepted.required("sequence").asLong());
        assertThat(run.at("/workspace/languages/0/driverVerification/status").asString())
                .isEqualTo("PASSED");
        assertThat(state.path("actions")
                        .valueStream()
                        .map(action -> action.required("tool").asString()))
                .containsExactlyInAnyOrder(
                        "problem_check", "testdata_verify", "testdata_verify", "problem_verify_driver");
        assertThat(seen).hasSize(6);
        assertThat(model.requests).hasSize(7);
        var messages = state.required("messages");
        assertThat(messages.get(messages.size() - 1).required("text").asString())
                .containsOnlyOnce("1/2")
                .containsOnlyOnce("2/2")
                .containsOnlyOnce("6/6")
                .contains("第 2 组预期", "边界 4 项", "正式数据 2 项")
                .doesNotContain("private-log", "private-output");
    }

    @Test
    void replacingTheOracleReopensVerificationBeforeTheDriverCanUseItsReceipt() throws Exception {
        String chat = assistant("AUTONOMOUS", 16, true);
        String path = problem + VerificationHttpTests.BASE_PATH + "/programs/ORACLE";
        String source = VerificationHttpTests.TREE + "\n// private-oracle";
        admin.request("PUT", path, Map.of("version", 0, "source", source), 200);
        start("READY", "cpp");
        var check =
                VerificationHttpTests.exampleCheck(id, true).putNull("source").put("version", 1);
        var driver = (ObjectNode) JSON.readTree(verify("cpp").arguments());
        driver.set("cases", check.required("cases"));
        model.answer("", call("testdata_verify", check));
        var pause = model.pause("", call("problem_verify_driver", driver));
        try {
            send(chat, "先独立核对，再验证 C++ 驱动。");
            await().atMost(WAIT).until(() -> model.requests.size() == 4);
            assertThat(offered(model.requests.stream().toList().getLast()))
                    .contains("problem_verify_driver")
                    .doesNotContain("testdata_verify");
            admin.request("PUT", path, Map.of("version", 1, "source", source + "-revised"), 200);
            model.answer("", call("testdata_verify", check.put("version", 2)));
            model.answer("", call("problem_verify_driver", driver));
        } finally {
            pause.countDown();
        }
        var state = done(chat);
        var resumed = model.requests.stream().toList().get(4);
        assertThat(facts(resumed).at("/workspace/dataVerification/stale").asBoolean())
                .isTrue();
        assertThat(offered(resumed)).contains("testdata_verify").doesNotContain("problem_verify_driver");
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(state.at("/runs/0/workspace/languages/0/driverVerification/attempts")
                        .asInt())
                .isOne();
        assertThat(seen).hasSize(6);
        assertThat(seen.get(1).required("source").asString()).isEqualTo(source + "-revised");
        assertThat(model.requests.toString()).doesNotContain("private-oracle");
    }

    @Test
    void explicitlyRequestedLanguageMustSurviveHandoffBeforeCheckingAnExistingProblem() throws Exception {
        String chat = assistant("AUTONOMOUS");
        String request = "只检查 C 语言评测驱动，如有问题修复并复验。";
        var start = JSON.createObjectNode()
                .put("objective", request)
                .put("plan", "开始检查所有语言。")
                .put("delivery", "READY")
                .put("publishOnly", false)
                .putNull("languageIds");
        model.answer("", call("work_start", start));
        start.put("plan", "开始检查 C 语言驱动。").putArray("languageIds").add("c");
        model.answer("", call("work_start", start));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        model.answer("", verify("c"));
        model.answer("", change("c"));
        model.answer("", verify("c"));
        send(chat, request);
        var state = done(chat);
        assertThat(facts(model.requests.stream().toList().get(1))
                        .required("correction")
                        .asString())
                .isNotBlank();
        assertThat(state.path("messages").toString()).contains("开始检查 C 语言驱动").doesNotContain("开始检查所有语言");
        assertThat(state.path("runs")).hasSize(1);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        var ws = state.at("/runs/0/workspace");
        assertThat(ws.required("targetLanguageIds").valueStream().map(JsonNode::asString))
                .containsExactly("c");
        assertThat(ws.required("languages")).hasSize(1);
        assertThat(ws.at("/languages/0/driverVerification/status").asString()).isEqualTo("PASSED");
        assertThat(seen)
                .hasSize(6)
                .allSatisfy(r -> assertThat(r.required("languageId").asString()).isEqualTo("c"));
        assertThat(data(problem).at("/allowedLanguages/0/judgeTemplate").asString())
                .isEqualTo("private-driver");
    }

    @Test
    void repairsOnlyTheFailedLanguageThenRerunsTheSameControlsBeforePublishing() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("PUBLISHED", "cpp", "c");
        model.answer("", verify("cpp"), verify("c"));
        model.answer("", call("problem_set_limits", Map.of("problemId", id)));
        model.answer("", change("cpp"));
        model.answer("", change("c"));
        model.answer("", verify("c"));
        model.answer("", call("problem_publish", Map.of("problemId", id)));
        send(chat, "核对两门语言的驱动并发布");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages").toString())
                .isEqualTo("COMPLETED");
        var ws = state.at("/runs/0/workspace");
        assertThat(ws.path("published").asBoolean()).isTrue();
        assertThat(ws.at("/languages/0/driverVerification/attempts").asInt()).isEqualTo(1);
        assertThat(ws.at("/languages/1/driverVerification/attempts").asInt()).isEqualTo(2);
        assertThat(ws.at("/languages/1/driverVerification/status").asString()).isEqualTo("PASSED");
        assertThat(seen).hasSize(10);
        assertThat(seen.getFirst().required("solutionSource").asString())
                .endsWith("correct")
                .isNotEqualTo("correct");
        assertThat(data(problem).at("/allowedLanguages/0/judgeTemplate").asString())
                .isEqualTo("private-driver");
        assertThat(data(problem).at("/allowedLanguages/1/judgeTemplate").asString())
                .isEqualTo("repaired");
        assertThat(data(problem).at("/testData/digest").asString()).isEqualTo(digest);
        var requests = model.requests.stream().toList();
        assertThat(requests).hasSize(8);
        assertThat(offered(requests.get(1))).containsExactly("problem_check");
        assertThat(requests.get(2).toString()).contains(id, "driverVerification", "PENDING");
        var repair = requests.get(3);
        assertThat(offered(repair)).containsExactlyInAnyOrder("problem_set_languages", "problem_verify_driver");
        assertThat(offered(requests.get(6))).containsExactly("problem_verify_driver");
        assertThat(offered(requests.get(7))).containsExactly("problem_publish");
        assertThat(repair.toString())
                .contains("跳过", "错解")
                .doesNotContain("skips-empty", "private-driver", "42 36", "private-log", "private-output");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM submission WHERE problem_id=?", Integer.class, id))
                .isZero();
    }

    private List<String> offered(JsonNode request) {
        return request.path("tools")
                .valueStream()
                .map(t -> t.path("name").asString())
                .toList();
    }

    @Test
    void reportsTheActualDriverReceiptEvenWhenTheModelCountsOnlyItsEdgeCases() throws Exception {
        var files = JSON.createObjectNode().put("baseDigest", digest);
        var inputs = files.putArray("testcases");
        formalCount = 10;
        for (int index = 1; index <= formalCount; index++) {
            inputs.addObject()
                    .put("name", "t" + index)
                    .put("input", index + " 0")
                    .put("output", Integer.toString(index));
        }
        digest = admin.patch(problem + "/test-data", files, 200)
                .at("/data/digest")
                .asString();
        admin.request("PUT", problem + "/limits", JSON.readTree("""
                {"languageId":"cpp","kind":"BASE","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,"testDataDigest":"%s","expectedCalibrationId":null}
                """.formatted(digest)), 204);
        String chat = assistant("AUTONOMOUS");
        start("TEST_DATA", "cpp");
        var args = (ObjectNode) JSON.readTree(verify("cpp").arguments());
        var edges = args.putArray("cases");
        for (int index = 1; index <= 8; index++) {
            edges.addObject().put("input", "0 " + index).put("expected", Integer.toString(index));
        }
        model.answer("", call("problem_verify_driver", args));
        model.answer("只运行了 16/16，正式提交已通过。");
        send(chat, "请只复验驱动，告诉我实际结果");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        assertThat(seen).hasSize(4);
        assertThat(state.path("messages").toString())
                .containsOnlyOnce("36/36")
                .contains("边界 16 项", "正式数据 20 项", "仍为私有")
                .doesNotContain("只运行了", "正式提交已通过", "private-output", "private-log");
    }

    @Test
    void interruptedPublicationKeepsTheCompletedChecksButDoesNotClaimToHavePublished() throws Exception {
        String chat = assistant("AUTONOMOUS", 4);
        start("PUBLISHED", "cpp");
        model.answer("", verify("cpp"));
        model.truncate();
        send(chat, "验证驱动后公开");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.path("messages").toString())
                .contains("4/4 项符合预期", "边界 2 项", "正式数据 2 项", "仍为私有", "未创建正式提交")
                .doesNotContain("题目已公开", "可以正式提交");
        assertThat(data(problem).path("visibility").asString()).isEqualTo("PRIVATE");
        assertThat(model.requests).hasSize(4);
    }

    @Test
    void aFailedDriverCannotBeReportedAsSuccessfulBecauseDataAlreadyExists() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("TEST_DATA", "c");
        model.answer("", verify("c"));
        for (int i = 0; i < 3; i++) model.answer("全部通过，可以正式提交。");
        send(chat, "检查 C 驱动");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(seen).hasSize(2);
        assertThat(state.path("messages").toString())
                .contains("已执行 2 项", "正式数据 0", "符合预期 1 项", "未执行 2 项")
                .doesNotContain("全部通过", "可以正式提交", "private-log");
    }

    @Test
    void aMixedRunReportsBothTheCompletedLanguageAndThePartialFailure() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("READY", "cpp", "c");
        model.answer("", verify("cpp"));
        model.answer("", verify("c"));
        for (int i = 0; i < 3; i++) model.answer("两门全部通过。");
        send(chat, "复验两门语言的驱动");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(seen).hasSize(6);
        var messages = state.path("messages").toString();
        assertThat(messages)
                .contains("1/2 门目标语言", "4/4 项符合预期", "已执行 2 项", "正式数据 0", "未执行 2 项", "未创建正式提交")
                .doesNotContain("两门全部通过", "可以正式提交", "private-log");
    }

    @Test
    void keepsReadAccessAfterBindingWhileProtectingTheDriverPhase() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("READY", "cpp");
        model.answer("", call("language_list", Map.of()), call("problem_limits", Map.of("problemId", id)));
        model.answer("", verify("cpp"));
        send(chat, "检查原题驱动");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        var requests = model.requests.stream().toList();
        assertThat(requests).hasSize(4);
        assertThat(state.at("/runs/0/steps").asInt()).isEqualTo(requests.size());
        for (var request : requests.subList(1, requests.size())) {
            assertThat(offered(request)).doesNotContain("environment_describe");
            var environment = facts(request).required("environment");
            assertThat(environment.required("sandboxEnabled").asBoolean()).isTrue();
            assertThat(environment.required("stepsRemaining").asInt()).isPositive();
            assertThat(environment.at("/capabilities/available").toString()).contains("problem_check");
        }
        assertThat(offered(requests.get(2))).contains("language_list", "problem_limits", "problem_check");
        assertThat(offered(requests.get(3)))
                .contains("problem_verify_driver", "problem_read", "problem_check", "language_list", "problem_limits")
                .doesNotContain("problem_publish");
        assertThat(requests.get(3).toString()).contains("observedAt", "HISTORICAL");
        assertThat(seen).hasSize(4);
    }

    @Test
    void mustRecheckTheRepairedDriverBeforeStartingAnotherLanguage() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("READY", "c", "cpp");
        model.answer("", verify("c"));
        model.answer("", change("c"));
        model.answer("", change("c"));
        model.answer("", verify("cpp"));
        model.answer("", verify("c"));
        model.answer("", verify("cpp"));
        send(chat, "验证已有题的两门语言");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("COMPLETED");
        var requests = model.requests.stream().toList();
        assertThat(requests).hasSize(8);
        assertThat(offered(requests.get(4))).containsExactly("problem_verify_driver");
        assertThat(requests.get(5).toString()).contains("改动已保存，驱动尚未复验");
        assertThat(requests.get(6).toString()).contains("先复验已修复的驱动");
        assertThat(seen).hasSize(10);
        assertThat(seen.get(2).path("source").asString()).isEqualTo("repaired");
        assertThat(seen.get(6).path("source").asString()).isEqualTo("private-driver");
        assertThat(data(problem).path("visibility").asString()).isEqualTo("PRIVATE");
    }

    @Test
    void aThirdFailureIsTerminalAndDoesNotPermitAReleaseOrFurtherWork() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("PUBLISHED", "c");
        for (int n = 0; n < 3; n++) model.answer("", verify("c"));
        model.answer("现在可以提交。");
        send(chat, "修复并公开");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.path("messages").toString()).contains("次数已用完").doesNotContain("现在可以提交");
        assertThat(state.at("/runs/0/workspace/languages/0/driverVerification/attempts")
                        .asInt())
                .isEqualTo(3);
        assertThat(seen).hasSize(6);
        assertThat(data(problem).path("visibility").asString()).isEqualTo("PRIVATE");
        assertThat(model.requests.stream().toList().getLast().path("tools").toString())
                .doesNotContain("problem_verify_driver", "problem_publish", "problem_set_languages");
    }

    @Test
    void onlyAUserRevisionResetsTheAttemptAllowanceAndSupersedesAnOldRepair() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("READY", "c");
        model.answer("", verify("c"));
        model.answer("", verify("c"));
        var gate = model.pause("旧计划", change("c"));
        try {
            String root = send(chat, "核对 C 的驱动").required("runId").asString();
            await().atMost(WAIT).until(() -> model.requests.size() == 5);
            assertThat(seen).hasSize(4);
            model.answer(
                    "",
                    call(
                            "work_update",
                            Map.of(
                                    "runId",
                                    root,
                                    "requirement",
                                    "重新验证空树再修复",
                                    "languageIds",
                                    List.of("c"),
                                    "publishOnly",
                                    false)));
            model.answer("", verify("c"));
            model.answer("", change("c"));
            model.answer("", verify("c"));
            send(chat, "重新验证空树再修复");
            var state = done(chat);
            var work = state.path("runs")
                    .valueStream()
                    .filter(run -> root.equals(run.path("id").asString()))
                    .findFirst()
                    .orElseThrow();
            assertThat(work.path("status").asString())
                    .as(state.path("messages").toString())
                    .isEqualTo("COMPLETED");
            var check = work.at("/workspace/languages/0/driverVerification");
            assertThat(check.path("status").asString()).isEqualTo("PASSED");
            assertThat(check.path("attempts").asInt()).isEqualTo(2);
            assertThat(seen).hasSize(10);
            assertThat(seen.get(4).path("source").asString()).isEqualTo("skips-empty");
            assertThat(state.path("messages").toString()).doesNotContain("旧计划");
        } finally {
            gate.countDown();
        }
    }

    @Test
    void nodeBusyAllowsRetryButDoesNotGivePermissionToRewriteTheDriver() throws Exception {
        String chat = assistant("AUTONOMOUS");
        busyOnce = true;
        start("READY", "cpp");
        model.answer("", verify("cpp"));
        model.answer("", change("cpp"));
        model.answer("", verify("cpp"));
        send(chat, "验证 C++");
        var state = done(chat);
        var retry = model.requests.stream().toList().get(3);
        assertThat(retry.toString()).contains("BLOCKED", "繁忙");
        assertThat(retry.path("tools").toString())
                .contains("problem_verify_driver")
                .doesNotContain("problem_set_languages", "problem_publish");
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages").toString())
                .isEqualTo("COMPLETED");
        assertThat(state.at("/runs/0/workspace/languages/0/driverVerification/attempts")
                        .asInt())
                .isEqualTo(2);
        assertThat(seen).hasSize(5);
        assertThat(data(problem).at("/allowedLanguages/0/judgeTemplate").asString())
                .isEqualTo("private-driver");
    }

    @Test
    void aPendingPublicationCannotUseProofForDifferentLimits() throws Exception {
        String chat = assistant("COPILOT");
        start("PUBLISHED", "cpp");
        model.answer("", verify("cpp"));
        model.answer("", call("problem_publish", Map.of("problemId", id)));
        send(chat, "核对并公开");
        decide(chat, pending(chat), true, 204);
        var publication = pending(chat);
        assertThat(publication.path("tool").asString()).isEqualTo("problem_publish");
        var initial = data(problem + "/limits").at("/languages/0");
        var updated = JSON.readTree(
                """
            {"languageId":"cpp","kind":"BASE","cpuNs":2000000000,"memoryBytes":268435456,"clockNs":null,"testDataDigest":"%s","expectedCalibrationId":"%s"}
            """.formatted(digest, initial.required("calibrationId").asString()));
        admin.request("PUT", problem + "/limits", updated, 204);
        decide(chat, publication, true, 409);
        assertThat(data(problem).path("visibility").asString()).isEqualTo("PRIVATE");
        admin.post(chat + "/runs/" + publication.path("runId").asString() + "/stop", null, 204);
        var checked = check(chat, false);
        assertThat(checked.at("/languages/0/driverVerification/status").asString())
                .isEqualTo("PENDING");
        assertThat(checked.path("ready").asBoolean()).isFalse();
        assertThat(seen).hasSize(4);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void successfulLastStepGetsAnEvidenceBasedReceiptWithoutAnotherModelRequest(boolean publish) throws Exception {
        int budget = publish ? 4 : 3;
        String chat = assistant("AUTONOMOUS", budget);
        start(publish ? "PUBLISHED" : "READY", "cpp");
        model.answer("", verify("cpp"));
        if (publish) model.answer("", call("problem_publish", Map.of("problemId", id)));
        send(chat, publish ? "验证并公开" : "验证驱动");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString())
                .as(state.path("messages").toString())
                .isEqualTo("COMPLETED");
        assertThat(state.path("messages").toString())
                .contains("驱动均已验证通过", publish ? "可以正式提交" : "仍为私有")
                .doesNotContain("上限");
        assertThat(seen).hasSize(4);
        assertThat(model.requests).hasSize(budget);
        assertThat(data(problem).path("visibility").asString()).isEqualTo(publish ? "PUBLIC" : "PRIVATE");
    }

    @Test
    void approvalBindsTheActualDriverAndDoesNotDispatchAfterAnEdit() throws Exception {
        String chat = assistant("COPILOT");
        start("READY", "cpp");
        model.answer("", verify("cpp"));
        send(chat, "验证这门语言");
        var request = pending(chat);
        assertThat(request.path("tool").asString()).isEqualTo("problem_verify_driver");
        assertThat(seen).isEmpty();
        changeSample();
        decide(chat, request, true, 409);
        assertThat(seen).isEmpty();
        assertThat(data(chat).at("/actions/0/status").asString()).isEqualTo("PENDING");
        admin.post(chat + "/runs/" + request.path("runId").asString() + "/stop", null, 204);
    }

    private void changeSample() throws Exception {
        var before = data(problem);
        var content = (ObjectNode) ProblemHttpTests.content(before.path("slug").asString());
        content.put("rowVersion", before.path("rowVersion").asLong()).put("judgeTemplate", "private-driver");
        ((ObjectNode) content.at("/samples/0")).put("input", "2 1");
        admin.patch(problem, content, 200);
    }

    private JsonNode check(String path, boolean run) throws Exception {
        start("READY", "cpp");
        if (run) {
            model.answer("", verify("cpp"));
        } else {
            for (int i = 0; i < 3; i++) model.answer("可以提交。");
        }
        send(path, "检查现在能否作答");
        return done(path).at("/runs/0/workspace");
    }

    @Test
    void onlyTheSameBotCanReuseEvidenceAndChangingSamplesInvalidatesIt() throws Exception {
        String chat = assistant("AUTONOMOUS");
        assertThat(check(chat, true).path("ready").asBoolean()).isTrue();
        assertThat(check(chat, false).path("ready").asBoolean()).isTrue();
        assertThat(data(chat).path("messages").toString()).contains("复用上次结果");
        model.reset();
        var other = check(assistant("AUTONOMOUS"), false);
        assertThat(other.at("/languages/0/driverVerification/status").asString())
                .isEqualTo("PENDING");
        assertThat(other.path("ready").asBoolean()).isFalse();
        changeSample();
        var changed = check(chat, false);
        assertThat(changed.path("ready").asBoolean()).isFalse();
        assertThat(changed.at("/languages/0/driverVerification/reason").asString())
                .contains("已变化");
        assertThat(seen).hasSize(4);
    }

    @Test
    void malformedAndMixedOperationsCannotRunInTheSandbox() throws Exception {
        String chat = assistant("AUTONOMOUS");
        start("READY", "cpp");
        model.answer("", verify("cpp"), change("cpp"));
        model.answer("", verify("cpp"), verify("cpp"));
        model.answer(
                "",
                call(
                        "problem_verify_driver",
                        Map.of(
                                "problemId",
                                id,
                                "languageId",
                                "cpp",
                                "referenceSource",
                                "a",
                                "wrongSource",
                                "b",
                                "cases",
                                List.of(Map.of("input", "树".repeat(5500), "expected", "")))));
        model.answer("可以了。");
        send(chat, "验证");
        var state = done(chat);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(state.at("/actions/0/summary").asString()).contains("16 KiB");
        assertThat(seen).isEmpty();
    }
}
