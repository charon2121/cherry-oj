package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.*;
import java.util.zip.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;

abstract class TaskBrowserHttpTest extends BrowserHttpTest {
    static final String TOKEN = UUID.randomUUID().toString();
    private static final String SECRET = UUID.randomUUID().toString();
    // 答案模式沿用输入顺序 sample、negative。独立验题按名称排序，判题顺序参与指纹。
    static final String DIGEST = "70affe3eac90c681ccc5d31a5b99b5da92666b85bf1c3224888004adb83e2c16";
    static final String VERIFIED_DIGEST = "223758d136ec7059c3f71f939cf917f6261438d1d16376d932566fc2ffe19909";

    @Container
    static final GenericContainer<?> BROKER = new GenericContainer<>("rabbitmq:4.2-alpine")
            .withEnv("RABBITMQ_DEFAULT_USER", "cherry")
            .withEnv("RABBITMQ_DEFAULT_PASS", SECRET)
            .withExposedPorts(5672)
            .waitingFor(Wait.forLogMessage(".*Server startup complete.*", 1));

    @Autowired
    JdbcTemplate jdbc;

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry properties) throws IOException {
        properties.add("cherry.tasks.enabled", () -> true);
        properties.add("cherry.custom-run.enabled", () -> true);
        properties.add(
                "cherry.tasks.rabbit-uri",
                () -> "amqp://cherry:" + SECRET + "@" + BROKER.getHost() + ":" + BROKER.getMappedPort(5672));
        properties.add("cherry.judging.node.enabled", () -> true);
        properties.add("cherry.judging.node.control-token", () -> TOKEN);
        // 模拟节点只注册一次，不发心跳。让租约覆盖两次提交和 RabbitMQ 停启，单独验证消息恢复。
        properties.add("cherry.judging.node.lease-duration", () -> "2m");
        properties.add("cherry.problem.authoring.openai-api-key", () -> "");
        var root = Files.createDirectories(storage.resolve("fixtures"));
        // 仅返回固定的测试产物，绝不执行上传的参考解。
        var binary = Files.writeString(root.resolve("build"), """
            #!/bin/sh
            set -eu
            mkdir "$4"
            if grep -q '"mode":"GENERATE_CASES"' "$2"; then
                grep -q '"generatorSource"' "$2"
                grep -q '"generatorInput"' "$2"
                if grep -q 'broken-generator' "$2"; then
                    echo '{"schemaVersion":1,"mode":"GENERATE_CASES","stage":"GENERATOR","status":"FAILED",
                          "detail":"sensitive-diagnostic","languages":[]}' > "$4/result.json"
                    echo private-log > "$4/report.txt"
                    exit 1
                fi
                echo '{"schemaVersion":1,"mode":"GENERATE_CASES","stage":"EXPORT","status":"SUCCEEDED","testDataDigest":"%1$s",
                      "testcaseCount":2,"languages":[{"languageId":"cpp","status":"NOT_RUN","verdict":"RAN"}]}' > "$4/result.json"
            elif grep -q ANSWERS_ONLY "$2"; then
                echo '{"schemaVersion":1,"mode":"ANSWERS_ONLY","stage":"EXPORT","status":"SUCCEEDED","testDataDigest":"%1$s",
                      "testcaseCount":2,"languages":[{"languageId":"cpp","status":"NOT_RUN","verdict":"RAN"}]}' > "$4/result.json"
            else
                grep -q '"generatorSource"' "$2"
                grep -q '"wrongSolutions"' "$2"
                echo '{"schemaVersion":1,"stage":"EXPORT","status":"SUCCEEDED","testDataDigest":"%2$s",
                      "testcaseCount":2,"languages":[{"languageId":"cpp","status":"PASSED","verdict":"AC"}]}' > "$4/result.json"
            fi
            cp "$(dirname "$0")/candidate.zip" "$4/testdata.zip"
            echo fixture > "$4/report.txt"
            """.formatted(DIGEST, VERIFIED_DIGEST));
        Files.setPosixFilePermissions(binary, PosixFilePermissions.fromString("rwx------"));
        try (var zip = new ZipOutputStream(Files.newOutputStream(root.resolve("candidate.zip")))) {
            for (var f : Map.of(
                            "sample.in", "2 3\n", "sample.out", "5\n", "negative.in", "-3 -2\n", "negative.out", "-5\n")
                    .entrySet()) {
                zip.putNextEntry(new ZipEntry(f.getKey()));
                zip.write(f.getValue().getBytes(java.nio.charset.StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        properties.add("cherry.problem.authoring.binary", binary::toString);
        properties.add("cherry.problem.authoring.work-root", root::toString);
        properties.add("cherry.problem.authoring.toolchain-root", root::toString);
        properties.add("cherry.problem.authoring.judge-url", () -> "http://127.0.0.1:1");
    }

    static final String ROOT = "/api/admin/problems";

    String draft(Browser admin, String slug) throws Exception {
        var p = admin.post(
                ROOT,
                Map.of("slug", slug, "title", "A + B", "difficulty", "EASY", "codeMode", "ACM", "languageId", "cpp"),
                201);
        return ROOT + "/" + p.at("/data/id").asString();
    }

    void register(int endpoint) throws Exception {
        register(endpoint, List.of("cpp"));
    }

    void register(int endpoint, List<String> languages) throws Exception {
        var body = Map.of(
                "nodeId",
                "standin",
                "sessionId",
                UUID.randomUUID().toString(),
                "endpoint",
                "http://127.0.0.1:" + endpoint,
                "languages",
                languages,
                "clockRatio",
                10,
                "parallelism",
                1,
                "queueSize",
                1);
        var request = HttpRequest.newBuilder(
                        URI.create("http://127.0.0.1:" + port + "/internal/judge-nodes/v1/register"))
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + TOKEN)
                .POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(body)))
                .build();
        assertThat(CLIENT.send(request, HttpResponse.BodyHandlers.discarding()).statusCode())
                .isEqualTo(200);
    }
}
