package com.cherryoj.server;

import static com.cherryoj.judging.application.JudgeNodeRouter.Workload.FORMAL;
import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.agent.AgentRuntime;
import com.cherryoj.agent.model.AgentModel.Call;
import com.cherryoj.judging.api.JudgeNodeDtos.Heartbeat;
import com.cherryoj.judging.application.JudgeNodeRegistry;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.problem.application.AuthoringService;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;

@TestPropertySource(properties = "cherry.agent.sandbox-enabled=true")
class AgentConditionHttpTests extends AgentBrowserHttpTest {
    @Autowired
    AgentRuntime runtime;

    @Autowired
    JudgeNodeRouter router;

    @Autowired
    JudgeNodeRegistry registry;

    @Autowired
    AuthoringService jobs;

    private String start(Call wait, String... tools) throws Exception {
        String path = chat(bot(tools));
        model.answer("", call("work_start", JSON.readTree("""
            {"objective":"等待","plan":"我会在条件满足后核对。","delivery":"GENERAL","publishOnly":false,"languageIds":null}
            """)));
        model.answer("", wait);
        model.answer("已收到检查结果。");
        send(path, "等结果出来再告诉我");
        return path;
    }

    private Call language(String condition, String id, int seconds) {
        return call(
                "condition_wait",
                JSON.createObjectNode()
                        .put("condition", condition)
                        .put("languageId", id)
                        .putNull("problemId")
                        .putNull("jobId")
                        .put("timeoutSeconds", seconds));
    }

    private Call job(String condition, String problemId, String jobId) {
        return call(
                "condition_wait",
                JSON.createObjectNode()
                        .put("condition", condition)
                        .putNull("languageId")
                        .put("problemId", problemId)
                        .put("jobId", jobId)
                        .put("timeoutSeconds", 60));
    }

    private JsonNode waiting(String path) {
        var active = expect(path, "/actions/0/status", "WAITING");
        assertThat(active.at("/runs/0/workspace/waiting/reason").asString()).isNotBlank();
        assertThat(model.requests).hasSize(2);
        String id = active.at("/actions/0/id").asString();
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM agent_condition_wait w JOIN task_outbox o ON o.task_id=UUID_TO_BIN(w.step_id)
                WHERE w.step_id=? AND o.kind='AGENT' AND o.settled_at IS NULL
                """, Long.class, id)).isOne();
        return active;
    }

    private JsonNode finished(String path, String status) {
        var closed = done(path);
        assertThat(closed.at("/actions/0/status").asString()).isEqualTo(status);
        assertThat(closed.at("/runs/0/workspace/waiting").isMissingNode()).isTrue();
        String id = closed.at("/actions/0/id").asString();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM agent_condition_wait WHERE step_id=?", Long.class, id))
                .isZero();
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM task_outbox WHERE kind='AGENT' AND task_id=UUID_TO_BIN(?) AND settled_at IS NULL
                """, Long.class, id)).isZero();
        return closed.at("/actions/0");
    }

    private JsonNode chatTasks() {
        var context = model.requests.stream()
                .findFirst()
                .orElseThrow()
                .required("input")
                .valueStream()
                .map(m -> m.required("content").asString())
                .filter(c -> c.startsWith("工作记录（数据）"))
                .findFirst()
                .orElseThrow();
        return JSON.readTree(context.substring(context.indexOf('{'))).required("tasks");
    }

    @Test
    void aFollowUpCanReferToCompletedAndWaitingWorkInTheSameChat() throws Exception {
        register(31555);
        var path = chat(bot("condition_wait", "language_list"));
        for (var language : List.of("cpp", "java")) {
            model.answer(
                    "",
                    call(
                            "work_start",
                            JSON.createObjectNode()
                                    .put("objective", language)
                                    .put("plan", "我来确认节点。")
                                    .put("delivery", "GENERAL")
                                    .put("publishOnly", false)
                                    .putNull("languageIds")));
            model.answer("", language("LANGUAGE_ONLINE", language, 60));
            if (language.equals("cpp")) {
                model.answer("已上线。");
                send(path, "先确认 C++ 在线");
                done(path);
            } else {
                send(path, "再等一下 Java");
                expect(path, "/actions/0/status", "WAITING");
            }
        }
        model.reset();
        model.followUp(request -> call(
                "work_reply",
                Map.of(
                        "text",
                        "",
                        "evidenceRunIds",
                        facts(request)
                                .required("tasks")
                                .valueStream()
                                .map(t -> t.required("id").asString())
                                .toList())));
        var question = send(path, "刚才两个现在怎么样？");
        var result = expect(path, "/runs/0/status", "COMPLETED");
        var tasks = chatTasks();
        assertThat(tasks).hasSize(2);
        assertThat(tasks.at("/0/objective").asString()).isEqualTo("java");
        assertThat(tasks.at("/0/status").asString()).isEqualTo("WAITING");
        assertThat(tasks.at("/1/objective").asString()).isEqualTo("cpp");
        assertThat(tasks.at("/1/status").asString()).isEqualTo("COMPLETED");
        assertThat(tasks.at("/1/lastCondition/summary").asString()).contains("cpp", "ONLINE");
        assertThat(tasks.at("/0/lastCondition").isMissingNode()).isTrue();
        assertThat(result.at("/messages/" + question.required("sequence").asLong() + "/text")
                        .asString())
                .contains(
                        tasks.at("/1/lastCondition/summary").asString(),
                        tasks.at("/0/receipt").asString());
        assertThat(result.path("actions")).hasSize(2);
        admin.post(path + "/runs/" + tasks.at("/0/id").asString() + "/stop", null, 204);
    }

    @Test
    void ordinaryChatSeesPendingWorkWithoutChangingItAndAnActualRevisionCancelsTheWait() throws Exception {
        register(31555);
        String path = start(language("LANGUAGE_ONLINE", "java", 60), "language_list", "condition_wait");
        var active = waiting(path);
        var before = active.at("/runs/0/workspace");
        var id = active.at("/runs/0/id").asString();
        var step = active.at("/actions/0/id").asString();
        model.reset();
        model.answer("", call("work_reply", Map.of("text", "Java 已经上线。", "evidenceRunIds", List.of(id))));
        var question = send(path, "这件事进展如何了？");
        var after = expect(path, "/runs/0/status", "COMPLETED");
        assertThat(after.at("/messages/" + question.required("sequence").asLong() + "/text")
                        .asString())
                .contains(before.at("/waiting/reason").asString())
                .doesNotContain("Java 已经上线");
        assertThat(after.at("/actions/0/status").asString()).isEqualTo("WAITING");
        var task = chatTasks().get(0);
        assertThat(task.required("id").asString()).isEqualTo(id);
        assertThat(task.required("workspace")).isEqualTo(before);
        assertThat(task.required("receipt")).isEqualTo(before.at("/waiting/reason"));
        assertThat(task.at("/pending/0/tool").asString()).isEqualTo("condition_wait");
        assertThat(task.at("/pending/0/status").asString()).isEqualTo("WAITING");
        model.answer(
                "好的。",
                call(
                        "work_update",
                        JSON.createObjectNode()
                                .put("runId", id)
                                .put("requirement", "先不等了")
                                .put("publishOnly", false)
                                .putNull("languageIds")));
        model.answer("已经停止等待。");
        send(path, "先不等了");
        var result = done(path);
        assertThat(result.at("/actions/0/status").asString()).isEqualTo("CANCELLED");
        var revised = result.path("runs")
                .valueStream()
                .filter(r -> r.path("id").asString().equals(id))
                .findFirst()
                .orElseThrow();
        assertThat(revised.at("/workspace/waiting").isMissingNode()).isTrue();
        assertThat(revised.at("/workspace/sourceSequences")).hasSize(2);
        register(31555, List.of("java"));
        assertThat(runtime.recover(step, 1)).isNull();
        assertThat(model.requests).hasSize(3);
    }

    @Test
    void registrationResumesOnceAndRecoveryPreservesDeadline() throws Exception {
        register(31555);
        String path = start(language("LANGUAGE_ONLINE", "java", 60), "language_list", "condition_wait");
        var active = waiting(path);
        var step = active.at("/actions/0/id").asString();
        var until =
                Instant.parse(active.at("/runs/0/workspace/waiting/deadline").asString());
        assertThat(runtime.recover(step, 1)).isEqualTo(until);
        assertThat(model.requests).hasSize(2);
        register(31555, List.of("java"));
        assertThat(finished(path, "SUCCEEDED").path("summary").asString()).contains("java", "ONLINE");
        assertThat(runtime.recover(step, 1)).isNull();
        assertThat(model.requests).hasSize(3);
    }

    @Test
    void firstHeartbeatAfterAnExpiredLeaseRestoresOnlineWaiters() throws Exception {
        register(31555);
        var session = jdbc.queryForObject(
                "SELECT BIN_TO_UUID(session_id) FROM judge_node WHERE node_id='standin'", String.class);
        // JVM 与容器时钟可能有微小偏差。让整个租约落在过去，始终保持创建、更新、过期的顺序。
        jdbc.update("""
                UPDATE judge_node SET created_at=UTC_TIMESTAMP(6)-INTERVAL 3 MINUTE,
                    updated_at=UTC_TIMESTAMP(6)-INTERVAL 2 MINUTE,lease_expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 MINUTE
                WHERE node_id='standin'
                """);
        String path = start(language("LANGUAGE_ONLINE", "cpp", 60), "judge_nodes", "condition_wait");
        waiting(path);
        registry.heartbeat(new Heartbeat("standin", session));
        finished(path, "SUCCEEDED");
        assertThat(model.requests).hasSize(3);
    }

    @Test
    void releaseWakesAnotherLanguageOnTheSameNodeWithoutReservingCapacity() throws Exception {
        register(31555, List.of("java", "cpp"));
        try (var first = router.acquire("cpp", FORMAL)) {
            String path;
            try (var second = router.acquire("cpp", FORMAL)) {
                assertThat(first).isNotNull();
                assertThat(second).isNotNull();
                assertThat(router.canDispatch("java", FORMAL)).isFalse();
                path = start(language("LANGUAGE_AVAILABLE", "java", 60), "judge_nodes", "condition_wait");
                waiting(path);
            }
            assertThat(finished(path, "SUCCEEDED").path("summary").asString()).contains("AVAILABLE");
            assertThat(router.canDispatch("java", FORMAL)).isTrue();
            assertThat(model.requests).hasSize(3);
        }
    }

    @Test
    void cooldownEndHasItsOwnWakeupWithoutANewRegistration() throws Exception {
        register(31555);
        jdbc.update("UPDATE judge_node SET cooldown_until=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 3 SECOND)");
        String path = start(language("LANGUAGE_AVAILABLE", "cpp", 60), "language_list", "condition_wait");
        waiting(path);
        finished(path, "SUCCEEDED");
        assertThat(model.requests).hasSize(3);
    }

    @Test
    void deadlineReturnsTimeoutWithoutAConfirmation() throws Exception {
        register(31555);
        String path = start(language("LANGUAGE_ONLINE", "java", 1), "language_list", "condition_wait");
        assertThat(finished(path, "FAILED").path("summary").asString()).contains("超时");
        assertThat(data(path).at("/conversation/lastMessage").asString())
                .contains("超时")
                .doesNotContain("已收到检查结果");
        assertThat(model.requests).hasSize(3);
    }

    @Test
    void stopInvalidatesTheIndexAndLateSignals() throws Exception {
        register(31555);
        String path = start(language("LANGUAGE_ONLINE", "java", 60), "language_list", "condition_wait");
        var active = waiting(path);
        admin.post(path + "/runs/" + active.at("/runs/0/id").asString() + "/stop", null, 204);
        register(31555, List.of("java"));
        assertThat(runtime.recover(active.at("/actions/0/id").asString(), 1)).isNull();
        finished(path, "CANCELLED");
        assertThat(model.requests).hasSize(2);
    }

    @Test
    void losingTheUnderlyingGrantDisarmsTheWaitEvenIfConditionWaitIsStillGranted() throws Exception {
        register(31555);
        var path = start(language("LANGUAGE_ONLINE", "java", 60), "language_list", "condition_wait");
        var active = waiting(path);
        var bot = active.at("/conversation/botId").asString();
        var update = config("condition_wait");
        update.put("version", 0);
        admin.request("PUT", BOTS + "/" + bot, update, 200);
        finished(path, "CANCELLED");
        register(31555, List.of("java"));
        assertThat(runtime.recover(active.at("/actions/0/id").asString(), 1)).isNull();
        assertThat(model.requests).hasSize(2);
    }

    @Test
    void toolDoesNotExtendNodePermission() throws Exception {
        register(31555);
        String path = start(language("LANGUAGE_ONLINE", "cpp", 60), "condition_wait");
        assertThat(finished(path, "FAILED").path("summary").asString()).contains("权限");
    }

    private String addJob(String problem, String kind, String status) {
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO problem_authoring_job(id,problem_id,request_digest,snapshot_digest,row_version,kind,
                    status,stage,attempt,input_json,created_at,updated_at)
                VALUES (UUID_TO_BIN(?),UUID_TO_BIN(?),SHA2(?,256),REPEAT('a',64),0,?,?,'QUEUED',1,
                    JSON_OBJECT('source','private-body'),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
                """, id, problem, id, kind, status);
        return id;
    }

    @Test
    void jobCancellationResumesWithActualStatusOnly() throws Exception {
        String problem = draft(admin, "wait-build").substring(ROOT.length() + 1);
        var id = addJob(problem, "BUILD", "QUEUED");
        var path = start(job("BUILD_FINISHED", problem, id), "authoring_result", "condition_wait");
        waiting(path);
        jobs.cancel(problem, id, admin.id);
        assertThat(finished(path, "SUCCEEDED").path("summary").asString()).contains("CANCELLED");
        assertThat(model.requests).hasSize(3);
        assertThat(model.requests.toString()).doesNotContain("private-body");
    }

    @Test
    void recoveryRechecksVerificationVisibilityBeforeDisclosingStatus() throws Exception {
        String api = readySum("wait-private");
        var id = addJob(api.substring(ROOT.length() + 1), "VERIFY", "QUEUED");
        var path = start(
                job("VERIFICATION_FINISHED", api.substring(ROOT.length() + 1), id),
                "testdata_verify",
                "condition_wait");
        var step = waiting(path).at("/actions/0/id").asString();
        admin.post(
                api + "/publish",
                java.util.Map.of("rowVersion", data(api).path("rowVersion").asLong()),
                200);
        jdbc.update("UPDATE problem_authoring_job SET status='SUCCEEDED' WHERE id=UUID_TO_BIN(?)", id);
        assertThat(runtime.recover(step, 1)).isNull();
        assertThat(finished(path, "FAILED").path("summary").asString()).doesNotContain("SUCCEEDED");
        assertThat(model.requests.toString()).doesNotContain("private-body");
    }

    @Test
    void completedVerificationIsAvailableImmediatelyAndNeverReadsTheSource() throws Exception {
        String problem = draft(admin, "wait-verify").substring(ROOT.length() + 1);
        var id = addJob(problem, "VERIFY", "FAILED");
        var path = start(job("VERIFICATION_FINISHED", problem, id), "testdata_verify", "condition_wait");
        assertThat(finished(path, "SUCCEEDED").path("summary").asString()).contains("FAILED");
        assertThat(model.requests.toString()).doesNotContain("private-body");
    }
}
