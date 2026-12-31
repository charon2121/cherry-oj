package com.cherryoj.agent.model;

import static com.cherryoj.agent.model.AgentModel.*;
import static org.junit.jupiter.api.Assertions.*;

import com.cherryoj.agent.AgentException;
import com.cherryoj.json.StrictJson;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class ResponsesModelTests {
    final JsonMapper json =
            (JsonMapper) StrictJson.configure(JsonMapper.builder()).build();
    final AtomicReference<JsonNode> received = new AtomicReference<>();
    final AtomicReference<String> authorization = new AtomicReference<>();
    final List<List<Integer>> receipts = new ArrayList<>();
    final Connection connection = new Connection("https://example.org/v1", "fixture", "test-only");
    final CountDownLatch release = new CountDownLatch(1);
    HttpServer server;
    ResponsesModel model;
    Prompt prompt;
    static final String DELTA = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"中间草稿\"}\n\n";
    static final String END = """
            data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"reasoning","id":"ignored"},{"type":"message","content":[{"type":"output_text","text":"你好"}]},{"type":"function_call","name":"read_data","arguments":"{}"}],"usage":{"input_tokens":43,"output_tokens":10}}}

            """;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
        model = new ResponsesModel(
                json,
                URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/responses"),
                Duration.ofSeconds(3));
        prompt = new Prompt(
                "系统配置",
                List.of(new Line("user", "随便聊聊，继续处理刚才的工作")),
                List.of(new Function("read_data", "读取", json.readTree("{\"type\":\"object\"}"))),
                128,
                Turn.STANDARD,
                (input, output) -> receipts.add(List.of(input, output)));
    }

    @ParameterizedTest
    @CsvSource({
        "https://api.deepseek.com, deepseek-v4-pro, DIALOGUE, none",
        "https://api.deepseek.com, deepseek-v4-pro, COORDINATION, none",
        "https://proxy.example.org, deepseek-v4-pro, COORDINATION,",
        "https://API.DEEPSEEK.COM:443/v1/, deepseek-flash, AUTHORING, low",
        "https://api.deepseek.com, deepseek-v4-pro, RECOVERY, none",
        "https://api.deepseek.com, deepseek-flash, RECOVERY, none",
        "https://api.deepseek.com, other, RECOVERY,",
        "https://proxy.example.org, deepseek-v4-pro, RECOVERY,",
        "https://api.deepseek.com, deepseek-v4-pro, STANDARD,",
        "https://api.deepseek.com, other, AUTHORING,",
        "https://api.deepseek.com.example.org, deepseek-v4-pro, AUTHORING,",
        "https://proxy.example.org/api.deepseek.com, deepseek-flash, DIALOGUE,",
        "https://api.deepseek.com:8443, deepseek-v4-pro, DIALOGUE,"
    })
    void tuneOnlySupportedModelOnOfficialService(String url, String name, Turn turn, String expected) throws Exception {
        stub(END, false);
        model.respond(
                new Connection(url, name, "test-only"),
                new Prompt(
                        prompt.instructions(),
                        prompt.input(),
                        prompt.tools(),
                        prompt.outputLimit(),
                        turn,
                        prompt.usage()));
        var body = received.get();
        if (expected == null) assertFalse(body.has("reasoning"));
        else assertEquals(expected, body.at("/reasoning/effort").asString());
        if (turn == Turn.COORDINATION)
            assertEquals("required", body.required("tool_choice").asString());
        else assertFalse(body.has("tool_choice"));
        assertFalse(body.required("store").asBoolean());
        assertTrue(body.required("stream").asBoolean());
    }

    @AfterEach
    void close() {
        release.countDown();
        server.stop(0);
        model.close();
    }

    void stub(String end, boolean wait) {
        server.createContext("/responses", exchange -> {
            try (exchange) {
                authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                received.set(json.readTree(exchange.getRequestBody().readAllBytes()));
                exchange.getResponseHeaders().add("Content-Type", "text/event-stream; charset=utf-8");
                exchange.sendResponseHeaders(200, 0);
                var output = exchange.getResponseBody();
                for (byte b : DELTA.getBytes(StandardCharsets.UTF_8)) {
                    output.write(b);
                    output.flush();
                }
                if (wait)
                    try {
                        release.await(4, java.util.concurrent.TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                output.write(end.getBytes(StandardCharsets.UTF_8));
            }
        });
    }

    @Test
    void acceptsOnlyFinalTextAndToolArguments() throws Exception {
        stub(END, false);
        var reply = model.respond(connection, prompt);
        assertEquals(new Reply("你好", List.of(new Call("read_data", "{}")), 43, 10), reply);
        assertEquals(List.of(List.of(43, 10)), receipts);
        var body = received.get();
        assertFalse(body.has("usage"));
        assertEquals(
                prompt.input().getFirst().content(), body.at("/input/0/content").asString());
        assertTrue(body.at("/tools/0/strict").booleanValue());
        assertFalse(body.required("store").booleanValue());
        assertTrue(body.required("stream").booleanValue());
        assertEquals("fixture", body.required("model").asString());
        assertEquals("Bearer test-only", authorization.get());
        assertFalse(body.toString().contains("test-only"));
    }

    @Test
    void eachCallUsesOnlyItsOwnModelAndCredential() throws Exception {
        stub(END, false);
        model.respond(connection, prompt);
        var next = new Connection("https://other.example.org", "other-model", "other-key");
        model.respond(next, prompt);
        assertEquals("Bearer other-key", authorization.get());
        assertEquals("other-model", received.get().required("model").asString());
        assertFalse(next.toString().contains("other-key"));
        assertFalse(json.writeValueAsString(next).contains("other-key"));
    }

    @Test
    void neverFollowsRedirectsWithCredentials() {
        var followed = new AtomicBoolean();
        server.createContext("/responses", exchange -> {
            try (exchange) {
                exchange.getResponseHeaders().set("Location", "/next");
                exchange.sendResponseHeaders(307, -1);
            }
        });
        server.createContext("/next", exchange -> {
            try (exchange) {
                followed.set(true);
                exchange.sendResponseHeaders(200, -1);
            }
        });
        assertThrows(AgentException.class, () -> model.respond(connection, prompt));
        assertFalse(followed.get());
    }

    @ParameterizedTest
    @ValueSource(ints = {401, 403, 404, 429, 500})
    void statusExplainsRecoveryWithoutReflectingProviderErrors(int status) {
        server.createContext("/responses", exchange -> {
            try (exchange) {
                byte[] bytes =
                        exchange.getRequestHeaders().getFirst("Authorization").getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        var failure = assertThrows(AgentException.class, () -> model.respond(connection, prompt));
        assertFalse(failure.getMessage().contains(connection.apiKey()));
        assertEquals(status == 500, failure instanceof ModelFailure f && f.retryable());
        String expected = switch (status) {
            case 401, 403 -> "API Key";
            case 404 -> "Base URL";
            case 429 -> "额度";
            default -> "未执行";
        };
        assertTrue(failure.getMessage().contains(expected));
    }

    @Test
    void rejectsHeaderInjectionBeforeContactingModel() {
        stub(END, false);
        var invalid = new Connection(connection.baseUrl(), connection.model(), "test-only\r\nX-Bad: injected");
        assertThrows(AgentException.class, () -> model.respond(invalid, prompt));
        assertNull(received.get());
    }

    @Test
    void interruptedStreamCannotAuthorizePartialCall() {
        stub("data: {\"type\":\"response.function_call_arguments.done\",\"arguments\":\"{}\"}\n\n", false);
        assertThrows(AgentException.class, () -> model.respond(connection, prompt));
        assertTrue(receipts.isEmpty());
    }

    @Test
    void invalidToolStillRecordsValidTerminalUsage() {
        stub(END.replace("read_data", "invalid tool"), false);
        assertThrows(AgentException.class, () -> model.respond(connection, prompt));
        assertEquals(List.of(List.of(43, 10)), receipts);
    }

    @Test
    void invalidCounterDoesNotRecordPartialUsage() {
        stub(END.replace("\"output_tokens\":10", "\"output_tokens\":-1"), false);
        assertThrows(AgentException.class, () -> model.respond(connection, prompt));
        assertTrue(receipts.isEmpty());
    }

    @Test
    void incompleteResponseNeverReturnsActions() {
        stub(END.replace("response.completed", "response.incomplete"), false);
        assertThrows(AgentException.class, () -> model.respond(connection, prompt));
    }

    @ParameterizedTest
    @CsvSource({
        "max_output_tokens,输出上限,true",
        "content_filter,限制,false",
        "server_error,繁忙,true",
        "insufficient_quota,额度,false"
    })
    void failedOrIncompleteResponsesRetainUsageAndExcludeRawProviderData(String code, String hint, boolean retryable) {
        stub("""
                data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"%s"},"error":{"message":"private-provider-error"},"usage":{"input_tokens":5,"output_tokens":7}}}

                """.formatted(code), false);
        var failure = assertThrows(ModelFailure.class, () -> model.respond(connection, prompt));
        assertEquals(5, failure.inputTokens());
        assertEquals(7, failure.outputTokens());
        assertEquals(List.of(List.of(5, 7)), receipts);
        assertEquals(retryable, failure.retryable());
        assertTrue(failure.getMessage().contains(hint));
        assertFalse(failure.getMessage().contains("private-provider-error"));
    }

    @Test
    void unfinishedCallInvalidatesWholeResponse() {
        stub(END.replace("\"name\"", "\"status\":\"incomplete\",\"name\""), false);
        assertEquals(
                "MODEL_PARTIAL_ITEM",
                assertThrows(ModelFailure.class, () -> model.respond(connection, prompt))
                        .code());
    }

    @Test
    void tooManyCallsRejectsWholeBatchBeforeRetry() {
        var item = "{\"type\":\"function_call\",\"name\":\"read_data\",\"arguments\":\"{}\"}";
        stub(END.replace(item, (item + ",").repeat(8) + item), false);
        var failure = assertThrows(ModelFailure.class, () -> model.respond(connection, prompt));
        assertEquals("MODEL_TOOL_LIMIT", failure.code());
        assertTrue(failure.retryable());
        assertEquals(43, failure.inputTokens());
    }

    @Test
    void missingUsageIsNotRetried() {
        stub(END.replace("usage", "unused"), false);
        var failure = assertThrows(AgentException.class, () -> model.respond(connection, prompt));
        assertTrue(failure.getMessage().contains("用量"));
        assertTrue(receipts.isEmpty());
        assertFalse(failure instanceof ModelFailure f && f.retryable());
    }

    @Test
    void acceptsCrDelimitedEvents() throws Exception {
        stub(END.replace("\n", "\r"), false);
        assertEquals("你好", model.respond(connection, prompt).text());
    }

    @Test
    void deadlineIncludesBodyAfterHeaders() {
        stub(END, true);
        var failure = assertThrows(ModelFailure.class, () -> model.respond(connection, prompt));
        assertEquals("AGENT_MODEL_TIMEOUT", failure.code());
        assertTrue(ModelFailure.requiresRecovery(failure.code()));
    }
}
