package com.cherryoj.judging.trial;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.error.FailureKind;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.ExecutionProfileService;
import com.cherryoj.judging.application.ExecutionProfileService.Purpose;
import com.cherryoj.judging.application.ExecutionProfileService.Reason;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.persistence.JudgeNodeRepository;
import com.cherryoj.judging.persistence.StubJudgeNodes;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.time.Clock;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class CustomRunServiceTests {
    private static final String DIGEST = "a".repeat(64);

    @Test
    void trialUsesOnlySuppliedInputAndKeepsIndependentStreams() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var payload = new AtomicReference<>(
                "{\"verdict\":\"RAN\",\"testcaseResults\":[{\"idx\":1,\"verdict\":\"RAN\",\"cpuNs\":0,\"memoryBytes\":0,\"output\":{\"excerpt\":\"\",\"bytes\":0},\"stderr\":{\"excerpt\":\"debug\",\"bytes\":5}}]}");
        var json = new ObjectMapper();
        server.createContext("/judge", exchange -> {
            var request = json.readTree(exchange.getRequestBody().readAllBytes());
            assertEquals("trial", request.path("mode").asString());
            // 指纹只用于确定有效限制，自测不向节点传入正式测试数据。
            assertFalse(request.has("testDataLocation"));
            assertFalse(request.has("testDataDigest"));
            assertFalse(request.has("problemVersionId"));
            assertFalse(request.has("testDataVersionId"));
            assertEquals(1, request.path("testcases").size());
            assertFalse(request.path("testcases").get(0).has("expected"));
            assertEquals("", request.path("testcases").get(0).path("input").asString());
            byte[] bytes = payload.get().getBytes();
            exchange.sendResponseHeaders(200, bytes.length);
            try (var out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
        var profiles = mock(ExecutionProfileService.class);
        var nodes = mock(JudgeNodeRepository.class);
        var problem = UUID.randomUUID();
        when(profiles.resolve(eq(problem.toString()), anyString(), eq(Purpose.TRIAL), any()))
                .thenReturn(new ExecutionProfile(
                        "019c8e42-7f70-7000-8000-000000000010",
                        "cpp",
                        "calibration",
                        new JudgeLimits(1000000000, 67108864, 2000000000L),
                        "BASE",
                        null,
                        3000000000L,
                        DIGEST));
        var node = mock(JudgeNodeRepository.Node.class);
        when(node.nodeId()).thenReturn("node-1");
        when(node.endpoint())
                .thenReturn("http://127.0.0.1:" + server.getAddress().getPort());
        StubJudgeNodes.available(nodes, Clock.systemUTC(), "cpp", node);
        var service = new CustomRunService(
                profiles,
                StubJudgeNodes.router(nodes, Clock.systemUTC()),
                mock(FormalProperties.class),
                new CustomRunProperties(Duration.ofSeconds(180)),
                json,
                HttpClient.newHttpClient(),
                new LanguageCatalog(json));
        var request = new CustomRunDtos.Request(
                problem, "cpp", "int main(){}", null, null, "", System.currentTimeMillis() + 45000);
        try {
            var result = service.run(request, null);
            assertEquals("COMPLETED", result.status());
            assertEquals("debug", result.stderr().text());
            assertEquals("", result.stdout().text());
            payload.set("{\"verdict\":\"CE\",\"message\":\"/private/build/main.cpp: broken\"}");
            var ce = service.run(request, null);
            assertEquals("COMPILE_ERROR", ce.status());
            assertNull(ce.cpuNs());
            assertFalse(ce.compileDiagnostic().contains("/private"));
            // 节点返回非法报文后进入冷却，最后验证故障路径。
            payload.set("{\"verdict\":\"RAN\"}");
            var invalid = assertThrows(JudgingApiException.class, () -> service.run(request, null));
            assertEquals("CUSTOM_RUN_UNAVAILABLE", invalid.code());
            var expired = new CustomRunDtos.Request(problem, "cpp", "int main(){}", null, null, "", 1);
            assertThrows(JudgingApiException.class, () -> service.run(expired, null));
        } finally {
            service.close();
            server.stop(0);
        }
    }

    /** CORE：用户文件随请求交给 judge；运行错误与编译诊断里的用户文件行号按前缀行数换算，标准输出原样返回。 */
    @Test
    void coreTrialSendsTheSolutionFileAndReportsEditorLineNumbers() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var payload = new AtomicReference<>("{\"verdict\":\"RE\",\"testcaseResults\":[{\"idx\":1,\"verdict\":\"RE\","
                + "\"output\":{\"excerpt\":\"solution.cpp:9\\n\",\"bytes\":15},"
                + "\"stderr\":{\"excerpt\":\"/w/solution.cpp:9:3: runtime error\\n\",\"bytes\":35}}]}");
        var json = new ObjectMapper();
        var received = new AtomicReference<tools.jackson.databind.JsonNode>();
        server.createContext("/judge", exchange -> {
            received.set(json.readTree(exchange.getRequestBody().readAllBytes()));
            byte[] bytes = payload.get().getBytes();
            exchange.sendResponseHeaders(200, bytes.length);
            try (var out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
        var profiles = mock(ExecutionProfileService.class);
        var nodes = mock(JudgeNodeRepository.class);
        var problem = UUID.randomUUID();
        when(profiles.resolve(eq(problem.toString()), anyString(), eq(Purpose.TRIAL), any()))
                .thenReturn(new ExecutionProfile(
                        "019c8e42-7f70-7000-8000-000000000010",
                        "cpp",
                        "calibration",
                        new JudgeLimits(1000000000, 67108864, 2000000000L),
                        "BASE",
                        null,
                        3000000000L,
                        DIGEST));
        var node = mock(JudgeNodeRepository.Node.class);
        when(node.nodeId()).thenReturn("node-1");
        when(node.endpoint())
                .thenReturn("http://127.0.0.1:" + server.getAddress().getPort());
        StubJudgeNodes.available(nodes, Clock.systemUTC(), "cpp", node);
        var service = new CustomRunService(
                profiles,
                StubJudgeNodes.router(nodes, Clock.systemUTC()),
                mock(FormalProperties.class),
                new CustomRunProperties(Duration.ofSeconds(180)),
                json,
                HttpClient.newHttpClient(),
                new LanguageCatalog(json));
        var request = new CustomRunDtos.Request(
                problem,
                "cpp",
                "#include \"solution.cpp\"\nint main(){}",
                "#include <bits/stdc++.h>\nusing namespace std;\nclass Solution {};\n",
                2,
                "",
                System.currentTimeMillis() + 45000);
        try {
            var run = service.run(request, null);
            assertEquals(
                    "#include <bits/stdc++.h>\nusing namespace std;\nclass Solution {};\n",
                    received.get().path("solutionSource").asString());
            assertEquals("RUNTIME_ERROR", run.status());
            assertEquals("solution.cpp:7:3: runtime error\n", run.stderr().text());
            assertEquals("solution.cpp:9\n", run.stdout().text());
            payload.set("{\"verdict\":\"CE\",\"message\":\"solution.cpp:5:20: error: x\\nMain.cpp:8:1: note\\n\"}");
            var ce = service.run(request, null);
            assertEquals("solution.cpp:3:20: error: x\nMain.cpp:8:1: note\n", ce.compileDiagnostic());
            var missingCount = new CustomRunDtos.Request(
                    problem, "cpp", "int main(){}", "class Solution {};", null, "", System.currentTimeMillis() + 45000);
            assertThrows(JudgingApiException.class, () -> service.run(missingCount, null));
        } finally {
            service.close();
            server.stop(0);
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void nodeWaitUsesTheExecutionBudgetAndTimeoutCancelsWorkWithoutLeakingTheSlot() throws Exception {
        var profiles = mock(ExecutionProfileService.class);
        var nodes = mock(JudgeNodeRepository.class);
        var http = mock(HttpClient.class);
        var problem = UUID.randomUUID();
        var node = mock(JudgeNodeRepository.Node.class);
        when(node.nodeId()).thenReturn("node-1");
        when(node.endpoint()).thenReturn("http://unused.invalid");
        // 超时后的请求仍能立刻复用服务槽位，并由另一台健康节点承接。
        var backup =
                new JudgeNodeRepository.Node("node-2", UUID.randomUUID().toString(), "http://backup.invalid", null);
        StubJudgeNodes.available(nodes, Clock.systemUTC(), "c", node, backup);
        var budgets = mock(FormalProperties.class);
        when(budgets.wallRatio()).thenReturn(10L);
        var request = new CustomRunDtos.Request(
                problem, "c", "int main(void){}", null, null, "", System.currentTimeMillis() + 180_000);
        var accepted = new ExecutionProfile(
                "019c8e42-7f70-7000-8000-000000000010",
                "cpp",
                "cal",
                new JudgeLimits(2_000_000_000L, 128L << 20, null),
                "BASE",
                null,
                51_000_000_000L,
                DIGEST);
        var rejected = mock(ExecutionProfileService.Rejected.class);
        when(rejected.reason()).thenReturn(Reason.TRIAL_BUDGET_EXCEEDED);
        when(profiles.resolve(eq(problem.toString()), anyString(), eq(Purpose.TRIAL), any()))
                .thenThrow(rejected)
                .thenReturn(accepted);
        var response = mock(java.net.http.HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("{\"verdict\":\"CE\",\"message\":\"invalid user code\"}".getBytes());
        var captured = new AtomicReference<java.net.http.HttpRequest>();
        var pending = new AtomicReference<CompletableFuture<java.net.http.HttpResponse<byte[]>>>();
        doAnswer(call -> {
                    captured.set(call.getArgument(0));
                    return pending.get() != null ? pending.get() : CompletableFuture.completedFuture(response);
                })
                .when(http)
                .sendAsync(any(java.net.http.HttpRequest.class), any(java.net.http.HttpResponse.BodyHandler.class));
        var service = new CustomRunService(
                profiles,
                StubJudgeNodes.router(nodes, Clock.systemUTC()),
                budgets,
                new CustomRunProperties(Duration.ofSeconds(180)),
                new ObjectMapper(),
                http,
                new LanguageCatalog(new ObjectMapper()));
        try {
            var unsupported = assertThrows(JudgingApiException.class, () -> service.run(request, null));
            assertEquals(FailureKind.INVALID, unsupported.kind());
            assertEquals("RUN_LIMIT_UNSUPPORTED", unsupported.code());
            verifyNoInteractions(nodes, http);

            // 在首个响应返回前挂好同步回调，确保下一次自测与完成通知在同一线程上衔接。
            var reply = new CompletableFuture<java.net.http.HttpResponse<byte[]>>();
            pending.set(reply);
            var first = service.runAsync(request, null);
            var second = first.thenCompose(result -> service.runAsync(request, null));
            reply.complete(response);
            assertEquals("COMPILE_ERROR", first.get(5, TimeUnit.SECONDS).status());
            assertEquals("COMPILE_ERROR", second.get(5, TimeUnit.SECONDS).status());
            assertEquals(
                    java.time.Duration.ofSeconds(51), captured.get().timeout().orElseThrow());
            var tooLate = new CustomRunDtos.Request(
                    problem, "c", "int main(void){}", null, null, "", System.currentTimeMillis() + 1000);
            var late = assertThrows(JudgingApiException.class, () -> service.run(tooLate, null));
            assertEquals(FailureKind.TIMEOUT, late.kind()); // 期限不足不是题目预算超过上限。
            verify(http, times(2))
                    .sendAsync(any(java.net.http.HttpRequest.class), any(java.net.http.HttpResponse.BodyHandler.class));
            when(profiles.resolve(eq(problem.toString()), anyString(), eq(Purpose.TRIAL), any()))
                    .thenReturn(new ExecutionProfile(
                            accepted.problemId(),
                            accepted.languageId(),
                            accepted.languageCalibrationId(),
                            accepted.effectiveLimits(),
                            accepted.limitSource(),
                            accepted.limitDerivation(),
                            20_000_000L,
                            DIGEST));
            var future = new CompletableFuture<java.net.http.HttpResponse<byte[]>>();
            pending.set(future);
            var expired = assertThrows(JudgingApiException.class, () -> service.run(request, null));
            assertEquals(FailureKind.TIMEOUT, expired.kind());
            assertTrue(future.isCancelled());
            pending.set(null);
            assertEquals("COMPILE_ERROR", service.run(request, null).status());
        } finally {
            service.close();
        }
    }

    @Test
    void trialMarksFailedNodeAndFailsOverToHealthyNodeOnNextRequest() throws Exception {
        var badServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        badServer.createContext("/judge", exchange -> {
            exchange.sendResponseHeaders(500, -1);
            exchange.close();
        });
        badServer.start();
        var goodServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        goodServer.createContext("/judge", exchange -> {
            byte[] bytes =
                    "{\"verdict\":\"RAN\",\"testcaseResults\":[{\"idx\":1,\"verdict\":\"RAN\",\"cpuNs\":1,\"memoryBytes\":1,\"output\":{\"excerpt\":\"ok\",\"bytes\":2},\"stderr\":{\"excerpt\":\"\",\"bytes\":0}}]}"
                            .getBytes();
            exchange.sendResponseHeaders(200, bytes.length);
            try (var out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        goodServer.start();
        var profiles = mock(ExecutionProfileService.class);
        var nodes = mock(JudgeNodeRepository.class);
        var problem = UUID.randomUUID();
        when(profiles.resolve(eq(problem.toString()), anyString(), eq(Purpose.TRIAL), any()))
                .thenReturn(new ExecutionProfile(
                        "019c8e42-7f70-7000-8000-000000000010",
                        "cpp",
                        "calibration",
                        new JudgeLimits(1000000000, 67108864, 2000000000L),
                        "BASE",
                        null,
                        3000000000L,
                        DIGEST));
        var badNode = new JudgeNodeRepository.Node(
                "node-a",
                UUID.randomUUID().toString(),
                "http://127.0.0.1:" + badServer.getAddress().getPort(),
                null);
        var goodNode = new JudgeNodeRepository.Node(
                "node-b",
                UUID.randomUUID().toString(),
                "http://127.0.0.1:" + goodServer.getAddress().getPort(),
                null);
        StubJudgeNodes.available(nodes, Clock.systemUTC(), "cpp", badNode, goodNode);
        var json = new ObjectMapper();
        var service = new CustomRunService(
                profiles,
                StubJudgeNodes.router(nodes, Clock.systemUTC()),
                mock(FormalProperties.class),
                new CustomRunProperties(Duration.ofSeconds(180), 2),
                json,
                HttpClient.newHttpClient(),
                new LanguageCatalog(json));
        var request = new CustomRunDtos.Request(
                problem, "cpp", "int main(){}", null, null, "", System.currentTimeMillis() + 45000);
        try {
            assertThrows(JudgingApiException.class, () -> service.run(request, null));
            // 坏节点进入冷却后，后续多次请求均应稳定路由至健康节点。
            for (int i = 0; i < 3; i++) {
                var result = service.run(request, null);
                assertEquals("COMPLETED", result.status());
                assertEquals("ok", result.stdout().text());
            }
        } finally {
            service.close();
            badServer.stop(0);
            goodServer.stop(0);
        }
    }

    @Test
    void runAsyncReturnsImmediatelyWithoutBlockingCallerAndEnforcesConcurrencyLimit() throws Exception {
        var profiles = mock(ExecutionProfileService.class);
        var nodes = mock(JudgeNodeRepository.class);
        var problem = UUID.randomUUID();
        var entered = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        when(profiles.resolve(eq(problem.toString()), anyString(), eq(Purpose.TRIAL), any()))
                .thenAnswer(inv -> {
                    entered.countDown();
                    release.await(5, TimeUnit.SECONDS);
                    throw new RuntimeException("stop");
                });
        var json = new ObjectMapper();
        var service = new CustomRunService(
                profiles,
                StubJudgeNodes.router(nodes, Clock.systemUTC()),
                mock(FormalProperties.class),
                new CustomRunProperties(Duration.ofSeconds(180), 1),
                json,
                HttpClient.newHttpClient(),
                new LanguageCatalog(json));
        var request = new CustomRunDtos.Request(
                problem, "cpp", "int main(){}", null, null, "", System.currentTimeMillis() + 45000);
        try {
            var first = service.runAsync(request, null);
            assertFalse(first.isDone(), "runAsync must return before execution completes");
            assertTrue(entered.await(5, TimeUnit.SECONDS));

            var busy = assertThrows(JudgingApiException.class, () -> service.runAsync(request, null));
            assertEquals(FailureKind.BUSY, busy.kind());
            assertEquals("RUN_BUSY", busy.code());

            // 异常完成的回调也应能立即提交下一次自测，且每次都到达配置检查。
            var followUp = first.handle((result, error) -> service.runAsync(request, null));
            release.countDown();
            assertThrows(CompletionException.class, first::join);
            var next = followUp.get(5, TimeUnit.SECONDS);
            var failure = assertThrows(CompletionException.class, next::join);
            assertEquals(
                    "CUSTOM_RUN_UNAVAILABLE",
                    assertInstanceOf(JudgingApiException.class, failure.getCause())
                            .code());
            verify(profiles, times(2)).resolve(problem.toString(), "cpp", Purpose.TRIAL, null);
        } finally {
            service.close();
        }
    }
}
