package com.cherryoj.server;

import static org.assertj.core.api.Assertions.*;

import com.cherryoj.agent.AgentException;
import com.cherryoj.agent.AgentService;
import com.cherryoj.agent.EnvironmentResources;
import com.cherryoj.agent.EnvironmentResources.Query;
import com.cherryoj.agent.Tools.Scope;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;

@TestPropertySource(properties = "cherry.agent.sandbox-enabled=true")
class AgentResourcesHttpTests extends AgentBrowserHttpTest {
    @Autowired
    EnvironmentResources resources;

    @Autowired
    AgentService agents;

    private Scope granted(String autonomy, String... grants) throws Exception {
        var tools = new ArrayList<>(List.of(
                "resource_list", "resource_inspect", "resource_relations", "resource_compare", "environment_changes"));
        tools.addAll(List.of(grants));
        var request = config(tools.toArray(String[]::new));
        request.put("autonomy", autonomy);
        var id = admin.post(BOTS, request, 200).at("/data/id").asString();
        var bot = agents.bots(admin.id).stream()
                .filter(row -> row.id().equals(id))
                .findFirst()
                .orElseThrow();
        return new Scope(admin.id, bot, null);
    }

    private Query inspect(String type, String id, String problem) {
        return new Query("resource_inspect", type, id, problem, null, null, 0, 10);
    }

    private JsonNode first(Scope scope, Query q) {
        var page = resources.read(scope, q);
        assertThat(page.version()).isNotBlank();
        return page.items().getFirst();
    }

    @Test
    void discoveryRequiresBothGrantsAndPrivateDirectoryNeverReturnsPrivateTitlesOrSource() throws Exception {
        var id = coreFixture("not-public-name", 31555);
        var limited = granted("ADVISOR", "problem_search", "testdata_verify");
        var list = new Query("resource_list", "PROBLEM", null, null, "PRIVATE", null, 0, 1);
        assertThatThrownBy(() -> resources.read(limited, list)).isInstanceOf(AgentException.class);
        assertThatThrownBy(() -> resources.read(limited, inspect("PROBLEM", id, null)))
                .isInstanceOf(AgentException.class);
        assertThatThrownBy(() -> resources.read(limited, inspect("VERIFICATION_PROGRAM", "ORACLE", id)))
                .isInstanceOf(AgentException.class)
                .hasMessageContaining("testdata_verify");

        var inspectOnly = granted("ADVISOR", "problem_read");
        var relations = new Query("resource_relations", "PROBLEM", id, null, null, null, 0, 10);
        assertThat(resources.read(inspectOnly, relations).items()).isEmpty();
        var comparison = new Query(
                "resource_compare",
                "PROBLEM",
                id,
                null,
                null,
                draft(admin, "other-private-name").substring(ROOT.length() + 1),
                0,
                10);
        assertThatThrownBy(() -> resources.read(limited, comparison)).isInstanceOf(AgentException.class);
        var compared = first(inspectOnly, comparison);
        assertThat(compared.toString())
                .contains("changedFields", "codeMode", "CORE", "ACM")
                .doesNotContain(
                        "not-public-name", "other-private-name", "private-driver", "A + B", "title", "Markdown");
        var hiddenData = new Query("resource_compare", "TEST_DATA", "one", id, null, "missing", 0, 10);
        assertThatThrownBy(() -> resources.read(inspectOnly, hiddenData))
                .isInstanceOf(AgentException.class)
                .hasMessageContaining("testdata_list");
        var scope = granted(
                "COPILOT",
                "problem_search",
                "problem_read",
                "testdata_list",
                "language_list",
                "problem_limits",
                "judge_nodes");
        var entry = first(scope, list);
        assertThat(entry.has("title")).isFalse();
        assertThat(entry.has("slug")).isFalse();
        var item = first(scope, inspect("PROBLEM", id, null));
        assertThat(item.toString())
                .contains("PRIVATE", "cpp", "CORE")
                .doesNotContain("not-public-name", "private-driver", "skips-empty", "42 36", "title", "Markdown");
        assertThat(resources.read(scope, relations).items().toString())
                .contains("TEST_DATA", "LIMIT", "LANGUAGE")
                .doesNotContain("VERIFICATION", "BUILD", "SUBMISSION_STATS");
        var sample = first(scope, inspect("TEST_DATA", "one", id));
        assertThat(sample.path("ordinal").asInt()).isOne();
        assertThat(sample.toString()).doesNotContain("42 36", "output", "input");
        var diff = first(scope, new Query("resource_compare", "LIMIT", "cpp", id, null, "c", 0, 10));
        assertThat(diff.at("/left/id").asString()).isEqualTo("cpp");
        assertThat(diff.at("/right/id").asString()).isEqualTo("c");
        assertThat(diff.path("changedFields").isArray()).isTrue();
        assertThat(first(scope, inspect("LANGUAGE", "cpp", null))
                        .path("formalDispatchable")
                        .asBoolean())
                .isTrue();
        assertThat(first(scope, inspect("NODE", "standin", null)).toString())
                .contains("cpp")
                .doesNotContain("127.0.0.1", "sessionId", "endpoint");
        assertThat(resources
                        .read(scope, new Query("resource_relations", "LANGUAGE", "cpp", null, null, null, 0, 10))
                        .items()
                        .toString())
                .contains("standin");
    }

    @Test
    void childCannotWriteOutsideTheRootTargetAfterItWasBound() throws Exception {
        var target = draft(admin, "root-target");
        var other = draft(admin, "unrelated");
        var id = target.substring(ROOT.length() + 1);
        var otherId = other.substring(ROOT.length() + 1);
        var scope = granted("AUTONOMOUS", "problem_check", "problem_update", "task_create");
        var path = CHATS + "/" + scope.bot().conversationId();
        model.answer("", call("work_start", JSON.readTree("""
            {"objective":"核对并修改草稿","plan":"先核对草稿。","delivery":"DRAFT","publishOnly":false,"languageIds":null}
            """)));
        model.answer("", call("problem_check", Map.of("problemId", id)));
        model.answer("", call("task_create", Map.of("objective", "修改草稿标题")));
        model.answer("", call("problem_update", Map.of("problemId", otherId, "draft", "{\"title\":\"越界修改\"}")));
        model.answer("", call("problem_update", Map.of("problemId", id, "draft", "{\"title\":\"目标修改\"}")));
        model.answer("已修改目标。");
        model.answer("已完成。");
        send(path, "请核对这份草稿，分配子任务修改标题");
        var state = done(path);
        var child = state.at("/runs/0");
        assertThat(child.path("parentId")).isEqualTo(state.at("/runs/1/id"));
        assertThat(state.at("/runs/1/workspace/problemId").asString()).isEqualTo(id);
        assertThat(state.path("actions")
                        .valueStream()
                        .filter(action -> child.path("id").equals(action.path("runId")))
                        .map(action -> action.path("status").asString()))
                .containsExactlyInAnyOrder("FAILED", "SUCCEEDED");
        assertThat(data(other).path("title").asString()).isEqualTo("A + B");
        assertThat(data(target).path("title").asString()).isEqualTo("目标修改");
    }

    @Test
    void operationsWorkDoesNotInheritAuthoringInstructionsFromTheBotToolbox() throws Exception {
        var scope = granted("AUTONOMOUS", "task_overview", "problem_create", "testdata_verify");
        var path = CHATS + "/" + scope.bot().conversationId();
        model.answer("", call("work_start", JSON.readTree("""
            {"objective":"查看队列","plan":"我先看一下队列。","delivery":"GENERAL","publishOnly":false,"languageIds":null}
            """)));
        model.answer("", call("task_overview", Map.of()));
        model.answer("已经核对。");
        send(path, "查看任务积压");
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        var requests = model.requests.stream().toList();
        assertThat(requests).hasSize(3);
        for (var request : requests.subList(1, 3)) {
            assertThat(request.required("instructions").asString())
                    .contains("receipt")
                    .doesNotContain("评测驱动", "problem_create", "testdata_verify", "ORACLE", "语言配置");
            var record = facts(request);
            assertThat(record.at("/workspace/delivery").asString()).isEqualTo("GENERAL");
            assertThat(record.has("authoredHere")).isFalse();
            assertThat(record.has("ownExampleChecks")).isFalse();
        }
    }

    @Test
    void modelEnvelopePagesAndReportsObservedCountsWithoutAnyUserContent() throws Exception {
        var scope = granted("ADVISOR", "problem_search", "problem_read", "task_overview", "submission_statistics");
        var path = CHATS + "/" + scope.bot().conversationId();
        for (int i = 0; i < 11; i++) draft(admin, "redacted-draft-" + i);
        var args = JSON.createObjectNode()
                .put("type", "PROBLEM")
                .put("query", "PRIVATE")
                .putNull("id")
                .putNull("problemId")
                .putNull("compareId")
                .put("offset", 0);
        model.answer("", call("resource_list", args));
        model.answer("", call("resource_list", args.put("offset", 10)));
        model.answer(
                "",
                call("resource_list", args.put("type", "QUEUE").putNull("query").put("offset", 0)));
        model.answer("已获取目录和任务统计");
        send(path, "查看私有题目录的前两页和任务积压");
        var actions = done(path).required("actions");
        assertThat(actions).hasSize(3);
        var pages = new ArrayList<JsonNode>();
        for (var action : actions) {
            assertThat(action.required("status").asString())
                    .as(action.toString())
                    .isEqualTo("SUCCEEDED");
            var details = data(path + "/actions/" + action.required("id").asString());
            pages.add(JSON.readTree(details.required("result").asString()));
        }
        var queue = pages.get(0).at("/items/0");
        assertThat(queue.toString()).contains("agent", "judge", "authoring");
        var first = pages.get(2);
        assertThat(first.path("completeness").asString()).isEqualTo("PARTIAL");
        assertThat(first.path("nextOffset").asInt()).isEqualTo(10);
        assertThat(first.path("items")).hasSize(10);
        assertThat(first.path("observedAt").asString()).isNotBlank();
        assertThat(pages.get(1).path("offset").asInt()).isEqualTo(10);
        assertThat(first.toString())
                .doesNotContain(pages.get(1).at("/items/0/id").asString());
        assertThat(model.requests.toString()).doesNotContain("redacted-draft-", "A + B");
        var changes = new Query("environment_changes", "SUBMISSION_STATS", null, null, "1h", null, 0, 10);
        var intervals = resources.read(scope, changes).items();
        assertThat(intervals).hasSize(2);
        assertThat(intervals.getFirst().required("since"))
                .isEqualTo(intervals.getLast().required("before"));
        var problem = first.at("/items/0/id").asString();
        assertThatThrownBy(() -> resources.read(scope, inspect("SUBMISSION_STATS", problem, problem)))
                .isInstanceOf(AgentException.class)
                .hasMessageContaining("problem_statistics");
        var compare = new Query(
                "resource_compare",
                "SUBMISSION_STATS",
                problem,
                null,
                "7d",
                first.at("/items/1/id").asString(),
                0,
                10);
        assertThatThrownBy(() -> resources.read(scope, compare))
                .isInstanceOf(AgentException.class)
                .hasMessageContaining("problem_statistics");
        var compared = first(granted("ADVISOR", "problem_statistics"), compare);
        assertThat(compared.at("/left/since")).isEqualTo(compared.at("/right/since"));
        assertThat(compared.at("/left/before")).isEqualTo(compared.at("/right/before"));
    }

    @Test
    void candidateAndVerificationHistoryExposeOnlySafeSummariesWithVersionFreshness() throws Exception {
        var target = draft(admin, "resource-report");
        String problem = target.substring(ROOT.length() + 1);
        var scope = granted("COPILOT", "testdata_verify", "authoring_result");
        var jobs = target + "/authoring/jobs";
        var plan = JSON.readTree("""
            {"kind":"BUILD","rowVersion":0,"input":{"mode":"ANSWERS_ONLY","languageId":"cpp","referenceSource":"reference-secret",
            "limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000},
            "cases":[{"name":"sample","input":"2 3\\n"},{"name":"negative","input":"-3 -2\\n"}]}}
            """);
        var id = admin.post(jobs, plan, 202).at("/data/job/id").asString();
        expect(jobs + "/" + id, "/job/status", "SUCCEEDED");
        var build = first(scope, inspect("BUILD", id, problem));
        assertThat(build.toString()).contains(DIGEST, "ANSWERS_ONLY").doesNotContain("reference-secret", "negative");
        var history = new Query("environment_changes", "BUILD", null, problem, null, null, 0, 10);
        assertThat(first(scope, history).path("id").asString()).isEqualTo(id);
        var base = target + "/test-data/verification";
        admin.request("PUT", base + "/programs/ORACLE", Map.of("version", 0, "source", "private-oracle-code"), 200);
        var program = first(scope, inspect("VERIFICATION_PROGRAM", "ORACLE", problem));
        assertThat(program.toString()).contains("ORACLE").doesNotContain("private-oracle-code");
        var judge = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        judge.createContext("/judge", exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                var bytes = JSON.writeValueAsBytes(JSON.readTree("""
                    {"verdict":"WA","testcaseResults":[{"idx":1,"verdict":"WA","output":{"excerpt":"private-output","bytes":14}}]}
                    """));
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        judge.start();
        try {
            register(judge.getAddress().getPort());
            var request = Map.of(
                    "clientRequestId",
                    UUID.randomUUID(),
                    "kind",
                    "ORACLE",
                    "version",
                    1,
                    "candidateJobId",
                    id,
                    "testDataDigest",
                    DIGEST,
                    "names",
                    List.of("negative"));
            var report = admin.post(base + "/runs", request, 202).at("/data/id").asString();
            var raw = expect(base + "/runs/" + report, "/run/status", "FAILED");
            assertThat(raw.at("/points/0/actual").asString()).isEqualTo("private-output");
            var query = inspect("VERIFICATION_REPORT", report, problem);
            var summary = first(scope, query);
            assertThat(summary.at("/verdictCounts/MISMATCH").asInt()).isOne();
            assertThat(summary.toString())
                    .contains(id)
                    .doesNotContain("private-output", "private-oracle-code", "negative", "expected", "actual");
            var restricted = granted("COPILOT", "testdata_verify");
            var filtered = first(restricted, query);
            assertThat(filtered.has("candidateJobId")).isFalse();
            assertThat(filtered.has("testDataDigest")).isFalse();
            var previous = new Query("environment_changes", "VERIFICATION_REPORT", null, problem, null, null, 0, 10);
            assertThat(resources.read(scope, previous).stale()).isFalse();
            admin.request(
                    "PUT", base + "/programs/ORACLE", Map.of("version", 1, "source", "second-private-oracle"), 200);
            assertThat(resources.read(scope, previous).stale()).isTrue();
            assertThat(resources.read(scope, query).stale()).isTrue();
        } finally {
            judge.stop(0);
        }
    }
}
