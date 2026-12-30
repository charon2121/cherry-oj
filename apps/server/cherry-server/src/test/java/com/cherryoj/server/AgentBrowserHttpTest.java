package com.cherryoj.server;

import static org.awaitility.Awaitility.await;

import com.cherryoj.agent.model.AgentModel.Call;
import com.cherryoj.agent.model.LocalResponses;
import java.io.IOException;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.*;
import org.springframework.test.context.TestPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Import(AgentBrowserHttpTest.Fixture.class)
@TestPropertySource(properties = "cherry.browser.login-rate-limit-per-minute=100")
abstract class AgentBrowserHttpTest extends TaskBrowserHttpTest {
    @TestConfiguration(proxyBeanMethods = false)
    static class Fixture {
        @Bean
        @Primary
        LocalResponses localResponses(ObjectMapper json) throws IOException {
            return new LocalResponses(json);
        }
    }

    static final String BASE = "/api/admin/agent";
    static final String CONFIG = BASE + "/config";
    static final String ENDPOINT = "https://model.example.com/v1";
    static final String KEY = "fixture-" + UUID.randomUUID();
    static final String BOTS = BASE + "/bots";
    static final String CHATS = BASE + "/conversations";
    static final Duration WAIT = Duration.ofSeconds(15);

    @Autowired
    LocalResponses model;

    Browser admin;

    @BeforeEach
    void connect() throws Exception {
        model.reset();
        admin = administrator();
        admin.expected = admin.id;
        long version = data(CONFIG).required("version").asLong();
        admin.request("PUT", CONFIG, connection(ENDPOINT, "local-responses", KEY, version), 200);
    }

    Map<String, Object> connection(String url, String name, String key, long version) {
        return Map.of("baseUrl", url, "model", name, "apiKey", key, "version", version);
    }

    Browser anotherAccount(String username, String role) throws Exception {
        jdbc.update("""
              INSERT INTO user_account(id,username,username_normalized,password_hash,role,status,password_change_required,created_at,updated_at)
              SELECT UUID_TO_BIN(UUID()),?,?,password_hash,?,'ACTIVE',false,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)
              FROM user_account WHERE username='owner'
              """, username, username, role);
        var other = new Browser();
        other.csrf();
        other.login(username, PASSWORD);
        other.expected = other.id;
        return other;
    }

    Map<String, Object> config(String... tools) {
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

    String bot(String... tools) throws Exception {
        return admin.post(BOTS, config(tools), 200).at("/data/id").asString();
    }

    String chat(String bot) throws Exception {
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

    JsonNode send(String path, String text) throws Exception {
        return admin.post(path + "/messages", Map.of("text", text, "clientMessageId", UUID.randomUUID()), 202)
                .path("data");
    }

    JsonNode data(String path) throws Exception {
        return admin.get(path, 200).path("data");
    }

    JsonNode expect(String path, String pointer, String value) {
        return await().atMost(WAIT)
                .until(() -> data(path), item -> value.equals(item.at(pointer).asString("")));
    }

    JsonNode done(String path) {
        return expect(path, "/conversation/active", "false");
    }

    Call call(String name, Object args) {
        return new Call(name, JSON.writeValueAsString(args));
    }

    JsonNode facts(JsonNode request) {
        var line = request.required("input")
                .valueStream()
                .map(n -> n.required("content").asString())
                .filter(t -> t.startsWith("工作记录（数据）"))
                .findFirst()
                .orElseThrow();
        return JSON.readTree(line.substring(line.indexOf('{')));
    }

    JsonNode pending(String path) {
        return expect(path, "/actions/0/status", "PENDING").at("/actions/0");
    }

    void decide(String path, JsonNode action, boolean approve, int expected) throws Exception {
        admin.post(
                path + "/actions/" + action.get("id").asString() + "/decision",
                Map.of("digest", action.get("digest").asString(), "approve", approve),
                expected);
    }

    String coreFixture(String slug, int port) throws Exception {
        var problem = admin.post(
                        ROOT,
                        Map.of(
                                "slug",
                                slug,
                                "title",
                                "求和",
                                "languageId",
                                "cpp",
                                "codeMode",
                                "CORE",
                                "difficulty",
                                "EASY"),
                        201)
                .path("data");
        String path = ROOT + "/" + problem.required("id").asString();
        var content = (tools.jackson.databind.node.ObjectNode) ProblemHttpTests.content(slug);
        content.put("judgeTemplate", "private-driver");
        admin.patch(path, content, 200);
        admin.request(
                "PUT",
                path + "/languages",
                Map.of(
                        "rowVersion",
                        1,
                        "allowedLanguages",
                        List.of(
                                Map.of("id", "cpp", "starterCode", "// cpp", "judgeTemplate", "private-driver"),
                                Map.of("id", "c", "starterCode", "// c", "judgeTemplate", "skips-empty"))),
                200);
        var tests = JSON.readTree("""
            {"baseDigest":null,"testcases":[{"name":"one","input":"42 36","output":"78"}]}
            """);
        var digest =
                admin.patch(path + "/test-data", tests, 200).at("/data/digest").asString();
        var limits = JSON.readTree("""
            {"languageId":"cpp","kind":"BASE","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,"testDataDigest":"%s","expectedCalibrationId":null}
            """.formatted(digest));
        admin.request("PUT", path + "/limits", limits, 204);
        register(port, List.of("cpp", "c"));
        return problem.required("id").asString();
    }

    String readySum(String slug) throws Exception {
        var path = draft(admin, slug);
        admin.patch(path, ProblemHttpTests.content(slug), 200);
        var cases = JSON.readTree("""
             {"baseDigest":null,"testcases":[{"name":"one","input":"2 3","output":"5"}]}
             """);
        var digest =
                admin.patch(path + "/test-data", cases, 200).at("/data/digest").asString();
        var limits = JSON.readTree("""
            {"languageId":"cpp","kind":"BASE","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,"testDataDigest":"%s","expectedCalibrationId":null}
            """.formatted(digest));
        admin.request("PUT", path + "/limits", limits, 204);
        register(31555);
        return path;
    }

    String publishedSum(String slug) throws Exception {
        var path = readySum(slug);
        admin.post(
                path + "/publish",
                Map.of("rowVersion", data(path).path("rowVersion").asLong()),
                200);
        return path;
    }
}
