package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.cherryoj.judging.formal.EventJudge;
import com.cherryoj.messaging.TaskMessage.Kind;
import com.cherryoj.messaging.TaskOutbox;
import com.cherryoj.submission.api.SubmissionDtos.View;
import com.cherryoj.submission.persistence.SubmissionRecords;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;

class TaskHttpTests extends BrowserHttpTest {
    private static final String TOKEN = UUID.randomUUID().toString();
    private static final String SECRET = UUID.randomUUID().toString();
    private static final String ROOT = "/api/admin/problems";
    private static final String SUBMISSIONS = "/api/submissions";
    private static final String DIGEST = "70affe3eac90c681ccc5d31a5b99b5da92666b85bf1c3224888004adb83e2c16";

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
        properties.add("cherry.tasks.mysql-host", MYSQL::getHost);
        properties.add("cherry.tasks.mysql-port", () -> MYSQL.getMappedPort(3306));
        properties.add("cherry.tasks.replication-user", () -> "root");
        properties.add("cherry.tasks.replication-password", MYSQL::getPassword);
        properties.add("cherry.tasks.server-id", () -> 14228);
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
            cp "$(dirname "$0")/candidate.zip" "$4/testdata.zip"
            echo '{"schemaVersion":1,"mode":"ANSWERS_ONLY","stage":"EXPORT","status":"SUCCEEDED","testDataDigest":"%s",
                  "testcaseCount":2,"languages":[{"languageId":"cpp","status":"NOT_RUN","verdict":"RAN"}]}' > "$4/result.json"
            echo fixture > "$4/report.txt"
            """.formatted(DIGEST));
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

    @Test
    void browserRoutesMatchOpenApi(
            @Autowired @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping mappings)
            throws IOException {
        var paths = JSON.readTree(Files.readString(Path.of("../../../contracts/web-api.openapi.json")))
                .path("paths");
        var expected = new TreeSet<String>();
        for (var path : paths.propertyNames()) {
            for (var method : paths.get(path).propertyNames()) {
                if (Set.of("get", "post", "delete", "put", "patch", "head", "options", "trace")
                        .contains(method)) expected.add(route(method.toUpperCase(Locale.ROOT), path));
            }
        }
        var actual = new TreeSet<String>();
        for (var mapping : mappings.getHandlerMethods().keySet()) {
            for (var path : mapping.getPatternValues()) {
                if (!path.startsWith("/api/")) continue;
                for (var method : mapping.getMethodsCondition().getMethods()) actual.add(route(method.name(), path));
            }
        }
        assertThat(actual).isNotEmpty().isEqualTo(expected);
    }

    private static String route(String method, String path) {
        return method + " " + path.replaceAll("[{][^}]+[}]", "{}");
    }

    @Test
    @Transactional
    void expiredLeaseCanOnlyScheduleOneRetryAndDeadlineClosesBothRecords(
            @Autowired SubmissionRecords submissions, @Autowired EventJudge judge, @Autowired TaskOutbox events) {
        // 整个测试回滚，模拟过期的事件不会出现在 binlog 中。
        var accepted = Instant.now().minusSeconds(1);
        var at = LocalDateTime.ofInstant(accepted, ZoneOffset.UTC);
        var id = UUID.randomUUID().toString();
        var problem = UUID.randomUUID().toString();
        var view = new View(
                id, problem, "A + B", "cpp", "PENDING", accepted, null, null, null, null, null, null, null, null);
        submissions.put(id, UUID.randomUUID().toString(), problem, JSON.writeValueAsString(view), "fixture", at);
        var task = judge.create(id, accepted, 41_000_000_000L, "1".repeat(32), "2".repeat(16));
        events.enqueue(Kind.JUDGE, task, 1, at);
        var first = judge.inspect(task, 1, true).claimed();
        assertThat(first).isNotNull();
        assertThat(judge.inspect(task, 1, true).claimed()).isNull();
        jdbc.update("UPDATE judge_attempt SET node_id='worker' WHERE task_id=?", task);
        jdbc.update("UPDATE judge_task SET lease_until=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE id=?", task);
        assertThat(judge.inspect(task, 1, false)).isNull();
        assertThat(judge.inspect(task, 1, true)).isNull();
        assertThat(judge.renew(first, Duration.ofSeconds(30))).isFalse();
        assertThat(judge.failedNodeIds(task)).isEmpty();
        assertThat(jdbc.queryForObject(
                        "SELECT status FROM judge_attempt WHERE task_id=? AND error_code='LEASE_EXPIRED'",
                        String.class,
                        task))
                .isEqualTo("ABANDONED");
        var open = "SELECT attempt_no FROM task_outbox WHERE task_id=UUID_TO_BIN(?) AND settled_at IS NULL";
        assertThat(jdbc.queryForList(open, Integer.class, task)).containsExactly(2);
        jdbc.update(
                "UPDATE judge_task SET created_at=UTC_TIMESTAMP(6)-INTERVAL 10 MINUTE, deadline_at=UTC_TIMESTAMP(6) WHERE id=?",
                task);
        assertThat(judge.inspect(task, 2, false)).isNull();
        assertThat(judge.inspect(task, 2, true)).isNull();
        assertThat(jdbc.queryForList(open, Integer.class, task)).isEmpty();
        assertThat(jdbc.queryForObject(
                        "SELECT read_model->>'$.verdict' FROM submission WHERE id=? AND status='DONE'",
                        String.class,
                        id))
                .isEqualTo("SE");
    }

    private Browser owner() throws Exception {
        var admin = administrator();
        admin.expected = admin.id;
        return admin;
    }

    private String draft(Browser admin, String slug) throws Exception {
        var p = admin.post(
                ROOT,
                Map.of("slug", slug, "title", "A + B", "difficulty", "EASY", "codeMode", "ACM", "languageId", "cpp"),
                201);
        return ROOT + "/" + p.at("/data/id").asString();
    }

    @Test
    void authoringRequiresExplicitApplication() throws Exception {
        var admin = owner();
        String path = draft(admin, "build-sum");
        var jobs = path + "/authoring/jobs";
        var plan = JSON.readTree("""
            {"kind":"BUILD","rowVersion":0,"input":{"mode":"ANSWERS_ONLY","languageId":"cpp","referenceSource":"reference",
            "limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000},
            "cases":[{"name":"sample","input":"2 3\\n"},{"name":"negative","input":"-3 -2\\n"}]}}
            """);
        var created = admin.post(jobs, plan, 202);
        var id = created.at("/data/job/id").asString();
        await().atMost(Duration.ofSeconds(20))
                .untilAsserted(() -> assertThat(admin.get(jobs + "/" + id, 200)
                                .at("/data/job/status")
                                .asString())
                        .isEqualTo("SUCCEEDED"));
        var candidate = admin.get(jobs + "/" + id + "/candidate?testDataDigest=" + DIGEST + "&ordinal=1", 200);
        assertThat(candidate.at("/data/testDataDigest").asString()).isEqualTo(DIGEST);
        assertThat(admin.get(jobs + "/" + id, 200)
                        .at("/data/appliedTestDataDigest")
                        .isMissingNode())
                .isTrue();
        var apply = Map.of("rowVersion", 0, "testDataDigest", DIGEST, "mode", "REPLACE");
        var target = jobs + "/" + id + "/apply";
        var applied = admin.post(target, apply, 200).at("/data");
        assertThat(applied.at("/digest").asString()).isEqualTo(DIGEST);
        assertThat(admin.post(target, apply, 200).at("/data")).isEqualTo(applied);
        assertThat(admin.get(jobs + "/" + id, 200)
                        .at("/data/appliedTestDataDigest")
                        .asString())
                .isEqualTo(DIGEST);
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM task_outbox WHERE kind='AUTHORING' AND settled_at IS NOT NULL",
                        Integer.class))
                .isOne();
    }

    @Test
    void deliveryThroughSubmissionAndTrial() throws Exception {
        var admin = owner();
        String path = draft(admin, "official-sum");
        var problem = path.substring(ROOT.length() + 1);
        admin.patch(path, ProblemHttpTests.content("official-sum"), 200);
        var data = JSON.readTree("""
            {"baseDigest":null,"testcases":[{"name":"one","input":"2 3","output":"5"}]}
            """);
        String digest =
                admin.patch(path + "/test-data", data, 200).at("/data/digest").asString();
        var limits = JSON.readTree("""
            {"languageId":"cpp","kind":"BASE","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,"testDataDigest":"%s","expectedCalibrationId":null}
            """.formatted(digest));
        admin.request("PUT", path + "/limits", limits, 204);
        var judge = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var formal = new AtomicInteger();
        var retried = new AtomicInteger();
        var originalLocation = new java.util.concurrent.atomic.AtomicReference<String>();
        judge.createContext("/judge", exchange -> {
            try (exchange) {
                var request = JSON.readTree(exchange.getRequestBody());
                boolean trial = request.get("mode").asString().equals("trial");
                if (!trial) {
                    formal.incrementAndGet();
                    String location = request.get("testDataLocation").asString();
                    originalLocation.compareAndSet(null, location);
                    if (!location.equals(originalLocation.get())) {
                        exchange.sendResponseHeaders(400, -1);
                        return;
                    }
                    if (request.get("source").asString().equals("retry") && retried.incrementAndGet() == 1) {
                        exchange.sendResponseHeaders(503, -1);
                        return;
                    }
                }
                byte[] body = (trial ? """
                    {"score":0,"verdict":"RAN","cpuNs":5,"memoryBytes":2048,
                     "testcaseResults":[{"idx":1,"verdict":"RAN","cpuNs":5,"memoryBytes":2048,
                     "output":{"excerpt":"5","bytes":1},"stderr":{"excerpt":"","bytes":0}}]}
                    """ : """
                    {"score":100,"verdict":"AC","cpuNs":5,"memoryBytes":2048,"testDataDigest":"%s",
                     "testcaseResults":[{"idx":1,"verdict":"AC","cpuNs":5,"memoryBytes":2048}]}
                    """.formatted(digest)).getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        judge.start();
        try {
            register(judge.getAddress().getPort());
            assertThat(admin.get("/api/admin/judging/judge-nodes", 200)
                            .at("/data/items/0/online")
                            .asBoolean())
                    .isTrue();
            admin.post(
                    path + "/publish",
                    Map.of(
                            "rowVersion",
                            admin.get(path, 200).at("/data/rowVersion").longValue()),
                    200);
            var user = participant(admin);
            var trial = Map.of("problemId", problem, "languageId", "cpp", "source", "private code", "inputText", "2 3");
            for (int i = 0; i < 2; i++) {
                var result = user.post("/api/custom-runs", trial, 200);
                assertThat(result.at("/data/status").asString()).isEqualTo("COMPLETED");
                assertThat(result.at("/data/stdout/text").asString()).isEqualTo("5");
            }
            assertThat(user.get(SUBMISSIONS + "?scope=ALL", 200).at("/data").size())
                    .isZero();
            String key = UUID.randomUUID().toString();
            var body = Map.of("problemId", problem, "languageId", "cpp", "source", "private code");
            user.expected = admin.id;
            user.request("POST", SUBMISSIONS, body, 409, "Idempotency-Key", key);
            user.expected = user.id;
            var created = user.request("POST", SUBMISSIONS, body, 201, "Idempotency-Key", key);
            var id = created.at("/data/id").asString();
            assertThat(user.request("POST", SUBMISSIONS, body, 200, "Idempotency-Key", key)
                            .at("/data/id")
                            .asString())
                    .isEqualTo(id);
            var detail = SUBMISSIONS + "/" + id;
            await().atMost(Duration.ofSeconds(25))
                    .untilAsserted(() -> assertThat(
                                    user.get(detail, 200).at("/data/verdict").asString("pending"))
                            .isEqualTo("AC"));
            assertThat(user.get("/api/submission-requests/" + key, 200)
                            .at("/data/id")
                            .asString())
                    .isEqualTo(id);
            assertThat(user.get(SUBMISSIONS + "?scope=ALL&verdict=AC", 200)
                            .at("/data/0/id")
                            .asString())
                    .isEqualTo(id);
            assertThat(user.get(SUBMISSIONS + "/progress?problemId=" + problem, 200)
                            .at("/data/items/0/status")
                            .asString())
                    .isEqualTo("SOLVED");
            assertThat(user.get(detail + "/source", 200).at("/data/source").asString())
                    .isEqualTo("private code");
            admin.get(detail, 404);
            admin.get(detail + "/source", 404);
            assertThat(formal).hasValue(1);
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM task_outbox WHERE kind='JUDGE' AND settled_at IS NOT NULL",
                            Integer.class))
                    .isOne();
            assertThat(jdbc.queryForObject("SELECT test_data_digest FROM judge_attempt", String.class))
                    .isEqualTo(digest);
            // 队列不可达时仍可受理，恢复后按原指纹执行。第一次派发返回繁忙，第二次才成功。
            assertThat(BROKER.execInContainer("rabbitmqctl", "stop_app").getExitCode())
                    .isZero();
            String next;
            try {
                var retryBody = Map.of("problemId", problem, "languageId", "cpp", "source", "retry");
                next = user.request(
                                "POST",
                                SUBMISSIONS,
                                retryBody,
                                201,
                                "Idempotency-Key",
                                UUID.randomUUID().toString())
                        .at("/data/id")
                        .asString();
                var current = admin.get(path + "/limits", 200)
                        .at("/data/languages/0/calibrationId")
                        .asString();
                var changed = JSON.readTree("""
                    {"baseDigest":"%s","testcases":[{"name":"new","input":"1 4","output":"5"}]}
                    """.formatted(digest));
                admin.request(
                        "PATCH",
                        path + "/test-data",
                        changed,
                        200,
                        "X-Test-Data-Base",
                        digest,
                        "X-Reuse-Limits",
                        current);
                assertThat(user.get(SUBMISSIONS + "/" + next, 200)
                                .at("/data/status")
                                .asString())
                        .isEqualTo("PENDING");
            } finally {
                assertThat(BROKER.execInContainer("rabbitmqctl", "start_app").getExitCode())
                        .isZero();
            }
            await().atMost(Duration.ofSeconds(25))
                    .untilAsserted(() -> assertThat(user.get(SUBMISSIONS + "/" + next, 200)
                                    .at("/data/verdict")
                                    .asString("pending"))
                            .isEqualTo("AC"));
            assertThat(retried).hasValue(2);
            assertThat(jdbc.queryForList("""
                SELECT a.attempt_no FROM judge_attempt a JOIN judge_task t ON a.task_id=t.id
                WHERE t.submission_id=? ORDER BY a.attempt_no
                """, Integer.class, next)).containsExactly(1, 2);
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM task_outbox WHERE kind='JUDGE' AND settled_at IS NULL",
                            Integer.class))
                    .isZero();
        } finally {
            judge.stop(0);
        }
    }

    private Browser participant(Browser admin) throws Exception {
        var created = admin.post("/api/admin/users", Map.of("username", "solver"), 201);
        var password = created.at("/data/temporaryPassword").asString();
        var replacement = "Aa2!" + UUID.randomUUID();
        var user = new Browser();
        user.csrf();
        user.login("solver", password);
        user.post("/api/auth/password/change", Map.of("currentPassword", password, "newPassword", replacement), 204);
        user.csrf();
        user.login("solver", replacement);
        user.expected = user.id;
        return user;
    }

    private void register(int endpoint) throws Exception {
        var body = Map.of(
                "nodeId",
                "standin",
                "sessionId",
                UUID.randomUUID().toString(),
                "endpoint",
                "http://127.0.0.1:" + endpoint,
                "languages",
                List.of("cpp"),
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
