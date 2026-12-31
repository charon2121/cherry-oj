package com.cherryoj.agent.model;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 只监听回环，逐轮给定最终结果。浏览器和消费者仍走生产的 HTTP 流解析及队列。 */
public final class LocalResponses implements AgentModel, AutoCloseable {
    public record Answer(String text, List<Call> calls, CountDownLatch gate, boolean disconnect, boolean truncated) {}

    public final Queue<JsonNode> requests = new ConcurrentLinkedQueue<>();
    public final Queue<Usage> receipts = new ConcurrentLinkedQueue<>();
    public final Queue<String> addresses = new ConcurrentLinkedQueue<>();
    public final Queue<String> authorizations = new ConcurrentLinkedQueue<>();
    private final Queue<java.util.function.Function<JsonNode, Answer>> answers = new ConcurrentLinkedQueue<>();
    private final HttpServer server;
    private final ResponsesModel model;

    public LocalResponses(ObjectMapper json) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/v1/responses", exchange -> {
            try (exchange) {
                var request = json.readTree(exchange.getRequestBody().readAllBytes());
                authorizations.add(exchange.getRequestHeaders().getFirst("Authorization"));
                requests.add(request);
                var respond = answers.poll();
                if (respond == null
                        || request.path("store").asBoolean(true)
                        || !request.path("stream").asBoolean(false)) {
                    exchange.sendResponseHeaders(400, -1);
                    return;
                }
                Answer answer = respond.apply(request);
                exchange.getResponseHeaders().add("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, 0);
                var stream = exchange.getResponseBody();
                var output = new ArrayList<Object>();
                if (!answer.text().isEmpty()) {
                    write(
                            stream,
                            json.writeValueAsString(
                                    Map.of("type", "response.output_text.delta", "delta", answer.text())));
                    output.add(Map.of(
                            "type",
                            "message",
                            "content",
                            List.of(Map.of("type", "output_text", "text", answer.text()))));
                }
                if (answer.truncated()) {
                    write(stream, """
                        {"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"},"usage":{"input_tokens":19,"output_tokens":101}}}
                        """.strip());
                    return;
                }
                if (answer.disconnect()) {
                    write(stream, """
                            {"type":"response.function_call_arguments.done","arguments":"{}"}
                            """.strip());
                    return;
                }
                if (answer.gate() != null) {
                    try {
                        if (!answer.gate().await(20, TimeUnit.SECONDS)) return;
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
                for (var call : answer.calls())
                    output.add(Map.of("type", "function_call", "name", call.name(), "arguments", call.arguments()));
                write(
                        stream,
                        json.writeValueAsString(Map.of(
                                "type",
                                "response.completed",
                                "response",
                                Map.of(
                                        "status",
                                        "completed",
                                        "output",
                                        output,
                                        "usage",
                                        Map.of("input_tokens", 30, "output_tokens", 15)))));
            }
        });
        server.start();
        model = new ResponsesModel(
                json,
                URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/responses"),
                Duration.ofSeconds(24));
    }

    private void write(OutputStream stream, String data) throws IOException {
        stream.write(("data: " + data + "\n\n").getBytes(StandardCharsets.UTF_8));
        stream.flush();
    }

    public void answer(String text, Call... calls) {
        answers.add(request -> new Answer(text, List.of(calls), null, false, false));
    }

    /** 依赖上一步工具返回的编号时，模拟模型从本轮收到的工作记录构造下一次调用。 */
    public void followUp(java.util.function.Function<JsonNode, Call> tool) {
        answers.add(request -> new Answer("", List.of(tool.apply(request)), null, false, false));
    }

    public CountDownLatch pause(String text, Call... calls) {
        var gate = new CountDownLatch(1);
        answers.add(request -> new Answer(text, List.of(calls), gate, false, false));
        return gate;
    }

    public void truncate() {
        answers.add(request -> new Answer("超长响应的部分内容", List.of(), null, false, true));
    }

    public void disconnect() {
        answers.add(request -> new Answer("断流前的片段", List.of(), null, true, false));
    }

    public void reset() {
        answers.clear();
        requests.clear();
        receipts.clear();
        addresses.clear();
        authorizations.clear();
    }

    @Override
    public Reply respond(Connection connection, Prompt prompt) throws InterruptedException {
        addresses.add(connection.baseUrl());
        receipts.add(prompt.usage());
        return model.respond(connection, prompt);
    }

    @Override
    public void close() {
        server.stop(0);
        model.close();
    }
}
