package com.cherryoj.agent.model;

import com.cherryoj.agent.AgentException;
import com.cherryoj.error.FailureKind;
import com.cherryoj.http.LimitedHttpBody;
import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public final class ResponsesModel implements AgentModel, AutoCloseable {
    private static final URI ENDPOINT = URI.create("https://api.openai.com/v1/responses");
    private static final int MAX_STREAM_BYTES = 4 * 1024 * 1024;
    private final HttpClient client = LimitedHttpBody.newClient(Duration.ofSeconds(5));
    private final URI endpoint;
    private final String model;
    private final String key;
    private final ObjectMapper json;
    private final Duration timeout;

    public ResponsesModel(ObjectMapper json, String model, String key) {
        this(json, model, key, ENDPOINT, Duration.ofMinutes(3));
    }

    ResponsesModel(ObjectMapper json, String model, String key, URI endpoint, Duration timeout) {
        this.json = json;
        this.model = model;
        this.key = key;
        this.endpoint = endpoint;
        this.timeout = timeout;
        if (model.isBlank() != key.isBlank() || model.length() > 128 || key.contains("\n") || key.contains("\r"))
            throw new IllegalArgumentException("Agent model and key must be configured together");
    }

    @Override
    public String name() {
        return model.isBlank() ? null : model;
    }

    @Override
    public void close() {
        client.shutdownNow();
    }

    @Override
    public Reply respond(Prompt prompt, Consumer<String> delta) throws InterruptedException {
        if (name() == null) throw AgentException.unavailable();
        var body = json.createObjectNode()
                .put("model", model)
                .put("store", false)
                .put("stream", true)
                .put("instructions", prompt.instructions())
                .put("max_output_tokens", prompt.outputLimit());
        body.set("input", json.valueToTree(prompt.input()));
        var functions = body.putArray("tools");
        for (var tool : prompt.tools()) {
            var f = functions
                    .addObject()
                    .put("type", "function")
                    .put("name", tool.name())
                    .put("description", tool.description())
                    .put("strict", true);
            f.set("parameters", tool.parameters());
        }
        var request = HttpRequest.newBuilder(endpoint)
                .timeout(timeout)
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + key)
                .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body)))
                .build();
        // JDK 21 在读到响应头时就可能结束请求计时。总期限也覆盖流的最后一个字节。
        var reader = new FutureTask<>(() -> read(request, delta));
        Thread.startVirtualThread(reader);
        try {
            return reader.get(timeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            throw new AgentException(FailureKind.TIMEOUT, "AGENT_MODEL_TIMEOUT", "模型响应超时，已停止本轮。");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof AgentException error) throw error;
            throw failure();
        } finally {
            reader.cancel(true);
        }
    }

    private Reply read(HttpRequest request, Consumer<String> delta) throws IOException, InterruptedException {
        var response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
        try (var stream = response.body()) {
            if (response.statusCode() != 200
                    || !response.headers().firstValue("content-type").orElse("").startsWith("text/event-stream"))
                throw failure();
            var line = new ByteArrayOutputStream();
            var data = new StringBuilder();
            int remaining = MAX_STREAM_BYTES;
            var buffer = new byte[8192];
            for (int count; (count = stream.read(buffer)) != -1; ) {
                if ((remaining -= count) < 0) throw failure();
                for (int i = 0; i < count; i++) {
                    if (buffer[i] != '\n') {
                        line.write(buffer[i]);
                        continue;
                    }
                    String value = line.toString(StandardCharsets.UTF_8).stripTrailing();
                    line.reset();
                    if (value.startsWith("data:"))
                        data.append(value.substring(5).stripLeading()).append('\n');
                    if (!value.isEmpty() || data.isEmpty()) continue;
                    JsonNode event = json.readTree(data.toString());
                    data.setLength(0);
                    switch (event.path("type").asString("")) {
                        case "response.output_text.delta", "response.refusal.delta" ->
                            delta.accept(event.required("delta").asString());
                        case "response.completed" -> {
                            return complete(event.required("response"));
                        }
                        case "error", "response.failed", "response.incomplete" -> throw failure();
                        default -> {
                            /* 增量参数和中间阶段没有执行权。 */
                        }
                    }
                }
            }
        } catch (JacksonException | IllegalArgumentException invalid) {
            throw failure();
        }
        throw failure();
    }

    private Reply complete(JsonNode response) {
        if (!"completed".equals(response.path("status").asString(""))
                || !response.path("output").isArray()) throw failure();
        var calls = new ArrayList<Call>();
        var text = new StringBuilder();
        for (var item : response.required("output")) {
            switch (item.path("type").asString("")) {
                case "function_call" -> {
                    if (!item.path("name").isString()
                            || !item.path("arguments").isString()
                            || !item.required("name").asString().matches("^[a-z][a-z0-9_]{0,63}$")
                            || item.required("arguments").asString().length() > 65536
                            || calls.size() >= 8) throw failure();
                    calls.add(new Call(
                            item.required("name").asString(),
                            item.required("arguments").asString()));
                }
                case "message" -> {
                    for (var part : item.path("content")) {
                        if ("output_text".equals(part.path("type").asString("")))
                            text.append(part.required("text").asString());
                        if ("refusal".equals(part.path("type").asString("")))
                            text.append(part.required("refusal").asString());
                    }
                }
                default -> {
                    /* 不保存推理项。 */
                }
            }
        }
        if ((text.toString().isBlank() && calls.isEmpty()) || text.length() > 65536) throw failure();
        var usage = response.required("usage");
        return new Reply(
                text.toString(),
                List.copyOf(calls),
                tokens(usage.path("input_tokens")),
                tokens(usage.path("output_tokens")));
    }

    private int tokens(JsonNode node) {
        if (!node.isIntegralNumber() || !node.canConvertToInt() || node.intValue() < 0 || node.intValue() > 10000000)
            throw failure();
        return node.intValue();
    }

    private AgentException failure() {
        return new AgentException(FailureKind.UPSTREAM_FAILURE, "AGENT_MODEL_FAILED", "模型没有返回完整结果，未执行本轮新操作。");
    }
}
