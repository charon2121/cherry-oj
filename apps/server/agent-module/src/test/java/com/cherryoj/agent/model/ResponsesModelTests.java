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
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class ResponsesModelTests {
    final JsonMapper json =
            (JsonMapper) StrictJson.configure(JsonMapper.builder()).build();
    final AtomicReference<JsonNode> received = new AtomicReference<>();
    final AtomicReference<String> authorization = new AtomicReference<>();
    final Connection connection = new Connection("https://example.org/v1", "fixture", "test-only");
    final CountDownLatch deltaReceived = new CountDownLatch(1);
    HttpServer server;
    ResponsesModel model;
    Prompt prompt;
    static final String DELTA = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"你好\"}\n\n";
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
                128);
    }

    @AfterEach
    void close() {
        deltaReceived.countDown();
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
                        deltaReceived.await(4, java.util.concurrent.TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                output.write(end.getBytes(StandardCharsets.UTF_8));
            }
        });
    }

    @Test
    void streamsBeforeCompletionAndAcceptsOnlyFinalToolArguments() throws Exception {
        stub(END, true);
        StringBuilder buffer = new StringBuilder();
        var reply = model.respond(connection, prompt, s -> {
            buffer.append(s);
            deltaReceived.countDown();
        });
        assertEquals("你好", buffer.toString());
        assertEquals(new Reply("你好", List.of(new Call("read_data", "{}")), 43, 10), reply);
        var body = received.get();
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
        model.respond(connection, prompt, s -> {});
        var next = new Connection("https://other.example.org", "other-model", "other-key");
        model.respond(next, prompt, s -> {});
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
        assertThrows(AgentException.class, () -> model.respond(connection, prompt, s -> {}));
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
        var failure = assertThrows(AgentException.class, () -> model.respond(connection, prompt, s -> {}));
        assertFalse(failure.getMessage().contains(connection.apiKey()));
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
        assertThrows(AgentException.class, () -> model.respond(invalid, prompt, s -> {}));
        assertNull(received.get());
    }

    @Test
    void interruptedStreamCannotAuthorizePartialCall() {
        stub("data: {\"type\":\"response.function_call_arguments.done\",\"arguments\":\"{}\"}\n\n", false);
        assertThrows(AgentException.class, () -> model.respond(connection, prompt, s -> {}));
    }

    @Test
    void incompleteResponseNeverReturnsActions() {
        stub(END.replace("response.completed", "response.incomplete"), false);
        assertThrows(AgentException.class, () -> model.respond(connection, prompt, s -> {}));
    }

    @Test
    void deadlineIncludesBodyAfterHeaders() {
        stub(END, true);
        assertEquals(
                "AGENT_MODEL_TIMEOUT",
                assertThrows(AgentException.class, () -> model.respond(connection, prompt, s -> {}))
                        .code());
    }
}
