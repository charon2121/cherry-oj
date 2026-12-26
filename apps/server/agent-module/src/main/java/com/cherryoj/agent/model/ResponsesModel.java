package com.cherryoj.agent.model;

import com.cherryoj.agent.AgentException;
import com.cherryoj.error.FailureKind;
import java.io.*;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import org.apache.hc.client5.http.classic.methods.HttpPost;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.CloseableHttpResponse;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.ManagedHttpClientConnectionFactory;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.core5.http.ContentType;
import org.apache.hc.core5.http.config.Http1Config;
import org.apache.hc.core5.http.io.entity.ByteArrayEntity;
import org.apache.hc.core5.io.CloseMode;
import org.apache.hc.core5.util.Timeout;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public final class ResponsesModel implements AgentModel, AutoCloseable {
    private static final int MAX_STREAM_BYTES = 4 * 1024 * 1024;
    private final CloseableHttpClient client;
    private final URI testEndpoint;
    private final ObjectMapper json;
    private final Duration timeout;

    public ResponsesModel(ObjectMapper json) {
        this(json, null, Duration.ofMinutes(3));
    }

    ResponsesModel(ObjectMapper json, URI testEndpoint, Duration timeout) {
        if (testEndpoint != null && !"127.0.0.1".equals(testEndpoint.getHost()))
            throw new IllegalArgumentException("Expected loopback test server");
        this.json = json;
        this.testEndpoint = testEndpoint;
        this.timeout = timeout;
        var manager = PoolingHttpClientConnectionManagerBuilder.create()
                .setConnectionFactory(ManagedHttpClientConnectionFactory.builder()
                        .http1Config(Http1Config.custom()
                                .setMaxHeaderCount(100)
                                .setMaxLineLength(16384)
                                .build())
                        .build())
                .setDefaultConnectionConfig(ConnectionConfig.custom()
                        .setConnectTimeout(Timeout.ofSeconds(5))
                        .setSocketTimeout(Timeout.of(timeout))
                        .build());
        if (testEndpoint == null) manager.setDnsResolver(ModelEndpoint.PUBLIC_DNS);
        client = HttpClients.custom()
                .setConnectionManager(manager.build())
                .setDefaultRequestConfig(RequestConfig.custom()
                        .setAuthenticationEnabled(false)
                        .setConnectionRequestTimeout(Timeout.ofSeconds(5))
                        .setResponseTimeout(Timeout.of(timeout))
                        .build())
                .disableRedirectHandling()
                .disableAutomaticRetries()
                .disableCookieManagement()
                .disableContentCompression()
                .build();
    }

    @Override
    public void close() {
        client.close(CloseMode.IMMEDIATE);
    }

    @Override
    public Reply respond(Connection connection, Prompt prompt, Consumer<String> delta) throws InterruptedException {
        if (connection == null
                || !connection.apiKey().matches("[!-~]{1,4096}")
                || !connection.model().matches("[!-~]{1,128}")) throw AgentException.unavailable();
        var endpoint = testEndpoint != null ? testEndpoint : ModelEndpoint.responses(connection.baseUrl());
        var body = json.createObjectNode()
                .put("model", connection.model())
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
        var request = new HttpPost(endpoint);
        request.setHeader("Authorization", "Bearer " + connection.apiKey());
        request.setEntity(new ByteArrayEntity(json.writeValueAsBytes(body), ContentType.APPLICATION_JSON));
        // 总期限覆盖 DNS、建连和流的最后一个字节，不能靠持续发送零碎数据延长。
        var reader = new FutureTask<>(() -> read(request, delta));
        Thread.startVirtualThread(reader);
        try {
            return reader.get(timeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            throw timeout();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof AgentException error) throw error;
            if (e.getCause() instanceof SocketTimeoutException) throw timeout();
            if (e.getCause() instanceof UnknownHostException) throw failure("无法解析为公网地址，请检查模型连接中的 Base URL。");
            throw failure();
        } finally {
            reader.cancel(true);
            request.cancel();
        }
    }

    private Reply read(HttpPost request, Consumer<String> delta) throws IOException {
        var response = CloseableHttpResponse.adapt(client.executeOpen(null, request, null));
        try {
            switch (response.getCode()) {
                case 200 -> {}
                case 401, 403 -> throw failure("模型服务拒绝访问，请检查 API Key 和模型权限。");
                case 404 -> throw failure("未找到模型或 Responses 接口，请检查 Base URL 和模型名称。");
                case 429 -> throw failure("模型服务受限，请检查可用额度或稍后重试。");
                default -> throw failure();
            }
            var contentType = response.getFirstHeader("Content-Type");
            if (contentType == null
                    || !"text/event-stream"
                            .equalsIgnoreCase(
                                    contentType.getValue().split(";", 2)[0].strip())
                    || response.getEntity() == null) throw failure();
            var stream = response.getEntity().getContent();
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
        } finally {
            // SSE 可在完成事件后继续传输。直接断开，避免自动排空未设上限的剩余正文。
            response.close(CloseMode.IMMEDIATE);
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
        return failure("模型没有返回完整结果，未执行本轮新操作。");
    }

    private AgentException failure(String message) {
        return new AgentException(FailureKind.UPSTREAM_FAILURE, "AGENT_MODEL_FAILED", message);
    }

    private AgentException timeout() {
        return new AgentException(FailureKind.TIMEOUT, "AGENT_MODEL_TIMEOUT", "模型响应超时，已停止本轮。");
    }
}
