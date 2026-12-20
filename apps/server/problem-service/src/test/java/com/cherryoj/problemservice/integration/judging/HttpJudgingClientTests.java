package com.cherryoj.problemservice.integration.judging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.identity.token.CallToken;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.PublicKeyDirectory;
import com.cherryoj.identity.token.ServiceKeys;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.identity.token.testing.TestCallTokens;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.config.JudgingClientProperties;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class HttpJudgingClientTests {
    private HttpServer server;

    @AfterEach
    void stopServer() {
        if (server != null) server.stop(0);
    }

    @Test
    void signsACallForTheAdminAndSendsTraceAndTheTestDataAddressAndDigestInTheBody() throws Exception {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> traceparent = new AtomicReference<>();
        AtomicReference<String> contentType = new AtomicReference<>();
        AtomicReference<byte[]> requestBody = new AtomicReference<>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/calibrations", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            traceparent.set(exchange.getRequestHeaders().getFirst("traceparent"));
            contentType.set(exchange.getRequestHeaders().getFirst("Content-Type"));
            requestBody.set(exchange.getRequestBody().readAllBytes());
            respond(exchange, 200, """
                    {"id":"019c8e42-7f70-7000-8000-000000000011","problemId":"019c8e42-7f70-7000-8000-000000000010",
                     "languageId":"cpp","kind":"BASE","status":"VALID","cpuNs":1000000000,"memoryBytes":268435456,"clockNs":null,
                     "testDataDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                     "benchmarkSummary":null,"errorMessage":null,"createdAt":null,"updatedAt":null,"rowVersion":1}
                    """);
        });
        server.start();
        HttpJudgingClient client = client(Duration.ofSeconds(5));
        var request = new JudgingDtos.CalibrationRequest(
                "019c8e42-7f70-7000-8000-000000000010",
                "cpp",
                "BASE",
                "/srv/problem/p",
                "a".repeat(64),
                3,
                1_000_000_000L,
                268_435_456L,
                null,
                "int main() { return 0; }",
                null,
                null);

        var response = client.calibrate(
                request, null, TestCallTokens.ADMIN, "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01");

        assertThat(response.status()).isEqualTo("VALID");
        assertThat(response.testDataDigest()).isEqualTo("a".repeat(64));
        // 代表管理员调用：调用令牌由本服务签发，发给 judging-service，原样带上管理员
        var call = CallToken.verify(
                authorization.get().substring("Bearer ".length()),
                PublicKeyDirectory.load("classpath:test-service-identity"),
                ServiceNames.JUDGING,
                Instant.now());
        assertThat(call.caller()).isEqualTo(ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);
        assertThat(traceparent.get()).startsWith("00-");
        assertThat(contentType.get()).isEqualTo("application/json");
        assertThat(new String(requestBody.get(), StandardCharsets.UTF_8))
                .contains("\"testDataLocation\":\"/srv/problem/p\"", "\"testDataDigest\":\"" + "a".repeat(64) + "\"")
                .contains("\"testcaseCount\":3", "\"clockNs\":null")
                .doesNotContain("Bearer", "ersion", "referenceSolutionSource", "solutionPrefixLineCount");
    }

    @Test
    void preparingLimitsRequiresAnAdminButCleanupUsesOnlyTheServiceIdentity() throws Exception {
        String id = "019c8e42-7f70-7000-8000-000000000010";
        var group = "019c8e42-7f70-7000-8000-000000000012";
        var path = new AtomicReference<String>();
        var auth = new AtomicReference<String>();
        var body = new AtomicReference<byte[]>();
        var usage = new AtomicReference<String>("{\"inUse\":true}");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/", exchange -> {
            path.set(exchange.getRequestMethod() + " " + exchange.getRequestURI());
            auth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            body.set(exchange.getRequestBody().readAllBytes());
            if (exchange.getRequestMethod().equals("GET")) respond(exchange, 200, usage.get());
            else {
                exchange.sendResponseHeaders(204, -1);
                exchange.close();
            }
        });
        server.start();
        var client = client(Duration.ofSeconds(5));
        var keys = PublicKeyDirectory.load("classpath:test-service-identity");
        var request = new JudgingDtos.PrepareLimitsRequest(
                id,
                group,
                null,
                "a".repeat(64),
                "b".repeat(64),
                3,
                9,
                List.of("cpp"),
                List.of("019c8e42-7f70-7000-8000-000000000014"));
        client.prepareLimits(request, TestCallTokens.ADMIN, null);
        assertThat(path.get()).isEqualTo("POST /internal/admin/limits/prepare");
        assertThat(CallToken.verify(auth.get().substring(7), keys, ServiceNames.JUDGING, Instant.now())
                        .user())
                .contains(TestCallTokens.ADMIN);
        var sent = JsonMapper.builder().build().readTree(body.get());
        assertThat(sent.has("previousLimitSetId")).isFalse();
        assertThat(sent.required("limitSetId").asString()).isEqualTo(group);
        client.setLimits(
                new JudgingDtos.SetProblemLimitsRequest(id, "cpp", "BASE", 1, 2, null, "a".repeat(64), 3, 9, null),
                group,
                TestCallTokens.ADMIN,
                null);
        assertThat(path.get()).isEqualTo("PUT /internal/admin/limits?limitSetId=" + group);
        assertThat(client.testDataInUse(id, request.baseDigest())).isTrue();
        assertThat(path.get())
                .isEqualTo("GET /internal/judging/test-data-in-use?problemId=" + id + "&testDataDigest="
                        + request.baseDigest());
        assertThat(CallToken.verify(auth.get().substring(7), keys, ServiceNames.JUDGING, Instant.now())
                        .user())
                .isEmpty();
        usage.set("{\"inUse\":false}");
        assertThat(client.testDataInUse(id, request.baseDigest())).isFalse();
        for (String invalid : List.of(
                "{}", "{\"inUse\":\"false\"}", "{\"inUse\":false,\"extra\":0}", "{\"inUse\":true,\"inUse\":false}")) {
            usage.set(invalid);
            assertThatThrownBy(() -> client.testDataInUse(id, request.baseDigest()))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class, e -> assertThat(e.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
        }
    }

    @Test
    void manualLimitsSendOnlyTheCurrentDataFactsAndRequireAConfirmedSave() throws Exception {
        var target = new JudgingDtos.SetProblemLimitsRequest(
                "019c8e42-7f70-7000-8000-000000000010", "cpp", "BASE", 1000, 2000, null, "b".repeat(64), 7, 12, null);
        var authorization = new AtomicReference<String>();
        var request = new AtomicReference<String>();
        var body = new AtomicReference<byte[]>();
        var status = new AtomicReference<>(204);
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/limits", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            request.set(exchange.getRequestMethod() + " " + exchange.getRequestURI());
            body.set(exchange.getRequestBody().readAllBytes());
            if (status.get() == 204) {
                exchange.sendResponseHeaders(204, -1);
                exchange.close();
            } else {
                String code = status.get() == 409 ? "CALIBRATION_STATE_CONFLICT" : "LIMIT_ABOVE_PLATFORM";
                respond(exchange, status.get(), "{\"code\":\"" + code + "\",\"detail\":\"private\"}");
            }
        });
        server.start();
        var client = client(Duration.ofSeconds(2));
        client.setLimits(target, null, TestCallTokens.ADMIN, null);
        assertThat(request.get()).isEqualTo("PUT /internal/admin/limits");
        var bytes = JsonMapper.builder().build().readTree(body.get());
        assertThat(bytes.size()).isEqualTo(10);
        assertThat(bytes.required("testcaseCount").asInt()).isEqualTo(7);
        assertThat(bytes.required("expectedCalibrationId").isNull()).isTrue();
        assertThat(bytes.required("clockNs").isNull()).isTrue();
        assertThat(bytes.required("maxTestcaseIoBytes").asLong()).isEqualTo(12);
        assertThat(bytes.required("testDataDigest").asString()).isEqualTo(target.testDataDigest());
        var call = CallToken.verify(
                authorization.get().substring("Bearer ".length()),
                PublicKeyDirectory.load("classpath:test-service-identity"),
                ServiceNames.JUDGING,
                Instant.now());
        assertThat(call.caller()).isEqualTo(ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);
        status.set(409);
        assertThatThrownBy(() -> client.setLimits(target, null, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.code()).isEqualTo("JUDGING_STATE_CONFLICT");
                    assertThat(error.getMessage()).contains("刷新").doesNotContain("private");
                });
        status.set(400);
        assertThatThrownBy(() -> client.setLimits(target, null, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.status().value()).isEqualTo(422);
                    assertThat(error.code()).isEqualTo("JUDGING_VALIDATION_FAILED");
                    assertThat(error.getMessage())
                            .contains("平台上限", "整题执行预算", "测试点")
                            .doesNotContain("private");
                });
        status.set(200);
        assertThatThrownBy(() -> client.setLimits(target, null, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
    }

    @Test
    void overrideRemovalForwardsTheAdminAndOnlyAcceptsAnExplicitNoContentResponse() throws Exception {
        var target = new JudgingDtos.OverrideRemoval(
                "019c8e42-7f70-7000-8000-000000000010", "c", "019c8e42-7f70-7000-8000-000000000014", "b".repeat(64));
        var authorization = new AtomicReference<String>();
        var request = new AtomicReference<String>();
        var status = new AtomicReference<>(204);
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/calibrations", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            request.set(exchange.getRequestMethod() + " " + exchange.getRequestURI());
            if (status.get() == 204) {
                exchange.sendResponseHeaders(204, -1);
                exchange.close();
            } else respond(exchange, status.get(), "{}");
        });
        server.start();
        var client = client(Duration.ofSeconds(2));
        client.revokeOverride(target, null, TestCallTokens.ADMIN, null);
        assertThat(request.get())
                .isEqualTo("DELETE /internal/admin/calibrations/overrides/c?problemId=" + target.problemId()
                        + "&calibrationId=" + target.calibrationId() + "&testDataDigest=" + target.testDataDigest());
        var call = CallToken.verify(
                authorization.get().substring("Bearer ".length()),
                PublicKeyDirectory.load("classpath:test-service-identity"),
                ServiceNames.JUDGING,
                Instant.now());
        assertThat(call.caller()).isEqualTo(ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);
        status.set(409);
        assertThatThrownBy(() -> client.revokeOverride(target, null, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.status().value()).isEqualTo(409));
        status.set(200);
        assertThatThrownBy(() -> client.revokeOverride(target, null, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
    }

    @Test
    void adminReadinessBatchKeepsTheAdminScopeLimitGroupAndCalibrationTime() throws Exception {
        var path = new AtomicReference<String>();
        var auth = new AtomicReference<String>();
        var body = new AtomicReference<byte[]>();
        var group = "019c8e42-7f70-7000-8000-000000000012";
        var request = new JudgingDtos.ProblemReadinessRequest(
                "019c8e42-7f70-7000-8000-000000000010", "b".repeat(64), 2, 10, List.of("cpp", "c"));
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/readiness/batch", exchange -> {
            path.set(exchange.getRequestMethod() + " " + exchange.getRequestURI());
            auth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            body.set(exchange.getRequestBody().readAllBytes());
            respond(exchange, 200, """
                    {"languages":[
                      {"languageId":"cpp","readiness":{"ready":true,"checks":%s,"executionProfile":{
                        "calibrationId":"019c8e42-7f70-7000-8000-000000000011","cpuNs":1000,"memoryBytes":4096,
                        "clockNs":null,"limitSource":"BASE","limitDerivation":null,
                        "calibratedAt":"2026-11-01T00:00:00.123456"}}},
                      {"languageId":"c","readiness":{"ready":false,"checks":%s,"executionProfile":null}}
                    ]}
                    """.formatted(checks(true), checks(false)));
        });
        server.start();

        var response = client(Duration.ofSeconds(5)).adminReadinessBatch(request, group, TestCallTokens.ADMIN, null);

        assertThat(path.get()).isEqualTo("POST /internal/admin/readiness/batch?limitSetId=" + group);
        var call = CallToken.verify(
                auth.get().substring(7),
                PublicKeyDirectory.load("classpath:test-service-identity"),
                ServiceNames.JUDGING,
                Instant.now());
        assertThat(call.caller()).isEqualTo(ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);
        assertThat(JsonMapper.builder().build().readValue(body.get(), JudgingDtos.ProblemReadinessRequest.class))
                .isEqualTo(request);
        assertThat(response.languages())
                .extracting(JudgingDtos.AdminLanguageReadiness::languageId)
                .containsExactly("cpp", "c");
        assertThat(response.languages()
                        .getFirst()
                        .readiness()
                        .executionProfile()
                        .calibratedAt())
                .isEqualTo("2026-11-01T00:00:00.123456");
        assertThat(response.languages().getLast().readiness().ready()).isFalse();
        assertThat(response.languages())
                .allMatch(language -> language.readiness().consistent());
    }

    private static String checks(boolean budget) {
        return """
                [{"code":"ONLINE_JUDGE_NODE","passed":true,"message":"node"},
                 {"code":"LANGUAGE","passed":true,"message":"language"},
                 {"code":"CALIBRATION","passed":true,"message":"limits"},
                 {"code":"LIMIT_MODEL","passed":true,"message":"model"},
                 {"code":"EXECUTION_BUDGET","passed":%s,"message":"budget"}]
                """.formatted(budget);
    }

    @Test
    void readinessCarriesTheProblemLanguageAndDigestAsQueryParameters() throws Exception {
        AtomicReference<String> query = new AtomicReference<>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/readiness", exchange -> {
            query.set(exchange.getRequestURI().getRawQuery());
            respond(exchange, 200, "{\"ready\":false,\"checks\":" + checks(false) + ",\"executionProfile\":null}");
        });
        server.start();

        var readiness = client(Duration.ofSeconds(2))
                .readiness(
                        "019c8e42-7f70-7000-8000-000000000010",
                        "cpp",
                        "b".repeat(64),
                        10,
                        3,
                        null,
                        TestCallTokens.ADMIN,
                        null);

        assertThat(readiness.ready()).isFalse();
        assertThat(query.get())
                .isEqualTo("problemId=019c8e42-7f70-7000-8000-000000000010&languageId=cpp&testDataDigest="
                        + "b".repeat(64) + "&maxTestcaseIoBytes=10&testcaseCount=3");
    }

    @Test
    void singleLanguageReadinessRejectsIncompleteOrInconsistentChecks() throws Exception {
        var body = new AtomicReference<String>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/readiness", exchange -> respond(exchange, 200, body.get()));
        server.start();
        var client = client(Duration.ofSeconds(2));
        for (var checks : List.of(
                "[]",
                checks(true),
                checks(false).replace("EXECUTION_BUDGET", "LIMIT_MODEL"),
                checks(false).replace("EXECUTION_BUDGET", "UNKNOWN"),
                checks(false).replace("\"passed\":true", "\"passed\":1"),
                checks(false).replace("\"passed\":false", "\"passed\":\"false\""),
                checks(false).replace("\"passed\":false", "\"passed\":null"),
                checks(false).replace("\"passed\":false,", ""))) {
            body.set("{\"ready\":false,\"checks\":" + checks + ",\"executionProfile\":null}");
            assertThatThrownBy(() -> client.readiness("problem", "cpp", "hash", 0, 1, null, TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
        }
    }

    @Test
    void bothReadinessBatchesRequireBooleanConclusions() throws Exception {
        var body = new AtomicReference<String>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/", exchange -> respond(exchange, 200, body.get()));
        server.start();
        var client = client(Duration.ofSeconds(2));
        var request = new JudgingDtos.ProblemReadinessRequest(
                "019c8e42-7f70-7000-8000-000000000010", "b".repeat(64), 2, 10, List.of("cpp"));
        for (var invalid : List.of("1", "\"true\"", "null")) {
            body.set("""
                    {"languages":[{"languageId":"cpp","ready":%s,"checks":%s}]}
                    """.formatted(invalid, checks(true)));
            assertThatThrownBy(() -> client.problemReadiness(request, null, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
            body.set("""
                    {"languages":[{"languageId":"cpp","readiness":{"ready":%s,"checks":%s,"executionProfile":{
                      "calibrationId":"019c8e42-7f70-7000-8000-000000000011","cpuNs":1000,"memoryBytes":4096,
                      "clockNs":null,"limitSource":"BASE","limitDerivation":null,
                      "calibratedAt":"2026-11-01T00:00:00.123456"}}}]}
                    """.formatted(invalid, checks(true)));
            assertThatThrownBy(() -> client.adminReadinessBatch(request, null, TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
        }
    }

    @Test
    void mapsDownstreamFailuresToStableSafeErrors() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/internal/admin/readiness", exchange -> respond(exchange, 503, "private downstream detail"));
        server.start();

        assertThatThrownBy(() -> client(Duration.ofSeconds(2))
                        .readiness(
                                "019c8e42-7f70-7000-8000-000000000001",
                                "cpp",
                                "a".repeat(64),
                                0,
                                1,
                                null,
                                TestCallTokens.ADMIN,
                                null))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.code()).isEqualTo("JUDGING_UNAVAILABLE");
                    assertThat(error.getMessage()).doesNotContain("private downstream detail", "Bearer");
                });
    }

    @Test
    void nodeErrorsPreserveOnlyAllowlistedCodesAndFixedDetails() throws Exception {
        var code = new AtomicReference<>("NO_ONLINE_JUDGE_NODE");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/internal/admin/readiness",
                exchange ->
                        respond(exchange, 503, "{\"code\":\"" + code.get() + "\",\"detail\":\"private token path\"}"));
        server.start();
        for (String value : List.of("NO_ONLINE_JUDGE_NODE", "JUDGE_NODE_UNREACHABLE", "UNKNOWN")) {
            code.set(value);
            assertThatThrownBy(() -> client(Duration.ofSeconds(2))
                            .readiness("problem", "cpp", "hash", 0, 1, null, TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                        assertThat(error.code()).isEqualTo(value.equals("UNKNOWN") ? "JUDGING_UNAVAILABLE" : value);
                        assertThat(error.getMessage()).doesNotContain("private", "token", "path");
                    });
        }
    }

    @Test
    void deadlineIncludesReadingTheBodyAfterHeadersArrive() throws Exception {
        var finish = new CountDownLatch(1);
        var sent = new CountDownLatch(1);
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/readiness", exchange -> {
            try (exchange) {
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write('{');
                exchange.getResponseBody().flush();
                sent.countDown();
                finish.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        try {
            assertThatThrownBy(() -> client(Duration.ofSeconds(1))
                            .readiness("problem", "cpp", "hash", 0, 1, null, TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_TIMEOUT"));
            assertThat(sent.getCount()).isZero();
        } finally {
            finish.countDown();
        }
    }

    @Test
    void oversizedResponsesAreRejectedBeforeStatusMapping() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/admin/readiness", exchange -> respond(exchange, 503, "x".repeat(1_048_577)));
        server.start();
        assertThatThrownBy(() -> client(Duration.ofSeconds(3))
                        .readiness("problem", "cpp", "hash", 0, 1, null, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
    }

    private HttpJudgingClient client(Duration timeout) {
        return new HttpJudgingClient(
                new JudgingClientProperties(
                        URI.create("http://127.0.0.1:" + server.getAddress().getPort()),
                        Duration.ofSeconds(1),
                        timeout),
                JsonMapper.builder().build(),
                new CallTokenSigner(
                        ServiceNames.PROBLEM,
                        ServiceKeys.privateKey("classpath:test-service-identity/problem-service-private.pem"),
                        Clock.systemUTC()));
    }

    private static void respond(HttpExchange exchange, int status, String body) throws java.io.IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }
}
