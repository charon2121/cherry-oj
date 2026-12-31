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
import javax.net.ssl.SSLException;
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
    public Reply respond(Connection connection, Prompt prompt) throws InterruptedException {
        if (connection == null
                || !connection.apiKey().matches("[!-~]{1,4096}")
                || !connection.model().matches("[!-~]{1,128}")) throw AgentException.unavailable();
        var configured = ModelEndpoint.responses(connection.baseUrl());
        var endpoint = testEndpoint != null ? testEndpoint : configured;
        var body = json.createObjectNode()
                .put("model", connection.model())
                .put("store", false)
                .put("stream", true)
                .put("instructions", prompt.instructions())
                .put("max_output_tokens", prompt.outputLimit());
        // 兼容网关可能转发到不同模型；只有官方端点上已确认支持的模型才附带该字段。
        if ("api.deepseek.com".equals(configured.getHost())
                && configured.getPort() == -1
                && (connection.model().equals("deepseek-v4-pro")
                        || connection.model().equals("deepseek-flash"))) {
            switch (prompt.turn()) {
                case DIALOGUE, COORDINATION, RECOVERY ->
                    body.putObject("reasoning").put("effort", "none");
                case AUTHORING -> body.putObject("reasoning").put("effort", "low");
                case STANDARD -> {
                    /* 保持供应商默认值。 */
                }
            }
        }
        if (prompt.turn() == AgentModel.Turn.COORDINATION) body.put("tool_choice", "required");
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
        var reader = new FutureTask<>(() -> read(request));
        Thread.startVirtualThread(reader);
        JsonNode event;
        try {
            event = reader.get(timeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            throw timeout();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof AgentException error) throw error;
            if (e.getCause() instanceof SocketTimeoutException) throw timeout();
            if (e.getCause() instanceof UnknownHostException) throw failure("无法解析为公网地址，请检查模型连接中的 Base URL。");
            if (e.getCause() instanceof SSLException) throw failure("无法建立安全连接，请检查模型服务证书。");
            if (e.getCause() instanceof IOException) throw disconnected();
            throw failure();
        } finally {
            reader.cancel(true);
            request.cancel();
        }
        // 网络期限只覆盖读取。先独立提交供应商给出的用量，再校验内容，不能把记账故障误判为模型格式错误。
        var response = event.path("response");
        var usage = response.path("usage");
        boolean completed = "response.completed".equals(event.path("type").asString(""));
        if (!completed && !usage.isObject()) throw rejected(event, 0, 0);
        int input = tokens(usage.path("input_tokens"));
        int output = tokens(usage.path("output_tokens"));
        prompt.usage().record(input, output);
        if (!completed) throw rejected(event, input, output);
        try {
            return complete(response, input, output);
        } catch (JacksonException | IllegalArgumentException invalid) {
            throw failure();
        }
    }

    private JsonNode read(HttpPost request) throws IOException {
        var response = CloseableHttpResponse.adapt(client.executeOpen(null, request, null));
        try {
            switch (response.getCode()) {
                case 200 -> {}
                case 400, 422 -> throw failure("模型服务拒绝了请求，请检查模型是否支持 Responses 和工具调用。");
                case 401, 403 -> throw failure("模型服务拒绝访问，请检查 API Key 和模型权限。");
                case 404 -> throw failure("未找到模型或 Responses 接口，请检查 Base URL 和模型名称。");
                case 429 -> throw failure("模型服务受限，请检查可用额度或稍后重试。");
                case 408, 500, 502, 503, 504 -> {
                    var retry = response.getFirstHeader("x-should-retry");
                    boolean transientError = (retry == null || !"false".equalsIgnoreCase(retry.getValue()))
                            && !response.containsHeader("Retry-After");
                    throw new ModelFailure(
                            "MODEL_HTTP_" + response.getCode(),
                            "模型服务暂时不可用（HTTP " + response.getCode() + "），未执行本轮新操作。请稍后再试。",
                            transientError,
                            0,
                            0);
                }
                default -> throw failure("模型服务返回 HTTP " + response.getCode() + "，请检查模型连接。");
            }
            var contentType = response.getFirstHeader("Content-Type");
            if (contentType == null
                    || !"text/event-stream"
                            .equalsIgnoreCase(
                                    contentType.getValue().split(";", 2)[0].strip())
                    || response.getEntity() == null) throw failure("模型服务没有返回 Responses 事件流，请检查接口兼容性。");
            var stream = response.getEntity().getContent();
            var line = new ByteArrayOutputStream();
            var data = new StringBuilder();
            int remaining = MAX_STREAM_BYTES;
            var buffer = new byte[8192];
            boolean afterCr = false;
            for (int count; (count = stream.read(buffer)) != -1; ) {
                if ((remaining -= count) < 0) throw failure("模型响应超过 4 MiB，请缩小本次任务范围。");
                for (int i = 0; i < count; i++) {
                    if (afterCr && buffer[i] == '\n') {
                        afterCr = false;
                        continue;
                    }
                    afterCr = buffer[i] == '\r';
                    if (!afterCr && buffer[i] != '\n') {
                        line.write(buffer[i]);
                        continue;
                    }
                    String value = line.toString(StandardCharsets.UTF_8).stripTrailing();
                    line.reset();
                    if (value.startsWith("data:"))
                        data.append(value.substring(5).stripLeading()).append('\n');
                    if (!value.isEmpty() || data.isEmpty()) continue;
                    if ("[DONE]".equals(data.toString().strip())) throw disconnected();
                    JsonNode event = json.readTree(data.toString());
                    data.setLength(0);
                    switch (event.path("type").asString("")) {
                        case "response.completed", "error", "response.failed", "response.incomplete" -> {
                            return event;
                        }
                        default -> {
                            /* 只接收完整的最终文本与工具参数。 */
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
        throw disconnected();
    }

    private ModelFailure disconnected() {
        return new ModelFailure("MODEL_DISCONNECTED", "模型连接中断，请稍后再试。", true, 0, 0);
    }

    private ModelFailure rejected(JsonNode event, int input, int output) {
        var response = event.path("response");
        String code = response.at("/incomplete_details/reason")
                .asString(response.at("/error/code").asString(event.path("code").asString("")));
        return switch (code) {
            case "server_error", "overloaded", "server_is_overloaded" ->
                new ModelFailure("MODEL_BUSY", "模型服务繁忙，请稍后再试。", true, input, output);
            case "max_output_tokens" ->
                new ModelFailure(ModelFailure.OUTPUT_LIMIT, "模型达到单次输出上限，未执行不完整的操作。", true, input, output);
            case "content_filter", "content_policy_violation" ->
                new ModelFailure("MODEL_FILTERED", "模型服务限制了本次内容，请调整请求。", false, input, output);
            case "rate_limit_exceeded", "insufficient_quota" ->
                new ModelFailure("MODEL_QUOTA", "模型服务受限，请检查可用额度或稍后重试。", false, input, output);
            case "context_length_exceeded" ->
                new ModelFailure("MODEL_CONTEXT", "上下文超过模型限制，请切换到支持更长上下文的模型。", false, input, output);
            default -> new ModelFailure("MODEL_REJECTED", "模型未能完成请求，请检查模型服务的运行状态。", false, input, output);
        };
    }

    private Reply complete(JsonNode response, int input, int output) {
        if (!"completed".equals(response.path("status").asString(""))
                || !response.path("output").isArray()) throw failure();
        var calls = new ArrayList<Call>();
        var text = new StringBuilder();
        for (var item : response.required("output")) {
            if (item.has("status") && !"completed".equals(item.path("status").asString("")))
                throw new ModelFailure("MODEL_PARTIAL_ITEM", "模型返回了未完成的内容，请稍后再试。", true, input, output);
            switch (item.path("type").asString("")) {
                case "function_call" -> {
                    if (!item.path("name").isString()
                            || !item.path("arguments").isString()
                            || !item.required("name").asString().matches("^[a-z][a-z0-9_]{0,63}$")
                            || item.required("arguments").asString().length() > 65536) throw failure();
                    if (calls.size() >= 8)
                        throw new ModelFailure("MODEL_TOOL_LIMIT", "本轮超过 8 项工具调用，未执行这批操作。请拆分任务。", true, input, output);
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
        if (text.toString().isBlank() && calls.isEmpty())
            throw new ModelFailure("MODEL_EMPTY", "模型没有给出回复，请稍后再试。", true, input, output);
        if (text.length() > 65536) throw new ModelFailure("MODEL_TEXT_LIMIT", "模型回复过长，请分步提问。", false, input, output);
        return new Reply(text.toString(), List.copyOf(calls), input, output);
    }

    private int tokens(JsonNode node) {
        if (!node.isIntegralNumber() || !node.canConvertToInt() || node.intValue() < 0 || node.intValue() > 10000000)
            throw failure("模型服务没有提供有效的用量信息，未执行本轮新操作。");
        return node.intValue();
    }

    private AgentException failure() {
        return failure("模型服务返回的 Responses 数据格式异常，未执行本轮新操作。");
    }

    private AgentException failure(String message) {
        return new AgentException(FailureKind.UPSTREAM_FAILURE, "AGENT_MODEL_FAILED", message);
    }

    private AgentException timeout() {
        return new ModelFailure(ModelFailure.TIMEOUT, "模型响应超时，未执行本轮新操作。", true, 0, 0);
    }
}
