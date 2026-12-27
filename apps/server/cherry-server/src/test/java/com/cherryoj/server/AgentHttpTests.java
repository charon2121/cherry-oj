package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.agent.AgentConnections;
import com.cherryoj.agent.AgentDtos.ConfigUpdate;
import com.cherryoj.agent.AgentException;
import com.cherryoj.agent.model.AgentModel.Call;
import com.cherryoj.agent.model.LocalResponses;
import com.cherryoj.server.nodes.NodeRegistered;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.*;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@TestPropertySource(
        properties = {"cherry.agent.sandbox-enabled=true", "cherry.browser.login-rate-limit-per-minute=100"})
class AgentHttpTests extends TaskBrowserHttpTest {
    @TestConfiguration(proxyBeanMethods = false)
    static class Fixture {
        @Bean
        @Primary
        LocalResponses localResponses(ObjectMapper json) throws IOException {
            return new LocalResponses(json);
        }
    }

    private static final String BASE = "/api/admin/agent";
    private static final String CONFIG = BASE + "/config";
    private static final String ENDPOINT = "https://model.example.com/v1";
    private static final String KEY = "fixture-" + UUID.randomUUID();
    private static final String BOTS = BASE + "/bots";
    private static final String CHATS = BASE + "/conversations";
    private static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    LocalResponses model;

    private Browser admin;

    @BeforeEach
    void connect() throws Exception {
        model.reset();
        admin = administrator();
        admin.expected = admin.id;
        long version = data(CONFIG).required("version").asLong();
        admin.request("PUT", CONFIG, connection(ENDPOINT, "local-responses", KEY, version), 200);
    }

    private Map<String, Object> connection(String url, String name, String key, long version) {
        return Map.of("baseUrl", url, "model", name, "apiKey", key, "version", version);
    }

    private Map<String, Object> config(String... tools) {
        var result = new HashMap<String, Object>(Map.of(
                "name",
                "出题助手",
                "avatar",
                "BOOK",
                "instructions",
                "先检查约束",
                "tools",
                List.of(tools),
                "memoryEnabled",
                true,
                "maxSteps",
                10,
                "tokenBudget",
                100000));
        result.put("avatarFileId", null);
        return result;
    }

    private String bot(String... tools) throws Exception {
        return admin.post(BOTS, config(tools), 200).at("/data/id").asString();
    }

    private String chat(String bot) throws Exception {
        return CHATS + "/"
                + data(BOTS)
                        .path("items")
                        .valueStream()
                        .filter(item -> bot.equals(item.path("id").asString()))
                        .findFirst()
                        .orElseThrow()
                        .required("conversationId")
                        .asString();
    }

    private JsonNode send(String path, String text) throws Exception {
        return admin.post(path + "/messages", Map.of("text", text, "clientMessageId", UUID.randomUUID()), 202)
                .path("data");
    }

    private JsonNode data(String path) throws Exception {
        return admin.get(path, 200).path("data");
    }

    private JsonNode expect(String path, String pointer, String value) {
        return await().atMost(WAIT)
                .until(() -> data(path), item -> value.equals(item.at(pointer).asString("")));
    }

    private JsonNode done(String path) {
        return expect(path, "/conversation/active", "false");
    }

    private Call call(String name, Object args) {
        return new Call(name, JSON.writeValueAsString(args));
    }

    private JsonNode pending(String path) {
        return expect(path, "/actions/0/status", "PENDING").at("/actions/0");
    }

    private void decide(String path, JsonNode action, boolean approve, int expected) throws Exception {
        admin.post(
                path + "/actions/" + action.get("id").asString() + "/decision",
                Map.of("digest", action.get("digest").asString(), "approve", approve),
                expected);
    }

    @Test
    void connectionIsWriteOnlyAndSharedAcrossMyBotsWithoutRestart() throws Exception {
        var current = data(CONFIG);
        assertThat(current.required("tasksEnabled").asBoolean()).isTrue();
        assertThat(current.required("hasApiKey").asBoolean()).isTrue();
        assertThat(current.required("enabled").asBoolean()).isTrue();
        assertThat(current.toString()).doesNotContain(KEY, "apiKey", "encryptedKey");
        var version = current.required("version").asLong();
        var first = chat(bot());
        var second = chat(bot());
        var query = "SELECT encrypted_key FROM agent_connection WHERE owner_id=?";
        byte[] before = jdbc.queryForObject(query, byte[].class, admin.id);
        assertThat(before).isNotNull();
        assertThat(new String(before, java.nio.charset.StandardCharsets.ISO_8859_1))
                .doesNotContain(KEY);
        var changed = admin.request("PUT", CONFIG, connection(ENDPOINT + "/responses/", "next", "", version), 200)
                .required("data");
        assertThat(changed.required("baseUrl").asString()).isEqualTo(ENDPOINT);
        assertThat(changed.toString()).doesNotContain(KEY, "apiKey");
        assertThat(changed.required("version").asLong()).isEqualTo(version + 1);
        assertThat(jdbc.queryForObject(query, byte[].class, admin.id)).isEqualTo(before);
        model.answer("第一条");
        send(first, "第一位助手");
        done(first);
        String newKey = "replacement-" + UUID.randomUUID();
        admin.request("PUT", CONFIG, connection(ENDPOINT, "rotated", newKey, version + 1), 200);
        model.answer("第二条");
        send(second, "第二位助手");
        done(second);
        assertThat(model.addresses).containsExactly(ENDPOINT, ENDPOINT);
        assertThat(model.authorizations).containsExactly("Bearer " + KEY, "Bearer " + newKey);
        assertThat(model.requests)
                .extracting(r -> r.required("model").asString())
                .containsExactly("next", "rotated");
        assertThat(model.requests.toString()).doesNotContain(KEY, newKey);
        assertThat(data(second).toString()).doesNotContain(KEY, newKey);
    }

    @Test
    void rejectsInvalidStaleAndUnboundKeysAndDoesNotResurrectDeletedSettings() throws Exception {
        var previous = data(CONFIG);
        long version = previous.required("version").asLong();
        var body = connection(ENDPOINT, "fixture", KEY, version);
        admin.expected = UUID.randomUUID().toString();
        admin.request("PUT", CONFIG, body, 409);
        admin.expected = admin.id;
        admin.request("PUT", CONFIG, Map.of("model", "model", "apiKey", KEY, "baseUrl", ENDPOINT), 400);
        admin.request("PUT", CONFIG, connection("https://127.0.0.1/v1", "model", KEY, version), 422);
        admin.request("PUT", CONFIG, connection(ENDPOINT + "/different", "model", "", version), 422);
        admin.request("PUT", CONFIG, connection(ENDPOINT, "model", KEY + "\r\n", version), 422);
        admin.request("PUT", CONFIG, connection(ENDPOINT, " ", KEY, version), 422);
        admin.request("DELETE", CONFIG + "?version=" + (version - 1), null, 409);
        assertThat(data(CONFIG)).isEqualTo(previous);
        var path = chat(bot());
        admin.request("DELETE", CONFIG + "?version=" + version, null, 204);
        var cleared = data(CONFIG);
        assertThat(cleared.required("enabled").asBoolean()).isFalse();
        assertThat(cleared.required("hasApiKey").asBoolean()).isFalse();
        assertThat(cleared.required("model").isNull()).isTrue();
        assertThat(cleared.required("baseUrl").isNull()).isTrue();
        assertThat(cleared.required("version").asLong()).isEqualTo(version + 1);
        assertThat(jdbc.queryForObject(
                        "SELECT encrypted_key FROM agent_connection WHERE owner_id=?", byte[].class, admin.id))
                .isNull();
        admin.request("PUT", CONFIG, body, 409);
        admin.request("PUT", CONFIG, connection(ENDPOINT, "fixture", "", version + 1), 422);
        admin.post(path + "/messages", Map.of("text", "不会发出", "clientMessageId", UUID.randomUUID()), 503);
        assertThat(model.requests).isEmpty();
        admin.token = null;
        admin.request("PUT", CONFIG, body, 403);
        admin.request("DELETE", CONFIG + "?version=" + (version + 1), null, 403);
    }

    @Test
    void unreadableKeyCannotBeReusedAndOwnerCanReplaceIt() throws Exception {
        var path = chat(bot());
        jdbc.update("UPDATE agent_connection SET encrypted_key=RANDOM_BYTES(50) WHERE owner_id=?", admin.id);
        var broken = data(CONFIG);
        assertThat(broken.required("hasApiKey").asBoolean()).isTrue();
        assertThat(broken.required("enabled").asBoolean()).isFalse();
        admin.post(path + "/messages", Map.of("text", "不会发出", "clientMessageId", UUID.randomUUID()), 503);
        long version = broken.required("version").asLong();
        admin.request("PUT", CONFIG, connection(ENDPOINT, "fixture", "", version), 422);
        admin.request("PUT", CONFIG, connection(ENDPOINT, "fixture", KEY, version), 200);
        assertThat(data(CONFIG).required("enabled").asBoolean()).isTrue();
        assertThat(model.requests).isEmpty();
    }

    @Test
    void concurrentEditsOfOneVersionHaveOneWinner(@Autowired AgentConnections connections) throws Exception {
        long version = data(CONFIG).required("version").asLong();
        var gate = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var attempts = List.of("first", "second").stream()
                    .map(name -> pool.submit(() -> {
                        gate.await();
                        try {
                            connections.save(admin.id, new ConfigUpdate(ENDPOINT, name, "", version));
                            return name;
                        } catch (AgentException failed) {
                            assertThat(failed.code()).isEqualTo("AGENT_CHANGED");
                            return "conflict";
                        }
                    }))
                    .toList();
            gate.countDown();
            String one = attempts.getFirst().get(5, TimeUnit.SECONDS);
            String two = attempts.getLast().get(5, TimeUnit.SECONDS);
            var latest = data(CONFIG);
            assertThat(List.of(one, two))
                    .containsExactlyInAnyOrder(
                            "conflict", latest.required("model").asString());
            assertThat(latest.required("version").asLong()).isEqualTo(version + 1);
        }
    }

    @Test
    void onlyEndpointChangeOrRemovalStopsExistingWorkAcrossAllMyBots() throws Exception {
        var first = chat(bot("memory_save"));
        var second = chat(bot());
        var subscription = JSON.createObjectNode()
                .put("kind", "NODE_REGISTERED")
                .put("instruction", "查看节点")
                .putNull("dueAt");
        admin.post(first + "/triggers", subscription, 200);
        admin.post(
                second + "/triggers",
                Map.of(
                        "kind",
                        "ONCE",
                        "instruction",
                        "提醒",
                        "dueAt",
                        Instant.now().plusSeconds(7200).toString()),
                200);
        model.answer("", call("memory_save", Map.of("text", "旧计划")));
        send(first, "等我批准");
        var approval = pending(first);
        var gate = model.pause("处理中");
        try {
            send(second, "继续处理");
            await().atMost(WAIT).until(() -> model.requests.size() == 2);
            long version = data(CONFIG).required("version").asLong();
            admin.request("PUT", CONFIG, connection(ENDPOINT, "other", KEY, version), 200);
            assertThat(data(first).path("triggers")).hasSize(1);
            assertThat(data(first).at("/actions/0/status").asString()).isEqualTo("PENDING");
            assertThat(data(second).at("/runs/0/status").asString()).isEqualTo("RUNNING");
            String next = "https://new.example.com/openai/v1";
            admin.request("PUT", CONFIG, connection(next, "other", KEY, version + 1), 200);
            for (var path : List.of(first, second)) {
                var state = done(path);
                assertThat(state.path("triggers")).isEmpty();
                assertThat(state.at("/runs/0/status").asString()).isEqualTo("CANCELLED");
                assertThat(state.at("/messages/0/role").asString()).isEqualTo("USER");
            }
            decide(first, approval, true, 409);
            assertThat(model.addresses).containsExactly(ENDPOINT, ENDPOINT);
            admin.post(first + "/triggers", subscription, 200);
            model.answer("收到");
            send(first, "新消息");
            var finished = done(first);
            assertThat(model.addresses).containsExactly(ENDPOINT, ENDPOINT, next);
            admin.request("DELETE", CONFIG + "?version=" + (version + 2), null, 204);
            assertThat(data(first).path("triggers")).isEmpty();
            assertThat(data(first).path("messages")).isEqualTo(finished.path("messages"));
        } finally {
            gate.countDown();
        }
    }

    @Test
    void identityAndIdempotency() throws Exception {
        String path = chat(bot());
        new Browser().get(BASE + "/config", 401);
        admin.expected = null;
        admin.get(path, 400);
        admin.expected = UUID.randomUUID().toString();
        admin.get(path, 409);
        admin.expected = admin.id;
        admin.repeatIdentity = true;
        admin.get(path, 400);
        admin.repeatIdentity = false;
        var key = UUID.randomUUID();
        admin.post(path + "/messages", Map.of("clientMessageId", key, "text", "未知分类", "intent", "OTHER"), 400);
        model.answer("收到");
        var body = Map.of("clientMessageId", key, "text", "一条没有意图字段的消息");
        var message = admin.post(path + "/messages", body, 202).path("data");
        assertThat(admin.post(path + "/messages", body, 202).path("data")).isEqualTo(message);
        admin.post(path + "/messages", Map.of("clientMessageId", key, "text", "修改过"), 409);
        var state = done(path);
        assertThat(state.at("/messages/1/text").asString()).isEqualTo("收到");
        assertThat(model.requests).hasSize(1);
        assertThat(data(path + "?before=2").path("messages")).hasSize(1);
        admin.token = null;
        admin.post(path + "/messages", body, 403);
    }

    private BufferedReader events(Browser viewer) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + BASE + "/events"))
                .timeout(Duration.ofSeconds(10))
                .header("Cookie", viewer.cookie)
                .header("X-Expected-User-Id", viewer.id)
                .header("Accept", "text/event-stream")
                .GET()
                .build();
        var response = CLIENT.send(request, HttpResponse.BodyHandlers.ofInputStream());
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("cache-control")).contains("no-store");
        var stream =
                new BufferedReader(new InputStreamReader(response.body(), java.nio.charset.StandardCharsets.UTF_8));
        assertThat(stream.readLine()).startsWith(":connected");
        return stream;
    }

    private JsonNode event(BufferedReader stream) throws Exception {
        var line = CompletableFuture.supplyAsync(() -> stream.lines()
                        .filter(value -> value.startsWith("data:"))
                        .findFirst()
                        .orElseThrow())
                .get(5, TimeUnit.SECONDS);
        var event = JSON.readTree(line.substring(5));
        assertThat(event.propertyNames()).containsExactlyInAnyOrder("type", "conversationId", "revision");
        assertThat(event.required("type").asString()).isEqualTo("CHANGE");
        return event;
    }

    @Test
    void sendWhileGeneratingAndReceiveOnlyCommittedChangesForAllContacts() throws Exception {
        String path = chat(bot("memory_save"));
        var gate = model.pause("先按旧要求", call("memory_save", Map.of("text", "过时的记忆")));
        model.answer("两条一起处理");
        try (var stream = events(admin)) {
            send(path, "准备一个计划");
            await().atMost(WAIT).until(() -> model.requests.size() == 1);
            send(path, "再加一个要求");
            var state = data(path);
            assertThat(state.path("messages")).hasSize(2);
            assertThat(state.at("/conversation/active").asBoolean()).isTrue();
            assertThat(state.at("/conversation/unreadCount").asLong()).isZero();
            var second = chat(bot());
            var change = event(stream);
            assertThat(path).endsWith(change.required("conversationId").asString());
            while (path.endsWith(change.required("conversationId").asString())) change = event(stream);
            assertThat(second).endsWith(change.required("conversationId").asString());
        } finally {
            gate.countDown();
        }
        var detail = done(path);
        assertThat(detail.at("/messages/2/text").asString()).isEqualTo("两条一起处理");
        assertThat(detail.path("actions")).isEmpty();
        assertThat(model.requests).hasSize(2);
        assertThat(model.requests.stream().toList().getLast().toString()).contains("准备一个计划", "再加一个要求");
        try (var stream = events(admin)) {
            admin.request("PUT", path + "/read", Map.of("sequence", 3), 204);
            var change = event(stream);
            assertThat(path).endsWith(change.required("conversationId").asString());
            assertThat(change.required("revision").asLong())
                    .isEqualTo(detail.at("/conversation/revision").asLong() + 1);
        }
    }

    @Test
    void contactCreationPreviewAndReadCursorRemainConsistentAcrossTabs() throws Exception {
        var missingAvatar = config();
        missingAvatar.remove("avatarFileId");
        admin.post(BOTS, missingAvatar, 400);
        var profile = config();
        profile.put("avatar", "PENGUIN");
        var added = admin.post(BOTS, profile, 200).required("data");
        assertThat(added.path("avatar").asString()).isEqualTo("PENGUIN");
        String bot = added.required("id").asString();
        assertThat(added.required("avatarFileId").isNull()).isTrue();
        var id = added.required("conversationId");
        String path = CHATS + "/" + id.asString();
        assertThat(chat(bot)).isEqualTo(path);
        var empty = data(path).required("conversation");
        assertThat(empty.has("title")).isFalse();
        assertThat(empty.required("lastMessage").isNull()).isTrue();
        assertThat(empty.required("lastMessageAt").isNull()).isTrue();
        assertThat(empty.required("unreadCount").asLong()).isZero();
        String read = path + "/read";
        admin.request("PUT", read, Map.of(), 400);
        admin.request("PUT", read, Map.of("sequence", -1), 422);
        admin.request("PUT", read, Map.of("sequence", 0), 204);
        admin.request("PUT", read, Map.of("sequence", 1), 422);
        assertThat(data(path).required("conversation")).isEqualTo(empty);

        model.answer("之前的回复");
        send(path, "第一条");
        done(path);
        model.answer("🍒".repeat(101));
        send(path, "第二条");
        var detail = done(path);
        var preview = data(CHATS).at("/items/0");
        assertThat(preview).isEqualTo(detail.required("conversation"));
        assertThat(preview.required("lastMessage").asString()).isEqualTo("🍒".repeat(100));
        assertThat(preview.required("lastMessageAt")).isEqualTo(detail.at("/messages/3/createdAt"));
        assertThat(preview.required("unreadCount").asLong()).isEqualTo(2);

        var newer = chat(bot());
        admin.request("PUT", read, Map.of("sequence", 2), 204);
        var partial = data(path).required("conversation");
        assertThat(partial.required("unreadCount").asLong()).isOne();
        admin.request("PUT", read, Map.of("sequence", 2), 204);
        admin.request("PUT", read, Map.of("sequence", 1), 204);
        assertThat(data(path).required("conversation")).isEqualTo(partial);
        admin.request("PUT", read, Map.of("sequence", 4), 204);
        assertThat(data(path).at("/conversation/unreadCount").asLong()).isZero();
        assertThat(newer).endsWith(data(CHATS).at("/items/0/id").asString());
    }

    @Test
    void approvalIsBoundToActionAndCanBeRejected() throws Exception {
        String id = bot("memory_save", "artifact_create");
        String path = chat(id);
        String mem = BOTS + "/" + id + "/memories";
        model.answer("", call("memory_save", Map.of("text", "题目先给例子")));
        model.answer("已经保存");
        send(path, "记住我的偏好");
        var action = pending(path);
        var rename = config("artifact_create", "memory_save");
        rename.put("version", 0);
        rename.put("avatar", "TIGER");
        rename.put("name", "新昵称");
        try (var stream = events(admin)) {
            var renamed = admin.request("PUT", BOTS + "/" + id, rename, 200).required("data");
            assertThat(renamed.required("version").asLong()).isOne();
            assertThat(renamed.required("avatar").asString()).isEqualTo("TIGER");
            assertThat(data(BOTS).at("/items/0/avatar").asString()).isEqualTo("TIGER");
            assertThat(renamed.required("conversationId"))
                    .isEqualTo(event(stream).required("conversationId"));
            assertThat(data(path).at("/conversation/needsApproval").asBoolean()).isTrue();
            admin.request("PUT", BOTS + "/" + id, rename, 409);
        }
        String route = path + "/actions/" + action.get("id").asString();
        assertThat(data(route).get("arguments").asString()).contains("题目先给例子");
        admin.post(route + "/decision", Map.of("digest", "a".repeat(64), "approve", true), 409);
        assertThat(data(mem).path("items")).isEmpty();
        decide(path, action, true, 204);
        decide(path, action, true, 204);
        decide(path, action, false, 409);
        assertThat(done(path).at("/messages/1/text").asString()).isEqualTo("已经保存");
        assertThat(data(mem).path("items")).hasSize(1);
        model.answer("", call("memory_save", Map.of("text", "被拒绝的偏好")));
        model.answer("没有保存");
        send(path, "另一条偏好");
        decide(path, pending(path), false, 204);
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("REJECTED");
        assertThat(data(mem).path("items")).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void draftBuildAndApplicationAreThreeDistinctApprovals(boolean verify) throws Exception {
        String slug = verify ? "verified-sum" : "agent-sum";
        String path = chat(bot(
                "problem_create",
                "problem_update",
                "authoring_build",
                "testdata_apply",
                "authoring_compare",
                "problem_check"));
        var draft = Map.of(
                "slug",
                slug,
                "title",
                "A + B",
                "difficulty",
                "EASY",
                "statementMarkdown",
                "计算和",
                "inputDescriptionMarkdown",
                "两个整数",
                "outputDescriptionMarkdown",
                "一个整数",
                "samples",
                List.of(Map.of("ordinal", 1, "input", "2 3\n", "output", "5\n", "explanationMarkdown", "直接相加")));
        model.answer(
                "",
                call(
                        "problem_create",
                        Map.of("codeMode", "ACM", "languageId", "cpp", "draft", JSON.writeValueAsString(draft))));
        model.answer("已保存");
        send(path, "出一道加法题");
        JsonNode create = pending(path);
        String problems = "/api/admin/problems";
        assertThat(data(problems + "?q=" + slug).path("items")).isEmpty();
        decide(path, create, true, 204);
        var created = done(path).at("/actions/0");
        assertThat(created.path("status").asString()).isEqualTo("SUCCEEDED");
        String problem = created.required("problemId").asString();
        var target = problems + "/" + problem;
        assertThat(data(target).path("visibility").asString()).isEqualTo("PRIVATE");
        assertThat(data(target).path("statementMarkdown").asString()).isEqualTo("计算和");

        Object build = verify
                ? JSON.readTree("""
            {"generatorSource":"generated-generator","validatorSource":"generated-validator",
             "oracleSource":"generated-oracle","answerLanguageId":"cpp",
             "cases":[{"name":"sample","generatorInput":"2","oracle":true,"sampleOrdinal":1},
                      {"name":"negative","generatorInput":"-3","oracle":true}],
             "languages":[{"languageId":"cpp","limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000},
               "referenceSource":"fixed-test-source","wrongSolutions":[{"source":"wrong","witnessCaseName":"negative"}]}]}
            """)
                : Map.of(
                        "mode",
                        "ANSWERS_ONLY",
                        "referenceSource",
                        "fixed-test-source",
                        "languageId",
                        "cpp",
                        "limits",
                        Map.of("cpuNs", 1000, "memoryBytes", 1000, "clockNs", 1000),
                        "cases",
                        List.of(
                                Map.of("name", "sample", "input", "2 3\n"),
                                Map.of("name", "negative", "input", "-3 -2\n")));
        model.answer(
                "", call("authoring_build", Map.of("problemId", problem, "input", JSON.writeValueAsString(build))));
        model.answer(verify ? "已独立验题" : "仅生成答案，未独立验题");
        send(path, "生成测试数据");
        var execute = pending(path);
        assertThat(model.requests.stream().toList().getLast().toString()).contains(problem);
        assertThat(data(target + "/authoring/jobs").path("items")).isEmpty();
        decide(path, execute, true, 204);
        var built = done(path).at("/actions/0");
        assertThat(built.path("summary").asString()).contains(verify ? "独立验题通过" : "未独立验题");
        assertThat(data(target).path("testData").isNull()).isTrue();
        String job = built.required("jobId").asString();
        String candidate = verify ? VERIFIED_DIGEST : DIGEST;
        model.answer("", call("authoring_compare", Map.of("problemId", problem, "jobId", job)));
        model.answer(
                "",
                call(
                        "testdata_apply",
                        Map.of("problemId", problem, "jobId", job, "mode", "REPLACE", "testDataDigest", candidate)));
        model.answer("已应用");
        send(path, "核对并应用");
        var apply = pending(path);
        assertThat(model.requests.stream().toList().getLast().toString()).contains(job);
        var preview = data(path + "/actions/" + apply.get("id").asString());
        assertThat(preview.at("/action/problemId").asString()).isEqualTo(problem);
        assertThat(JSON.readTree(preview.get("baseline").asString())
                        .path("candidateCount")
                        .asInt())
                .isEqualTo(2);
        assertThat(JSON.readTree(preview.get("baseline").asString())
                        .get("verified")
                        .booleanValue())
                .isEqualTo(verify);
        assertThat(data(target).path("testData").isNull()).isTrue();
        decide(path, apply, true, 204);
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(data(target).at("/testData/digest").asString()).isEqualTo(candidate);
        assertThat(data(target).at("/testData/testcaseCount").asInt()).isEqualTo(2);
        assertThat(model.requests.toString()).doesNotContain("fixed-test-source", "-3 -2", "直接相加");

        model.answer("", call("problem_update", Map.of("problemId", problem, "draft", "{\"title\":\"新标题\"}")));
        model.answer("保留现在的标题");
        send(path, "换个标题");
        var update = pending(path);
        var patch = JSON.valueToTree(ProblemHttpTests.content(slug));
        ((tools.jackson.databind.node.ObjectNode) patch)
                .put("rowVersion", data(target).path("rowVersion").asLong());
        admin.patch(target, patch, 200);
        decide(path, update, true, 409);
        decide(path, update, false, 204);
        done(path);
        assertThat(data(target).path("title").asString()).isNotEqualTo("新标题");
    }

    @Test
    void queryToolsOnlyReturnSafeSummaries() throws Exception {
        var names = List.of(
                "system_health",
                "judge_nodes",
                "task_overview",
                "submission_statistics",
                "catalog_statistics",
                "problem_statistics",
                "problem_read",
                "problem_check");
        String path = chat(bot(names.toArray(String[]::new)));
        var target = "/api/admin/problems";
        var id = admin.post(
                        target,
                        Map.of(
                                "slug",
                                "private-ops",
                                "title",
                                "永不外发的标题",
                                "difficulty",
                                "MEDIUM",
                                "codeMode",
                                "ACM",
                                "languageId",
                                "cpp"),
                        201)
                .at("/data/id")
                .asString();
        jdbc.update(
                "INSERT INTO submission(id,user_id,problem_id,status,read_model,source,created_at) VALUES(?,?,?,'DONE',?,?,UTC_TIMESTAMP(6))",
                UUID.randomUUID().toString(),
                admin.id,
                id,
                "{\"verdict\":\"AC\",\"problemTitle\":\"私有标题\"}",
                "private-user-code");
        model.answer(
                "",
                names.stream()
                        .map(n -> call(n, n.startsWith("problem_") ? Map.of("problemId", id) : Map.of()))
                        .toArray(Call[]::new));
        model.answer("队列与活跃度已核对");
        send(path, "检查题库以及服务");
        var detail = done(path);
        assertThat(detail.path("actions")).hasSize(names.size());
        for (var step : detail.path("actions"))
            assertThat(step.path("status").asString()).as(step.toString()).isEqualTo("SUCCEEDED");
        assertThat(model.requests).hasSize(2);
        assertThat(model.requests.stream().toList().getLast().toString())
                .contains("outcomes", "AC", "withData")
                .doesNotContain("私有标题", "永不外发的标题", "private-user-code", "CHERRY_SESSION", TOKEN, admin.id);
    }

    @Test
    void deniedToolAndBudgetAreEnforcedByRuntime() throws Exception {
        var config = config("problem_read");
        config.put("maxSteps", 1);
        var id = admin.post(BOTS, config, 200).at("/data/id").asString();
        var path = chat(id);
        model.answer(
                "",
                call("memory_save", Map.of("text", "越权")),
                call("problem_read", Map.of("problemId", "bad")),
                call("shell_exec", Map.of("line", "no-op")));
        send(path, "提供没有授权的操作");
        var detail = done(path);
        assertThat(detail.path("actions")).hasSize(3);
        for (var step : detail.path("actions"))
            assertThat(step.path("status").asString()).isEqualTo("FAILED");
        assertThat(detail.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(detail.at("/messages/1/text").asString()).contains("上限");
        assertThat(data(BOTS + "/" + id + "/memories").path("items")).isEmpty();
        assertThat(model.requests).hasSize(1);
    }

    @Test
    void remindersSubscriptionsAndBotVersion(@Autowired ApplicationEventPublisher publisher) throws Exception {
        var id = bot();
        var path = chat(id);
        var once = Map.of(
                "kind",
                "ONCE",
                "instruction",
                "提醒检查节点",
                "dueAt",
                Instant.now().plusSeconds(2).toString());
        model.answer("到时间了");
        admin.post(path + "/triggers", once, 200);
        var subscription = JSON.createObjectNode()
                .put("kind", "NODE_REGISTERED")
                .put("instruction", "看看新节点")
                .putNull("dueAt");
        admin.post(path + "/triggers", subscription, 200);
        expect(path, "/messages/1/text", "到时间了");
        assertThat(data(path).path("triggers")).hasSize(1);
        model.answer("节点已登记");
        publisher.publishEvent(new NodeRegistered());
        publisher.publishEvent(new NodeRegistered());
        var result = done(path);
        assertThat(result.at("/messages/3/text").asString()).isEqualTo("节点已登记");
        assertThat(result.path("messages")).hasSize(4);
        var change = config();
        change.put("version", 0);
        assertThat(admin.request("PUT", BOTS + "/" + id, change, 200)
                        .at("/data/version")
                        .asLong())
                .isZero();
        assertThat(data(path).path("triggers")).hasSize(1);
        change.put("instructions", "先检查判题节点");
        admin.request("PUT", BOTS + "/" + id, change, 200);
        admin.request("PUT", BOTS + "/" + id, change, 409);
        assertThat(data(path).path("triggers")).isEmpty();
        publisher.publishEvent(new NodeRegistered());
        assertThat(data(path).path("runs")).hasSize(2);
    }

    @Test
    void childTasksAndAttachmentsRespectConversation() throws Exception {
        var id = bot("task_create", "artifact_create", "artifact_read");
        var path = chat(id);
        model.answer("", call("task_create", Map.of("objective", "整理边界")));
        model.answer("", call("artifact_create", Map.of("title", "边界草案", "content", "检查空集和上界")));
        model.answer("子任务已整理");
        model.answer("已经汇总");
        send(path, "分解任务");
        var state = done(path);
        assertThat(state.at("/runs/0/parentId").asString())
                .isEqualTo(state.at("/runs/1/id").asString());
        assertThat(state.at("/runs/1/steps").asInt()).isEqualTo(4);
        assertThat(state.path("artifacts")).hasSize(1);
        var artifact = state.at("/artifacts/0/id").asString();
        var request = Map.of("clientMessageId", UUID.randomUUID(), "text", "查看产物", "artifactId", artifact);
        String other = chat(bot());
        admin.get(other + "/artifacts/" + artifact, 404);
        admin.post(other + "/messages", request, 404);
        model.answer("已阅读");
        admin.post(path + "/messages", request, 202);
        done(path);
        assertThat(model.requests.stream().toList().getLast().toString()).contains("检查空集和上界");
        var memory = BOTS + "/" + id + "/memories";
        String note =
                admin.post(memory, Map.of("text", "偏好 1"), 200).at("/data/id").asString();
        admin.request("PUT", memory + "/" + note, Map.of("text", "偏好 2", "version", 0), 200);
        admin.request("DELETE", memory + "/" + note + "?version=0", null, 409);
        admin.request("DELETE", memory + "/" + note + "?version=1", null, 204);
        assertThat(data(memory).path("items")).isEmpty();
        jdbc.update(
                "UPDATE agent_bot SET owner_id=? WHERE id=?", UUID.randomUUID().toString(), id);
        admin.get(path, 404);
        admin.get(path + "/artifacts/" + artifact, 404);
        admin.post(path + "/messages", request, 404);
        admin.get(memory, 404);
    }

    @Test
    void stopWhileStreamingDoesNotBlockIndependentChat() throws Exception {
        String id = bot("memory_save");
        var one = chat(id);
        var two = chat(bot());
        var gate = model.pause("仍在生成", call("memory_save", Map.of("text", "不能保存")));
        try {
            var message = send(one, "需要时间的任务");
            await().atMost(WAIT).until(() -> !model.requests.isEmpty());
            model.answer("独立会话完成");
            send(two, "另一件事");
            assertThat(done(two).at("/messages/1/text").asString()).isEqualTo("独立会话完成");
            String stop = one + "/runs/" + message.path("runId").asString() + "/stop";
            admin.post(stop, null, 204);
            admin.post(stop, null, 204);
            assertThat(done(one).at("/runs/0/status").asString()).isEqualTo("CANCELLED");
        } finally {
            gate.countDown();
        }
        model.answer("继续完成");
        send(one, "重新开始");
        var state = done(one);
        assertThat(state.path("actions")).isEmpty();
        assertThat(state.at("/messages/3/text").asString()).isEqualTo("继续完成");
    }

    @Test
    void privateCalibrationAndPublicTrialRequireApprovalAndHideOutput() throws Exception {
        String api = draft(admin, "agent-limits");
        String problem = api.substring(ROOT.length() + 1);
        admin.patch(api, ProblemHttpTests.content("agent-limits"), 200);
        String digest = admin.patch(api + "/test-data", JSON.readTree("""
          {"baseDigest":null,"testcases":[{"name":"one","input":"35 14","output":"49"}]}
          """), 200)
                .at("/data/digest")
                .asString();
        var node = com.sun.net.httpserver.HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var modes = new ConcurrentLinkedQueue<String>();
        var trialStarted = new CountDownLatch(1);
        var releaseTrial = new CountDownLatch(1);
        node.createContext("/judge", exchange -> {
            try (exchange) {
                var request = JSON.readTree(exchange.getRequestBody());
                String mode = request.required("mode").asString();
                modes.add(mode);
                if ("trial".equals(mode)) {
                    trialStarted.countDown();
                    try {
                        if (!releaseTrial.await(15, TimeUnit.SECONDS)) return;
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
                String result = "trial".equals(mode) ? """
                    {"score":0,"verdict":"RAN","cpuNs":5,"memoryBytes":2048,
                     "testcaseResults":[{"idx":1,"verdict":"RAN","cpuNs":5,"memoryBytes":2048,
                     "output":{"excerpt":"PRIVATE_OUT","bytes":11},"stderr":{"excerpt":"PRIVATE_ERR","bytes":11}}]}
                    """ : """
                    {"score":100,"verdict":"AC","cpuNs":5,"memoryBytes":2048,"testDataDigest":"%s",
                     "testcaseResults":[{"idx":1,"verdict":"AC","cpuNs":5,"memoryBytes":2048}]}
                    """.formatted(digest);
                byte[] bytes = result.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        node.start();
        try {
            register(node.getAddress().getPort());
            String path = chat(bot("calibration_run", "code_run", "problem_limits", "problem_check"));
            model.answer("", call("calibration_run", Map.of("problemId", problem, "request", """
                 {"languageId":"cpp","kind":"BASE","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,"referenceSource":"generated-fixture"}
                 """)));
            model.answer(
                    "",
                    call("problem_limits", Map.of("problemId", problem)),
                    call("problem_check", Map.of("problemId", problem)));
            model.answer("已核对");
            send(path, "使用沙箱标定并检查");
            var action = pending(path);
            assertThat(modes).isEmpty();
            var detail = data(path + "/actions/" + action.get("id").asString());
            assertThat(detail.get("baseline").asString()).contains(digest, "effectiveLimits", "languageDigest");
            decide(path, action, true, 204);
            assertThat(done(path)
                            .path("actions")
                            .valueStream()
                            .map(a -> a.get("status").asString()))
                    .containsOnly("SUCCEEDED")
                    .hasSize(3);
            assertThat(modes).containsExactly("submit");
            assertThat(data(api + "/limits").at("/languages/0/method").asString())
                    .isEqualTo("BENCHMARK");
            assertThat(model.requests.stream().toList().getLast().toString())
                    .contains("BENCHMARK", "AC")
                    .doesNotContain("35 14", "generated-fixture");
            admin.post(
                    api + "/publish",
                    Map.of("rowVersion", data(api).path("rowVersion").longValue()),
                    200);
            model.answer(
                    "",
                    call(
                            "code_run",
                            Map.of(
                                    "problemId",
                                    problem,
                                    "languageId",
                                    "cpp",
                                    "source",
                                    "example-only",
                                    "input",
                                    "1 2",
                                    "expectedOutput",
                                    "3")));
            model.answer("先处理这条追问");
            model.answer("输出与预期不匹配");
            send(path, "试跑一个例子");
            var trial = pending(path);
            assertThat(modes).containsExactly("submit");
            decide(path, trial, true, 204);
            // 不释放运行中的工具，另一条普通消息也要能在原对话中得到答复。
            assertThat(trialStarted.await(10, TimeUnit.SECONDS)).isTrue();
            var followup = send(path, "运行的时候我还能问别的事情吗");
            long next = followup.path("sequence").asLong();
            var active = expect(path, "/messages/" + next + "/text", "先处理这条追问");
            assertThat(active.at("/actions/0/status").asString()).isEqualTo("RUNNING");
            releaseTrial.countDown();
            var complete = done(path);
            assertThat(complete.at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
            assertThat(complete.at("/messages/" + (next + 1) + "/text").asString())
                    .isEqualTo("输出与预期不匹配");
            assertThat(modes).containsExactly("submit", "trial");
            var trialData = data(path + "/actions/" + trial.get("id").asString());
            assertThat(trialData.get("result").asString())
                    .contains("outputMatches\":false", "COMPLETED")
                    .doesNotContain("PRIVATE_");
            assertThat(model.requests.toString()).doesNotContain("PRIVATE_", "example-only");
        } finally {
            releaseTrial.countDown();
            node.stop(0);
        }
    }

    @Test
    void noCrossOwnerReadsWritesOrLiveStream() throws Exception {
        String bot = bot("memory_save");
        String path = chat(bot);
        model.answer("", call("memory_save", Map.of("text", "仅此账号可见")));
        send(path, "个人偏好");
        var pending = pending(path);
        String action = path + "/actions/" + pending.required("id").asString();

        // 临时库内的第二个管理员与用户，不共用网页会话。
        for (String role : List.of("ADMIN", "USER")) {
            var username = role.equals("ADMIN") ? "second-owner" : "reader";
            jdbc.update("""
              INSERT INTO user_account(id,username,username_normalized,password_hash,role,status,password_change_required,created_at,updated_at)
              SELECT UUID_TO_BIN(UUID()),?,?,password_hash,?,'ACTIVE',false,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)
              FROM user_account WHERE username='owner'
              """, username, username, role);
            var other = new Browser();
            other.csrf();
            other.login(username, PASSWORD);
            other.expected = other.id;
            if (role.equals("USER")) {
                other.get(BASE + "/config", 403);
                other.request("PUT", CONFIG, connection(ENDPOINT, "fixture", KEY, 0), 403);
                other.post(path + "/messages", Map.of("clientMessageId", UUID.randomUUID(), "text", "提问"), 403);
                continue;
            }
            var own = other.get(CONFIG, 200).required("data");
            assertThat(own.required("baseUrl").isNull()).isTrue();
            assertThat(own.required("version").asLong()).isZero();
            assertThat(own.required("hasApiKey").asBoolean()).isFalse();
            other.request(
                    "PUT",
                    CONFIG,
                    connection(
                            "https://other.example.com/v1",
                            "isolated",
                            UUID.randomUUID().toString(),
                            0),
                    200);
            assertThat(data(CONFIG).required("baseUrl").asString()).isEqualTo(ENDPOINT);
            assertThat(other.get(BOTS, 200).at("/data/items")).isEmpty();
            assertThat(other.get(CHATS, 200).at("/data/items")).isEmpty();
            other.get(path, 404);
            other.get(action, 404);
            other.get(BOTS + "/" + bot + "/memories", 404);
            other.request("PUT", path + "/read", Map.of("sequence", 1), 404);
            other.post(path + "/messages", Map.of("clientMessageId", UUID.randomUUID(), "text", "提问"), 404);
            other.post(
                    action + "/decision", Map.of("digest", pending.get("digest").asString(), "approve", true), 404);
            try (var stream = events(other)) {
                bot();
                var visible = other.post(BOTS, config(), 200).at("/data/conversationId");
                assertThat(event(stream).required("conversationId")).isEqualTo(visible);
            }
        }
        assertThat(data(action).at("/action/status").asString()).isEqualTo("PENDING");
        admin.post(path + "/runs/" + pending.path("runId").asString() + "/stop", null, 204);
    }

    @Test
    void reconnectOnlyRetriesTheModelAfterToolsAndSendsOneFinalReply() throws Exception {
        var path = chat(bot("catalog_statistics"));
        model.answer("我先看看", call("catalog_statistics", Map.of()));
        model.disconnect();
        model.answer("完成统计");
        send(path, "分析题库");
        var detail = done(path);
        assertThat(detail.path("messages")).hasSize(2);
        assertThat(detail.at("/messages/1/text").asString()).isEqualTo("完成统计");
        assertThat(detail.path("actions")).hasSize(1);
        assertThat(detail.at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(detail.at("/runs/0/steps").intValue()).isEqualTo(3);
        assertThat(model.requests).hasSize(3);
        var last = model.requests.stream().toList().getLast();
        var input = last.path("input");
        assertThat(input.get(input.size() - 1).path("content").asString()).contains("toolResults", "SUCCEEDED");
        assertThat(last.toString()).doesNotContain("断流前的片段", "我先看看");
    }

    @Test
    void repeatedDisconnectionStopsAfterThreeAttemptsAndLaterInputStillRuns() throws Exception {
        var path = chat(bot("catalog_statistics"));
        model.disconnect();
        model.disconnect();
        model.disconnect();
        model.answer("已恢复");
        send(path, "分析一下");
        var detail = done(path);
        assertThat(detail.path("messages")).hasSize(2);
        assertThat(detail.at("/runs/0/steps").intValue()).isEqualTo(3);
        assertThat(detail.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(model.requests).hasSize(3);
        send(path, "继续");
        assertThat(done(path).at("/messages/3/text").asString()).isEqualTo("已恢复");
    }

    @Test
    void messageDuringBackoffIsAnsweredByTheQueuedTaskOnly() throws Exception {
        var path = chat(bot("catalog_statistics"));
        model.disconnect();
        model.disconnect();
        model.answer("一起处理");
        var run = send(path, "检查题库").path("runId").asString();
        await().atMost(WAIT)
                .until(() -> jdbc.queryForObject(
                                "SELECT COUNT(*) FROM agent_step WHERE run_id=? AND status='READY' AND attempt_no=3",
                                Integer.class,
                                run)
                        == 1);
        send(path, "只看公开题");
        var detail = done(path);
        assertThat(detail.path("messages")).hasSize(3);
        assertThat(detail.at("/messages/2/text").asString()).isEqualTo("一起处理");
        assertThat(model.requests).hasSize(3);
        assertThat(model.requests.stream().toList().getLast().toString()).contains("检查题库", "只看公开题");
    }

    @Test
    void interruptedResponseDoesNotConsumeMoreThanConfiguredSteps() throws Exception {
        var cfg = config("catalog_statistics");
        cfg.put("maxSteps", 2);
        var path = chat(admin.post(BOTS, cfg, 200).at("/data/id").asString());
        model.disconnect();
        model.disconnect();
        model.answer("不该出现");
        send(path, "检查预算");
        var detail = done(path);
        assertThat(detail.path("messages")).hasSize(2);
        assertThat(detail.at("/messages/1/text").asString()).contains("中断");
        assertThat(detail.path("actions")).isEmpty();
        assertThat(detail.at("/runs/0/status").asString()).isEqualTo("FAILED");
        assertThat(model.requests).hasSize(2);
    }

    @Test
    void newInputDuringSecondAttemptSupersedesTheFirstDecision() throws Exception {
        var path = chat(bot("memory_save"));
        model.disconnect();
        var gate = model.pause("过时计划", call("memory_save", Map.of("text", "不应生效")));
        try {
            send(path, "记住一件事");
            await().atMost(WAIT).until(() -> model.requests.size() == 2);
            model.answer("好的");
            send(path, "算了");
        } finally {
            gate.countDown();
        }
        var state = done(path);
        assertThat(state.path("messages")).hasSize(3);
        assertThat(state.at("/messages/2/text").asString()).isEqualTo("好的");
        assertThat(state.path("actions")).isEmpty();
        assertThat(model.requests).hasSize(3);
    }

    @Test
    void stoppedDuringRetryCannotSendOrCommitTools() throws Exception {
        var path = chat(bot("memory_save"));
        model.disconnect();
        var gate = model.pause("无效", call("memory_save", Map.of("text", "不应生效")));
        try {
            var run = send(path, "记住").path("runId").asString();
            await().atMost(WAIT).until(() -> model.requests.size() == 2);
            admin.post(path + "/runs/" + run + "/stop", null, 204);
        } finally {
            gate.countDown();
        }
        var state = done(path);
        assertThat(state.at("/runs/0/status").asString()).isEqualTo("CANCELLED");
        assertThat(state.path("actions")).isEmpty();
        assertThat(state.path("messages")).hasSize(2);
    }

    @Test
    void expiredLeaseRecoversOneAttemptAndLateDeliveryCannotOverwrite(
            @Autowired com.cherryoj.agent.AgentRuntime runtime) throws Exception {
        var path = chat(bot("memory_save"));
        var gate = model.pause("迟到的旧结果", call("memory_save", Map.of("text", "不应生效")));
        try {
            var run = send(path, "恢复中断任务").path("runId").asString();
            await().atMost(WAIT).until(() -> model.requests.size() == 1);
            String step =
                    jdbc.queryForObject("SELECT id FROM agent_step WHERE run_id=? AND kind='MODEL'", String.class, run);
            assertThat(runtime.recover(step, 1)).isAfter(Instant.now());
            assertThat(jdbc.update(
                            "UPDATE agent_step SET lease_until=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE id=?", step))
                    .isOne();
            model.answer("只保留新尝试");
            assertThat(runtime.recover(step, 1)).isNull();
            assertThat(runtime.recover(step, 1)).isNull();
            assertThat(done(path).at("/messages/1/text").asString()).isEqualTo("只保留新尝试");
            gate.countDown();
            runtime.execute(step, 1, () -> {
                throw new AssertionError("旧尝试不应被领取");
            });
            runtime.execute(step, 2, () -> {
                throw new AssertionError("已完成的步骤不应被领取");
            });
            var result = data(path);
            assertThat(result.path("messages")).hasSize(2);
            assertThat(result.path("actions")).isEmpty();
            assertThat(result.at("/runs/0/steps").intValue()).isEqualTo(2);
            assertThat(model.requests).hasSize(2);
        } finally {
            gate.countDown();
        }
    }

    @Test
    void longArtifactsAreReadInCodePointWindowsAndNotCopiedBetweenChats() throws Exception {
        var bot = bot("artifact_create", "artifact_read");
        var path = chat(bot);
        model.answer("", call("artifact_create", Map.of("title", "长报告", "content", "🍒".repeat(3000) + "末段结论")));
        model.answer("已整理");
        send(path, "生成报告");
        String id = done(path).at("/artifacts/0/id").asString();
        var read = call("artifact_read", Map.of("artifactId", id, "offset", "3000"));
        model.answer("", read);
        model.answer("已读完");
        send(path, "从第二段开始读");
        assertThat(done(path).at("/actions/0/status").asString()).isEqualTo("SUCCEEDED");
        assertThat(model.requests.stream().toList().getLast().toString())
                .contains("末段结论")
                .doesNotContain("🍒");
        model.reset();
        model.answer("", read);
        model.answer("当前对话中找不到");
        var other = chat(bot("artifact_read"));
        send(other, "检查文件");
        assertThat(done(other).at("/actions/0/status").asString()).isEqualTo("FAILED");
        assertThat(model.requests.toString()).doesNotContain("末段结论", "长报告");
    }

    @Test
    void queuedMessagesSurviveBrokerInterruptionAndAreDecidedTogether() throws Exception {
        String path = chat(bot());
        model.answer("已合并两条要求");
        assertThat(BROKER.execInContainer("rabbitmqctl", "stop_app").getExitCode())
                .isZero();
        String run;
        try {
            run = send(path, "准备一份测试报告").get("runId").asString();
            assertThat(send(path, "再加一组负数").get("runId").asString()).isEqualTo(run);
            assertThat(data(path).path("messages")).hasSize(2);
            assertThat(model.requests).isEmpty();
            assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM task_outbox t JOIN agent_step s ON UUID_TO_BIN(s.id) = t.task_id
                  WHERE s.run_id=? AND t.kind='AGENT' AND t.settled_at IS NULL
                """, Integer.class, run)).isOne();
        } finally {
            assertThat(BROKER.execInContainer("rabbitmqctl", "start_app").getExitCode())
                    .isZero();
        }
        await().atMost(Duration.ofSeconds(25))
                .until(() -> data(path).at("/messages/2/text").asString("").equals("已合并两条要求"));
        assertThat(model.requests).hasSize(1);
        assertThat(model.requests.toString()).contains("准备一份测试报告", "再加一组负数");
        assertThat(jdbc.queryForObject("""
            SELECT COUNT(*) FROM task_outbox t JOIN agent_step s ON UUID_TO_BIN(s.id) = t.task_id
              WHERE s.run_id=? AND t.kind='AGENT' AND t.settled_at IS NOT NULL
            """, Integer.class, run)).isOne();
    }
}
