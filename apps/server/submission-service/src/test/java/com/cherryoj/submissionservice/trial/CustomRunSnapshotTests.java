package com.cherryoj.submissionservice.trial;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.http.ExecutionJsonLimits;
import com.cherryoj.identity.token.CallToken;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.PublicKeyDirectory;
import com.cherryoj.identity.token.ServiceKeys;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.submissionservice.api.*;
import com.cherryoj.submissionservice.integration.HttpSubmissionPrerequisites;
import com.cherryoj.submissionservice.integration.SubmissionPrerequisites;
import com.cherryoj.submissionservice.judging.ProblemJudgeSnapshot;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.ObjectMapper;

class CustomRunSnapshotTests {
    private static final CallTokenSigner SIGNER = new CallTokenSigner(
            ServiceNames.SUBMISSION,
            ServiceKeys.privateKey("classpath:test-service-identity/submission-service-private.pem"),
            Clock.systemUTC());

    @Test
    void customRunBodyLimitAcceptsTwoMebibytesAndRejectsOneMoreByte() throws Exception {
        var prerequisites = mock(SubmissionPrerequisites.class);
        var controller = new CustomRunController(prerequisites, new ObjectMapper(), "http://127.0.0.1:1", SIGNER);
        var mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new SubmissionExceptionHandler(), new RunBodyLimit())
                .build();
        String id = "019c8e42-7f70-7000-8000-000000000010";
        String body = """
                {"problemId":"%s","languageId":"cpp","source":"int main(){}","inputText":""}
                """.formatted(id);
        String atLimit = body + " ".repeat(2 * 1024 * 1024 - body.length());

        mvc.perform(post("/api/custom-runs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(atLimit + " "))
                .andExpect(status().isContentTooLarge())
                .andExpect(jsonPath("$.code").value("RUN_INPUT_TOO_LARGE"));
        verifyNoInteractions(prerequisites);
        var mvcResult = mvc.perform(post("/api/custom-runs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(atLimit))
                .andExpect(request().asyncStarted())
                .andReturn();
        mvc.perform(asyncDispatch(mvcResult)).andExpect(status().isServiceUnavailable());
        verify(prerequisites).resolveProblemJudgeSnapshot(id, "cpp");
        controller.close();
    }

    @Test
    void snapshotOfAnotherProblemIsNeverForwarded() {
        var prerequisite = mock(SubmissionPrerequisites.class);
        var id = UUID.randomUUID();
        when(prerequisite.resolveProblemJudgeSnapshot(id.toString(), "cpp"))
                .thenReturn(new ProblemJudgeSnapshot(UUID.randomUUID().toString(), "title", "cpp", "ACM", null, null));
        var controller = new CustomRunController(prerequisite, new ObjectMapper(), "http://127.0.0.1:1", SIGNER);
        try {
            var request = new CustomRunController.Request(id, "cpp", "int main(){}", "");
            var wrapped = assertThrows(
                    java.util.concurrent.CompletionException.class,
                    () -> controller.run(request, null, null).join());
            var error = assertInstanceOf(SubmissionException.class, wrapped.getCause());
            assertEquals("CUSTOM_RUN_UNAVAILABLE", error.code());
            verify(prerequisite, never()).resolveExecutionProfile(any());
        } finally {
            controller.close();
        }
    }

    @Test
    void forwardsFrozenInputWithoutAnyDownstreamFeatureFlag() throws Exception {
        var prerequisite = mock(SubmissionPrerequisites.class);
        var id = UUID.randomUUID();
        var json = new ObjectMapper();
        var release = new CountDownLatch(1);
        when(prerequisite.resolveProblemJudgeSnapshot(id.toString(), "cpp")).thenAnswer(inv -> {
            assertTrue(release.await(5, TimeUnit.SECONDS));
            return new ProblemJudgeSnapshot(id.toString(), "title", "cpp", "ACM", null, null);
        });
        var captured = new java.util.concurrent.atomic.AtomicReference<tools.jackson.databind.JsonNode>();
        var authorization = new java.util.concurrent.atomic.AtomicReference<String>();
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/submission/trials", exchange -> {
            captured.set(json.readTree(exchange.getRequestBody().readAllBytes()));
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            byte[] response =
                    "{\"status\":\"COMPLETED\",\"cpuNs\":0,\"memoryBytes\":0,\"stdout\":{\"text\":\"\",\"capturedBytes\":0,\"truncated\":false},\"stderr\":{\"text\":\"\",\"capturedBytes\":0,\"truncated\":false},\"effectiveLimits\":{\"cpuNs\":1,\"clockNs\":1,\"memoryBytes\":1}}"
                            .getBytes(java.nio.charset.StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            try (var out = exchange.getResponseBody()) {
                out.write(response);
            }
        });
        server.start();
        var controller = new CustomRunController(
                prerequisite, json, "http://127.0.0.1:" + server.getAddress().getPort(), SIGNER, 1);
        try {
            var request = new CustomRunController.Request(id, "cpp", "int main(){}", "");
            long before = System.currentTimeMillis();
            long outer = before + 60000;
            var first = controller.run(request, null, null);
            // 在完成前挂好同步回调，单槽下收到结果就应能继续运行下一组输入。
            var next = first.thenCompose(response -> {
                long deadline = captured.get().path("deadlineEpochMs").asLong();
                assertTrue(deadline >= before + 194000 && deadline <= System.currentTimeMillis() + 195000);
                return controller.run(request, outer, null);
            });
            release.countDown();
            next.get(5, TimeUnit.SECONDS);
            var response = first.join();
            assertEquals(outer, captured.get().path("deadlineEpochMs").asLong());
            assertEquals("COMPLETED", response.getBody().path("status").asString());
            assertEquals(id.toString(), response.getBody().path("problemId").asString());
            assertFalse(response.getBody().has("problemVersionId"));
            assertEquals("no-store", response.getHeaders().getFirst("Cache-Control"));
            // 自测不代表用户调用 judging-service：令牌由本服务签发，aud 是 judging-service，不带 user
            var call = CallToken.verify(
                    authorization.get().substring("Bearer ".length()),
                    PublicKeyDirectory.load("classpath:test-service-identity"),
                    ServiceNames.JUDGING,
                    Instant.now());
            assertEquals(ServiceNames.SUBMISSION, call.caller());
            assertTrue(call.user().isEmpty());
            assertEquals(id.toString(), captured.get().path("problemId").asString());
            assertFalse(captured.get().has("testDataVersionId"));
            assertFalse(captured.get().has("problemVersionId"));
            assertEquals("", captured.get().path("inputText").asString());
            assertEquals("int main(){}", captured.get().path("source").asString());
            assertFalse(captured.get().has("solutionSource"));
            verify(prerequisite, never()).resolveExecutionProfile(any());
        } finally {
            release.countDown();
            controller.close();
            server.stop(0);
        }
    }

    /** CORE 自测与正式提交同一套合并：source 是驱动文件，solutionSource 是前缀 + 用户代码，并带上前缀行数。 */
    @Test
    void coreRunSendsTheDriverAndThePrefixedSolutionFile() throws Exception {
        var prerequisite = mock(SubmissionPrerequisites.class);
        var id = UUID.randomUUID();
        var json = new ObjectMapper();
        when(prerequisite.resolveProblemJudgeSnapshot(id.toString(), "cpp"))
                .thenReturn(new ProblemJudgeSnapshot(
                        id.toString(),
                        "title",
                        "cpp",
                        "CORE",
                        "#include \"solution.cpp\"\nint main(){}\n",
                        "#include <bits/stdc++.h>\nusing namespace std;\n"));
        var captured = new java.util.concurrent.atomic.AtomicReference<tools.jackson.databind.JsonNode>();
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/submission/trials", exchange -> {
            captured.set(json.readTree(exchange.getRequestBody().readAllBytes()));
            byte[] response =
                    "{\"status\":\"COMPLETED\",\"cpuNs\":0,\"memoryBytes\":0,\"stdout\":{\"text\":\"\",\"capturedBytes\":0,\"truncated\":false},\"stderr\":{\"text\":\"\",\"capturedBytes\":0,\"truncated\":false},\"effectiveLimits\":{\"cpuNs\":1,\"clockNs\":1,\"memoryBytes\":1}}"
                            .getBytes(java.nio.charset.StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            try (var out = exchange.getResponseBody()) {
                out.write(response);
            }
        });
        server.start();
        try {
            var controller = new CustomRunController(
                    prerequisite,
                    json,
                    "http://127.0.0.1:" + server.getAddress().getPort(),
                    SIGNER);
            controller
                    .run(new CustomRunController.Request(id, "cpp", "class Solution {};\n", "1 2\n"), null, null)
                    .join();
            assertEquals(
                    "#include \"solution.cpp\"\nint main(){}\n",
                    captured.get().path("source").asString());
            assertEquals(
                    "#include <bits/stdc++.h>\nusing namespace std;\nclass Solution {};\n",
                    captured.get().path("solutionSource").asString());
            assertEquals(2, captured.get().path("solutionPrefixLineCount").asInt());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void bulkheadRejectsExcessConcurrentCustomRunsWithoutBlockingServletThread() throws Exception {
        var prerequisite = mock(SubmissionPrerequisites.class);
        var id = UUID.randomUUID();
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(prerequisite.resolveProblemJudgeSnapshot(id.toString(), "cpp")).thenAnswer(inv -> {
            entered.countDown();
            assertTrue(release.await(5, TimeUnit.SECONDS));
            return new ProblemJudgeSnapshot(UUID.randomUUID().toString(), "title", "cpp", "ACM", null, null);
        });
        var controller = new CustomRunController(prerequisite, new ObjectMapper(), "http://127.0.0.1:1", SIGNER, 1);
        try {
            var request = new CustomRunController.Request(id, "cpp", "int main(){}", "");
            var first = controller.run(request, null, null);
            assertTrue(entered.await(5, TimeUnit.SECONDS));

            // 舱壁并发满时，第二个请求立即被 429 RUN_BUSY 拒绝，不占用线程也不调用下游。
            var busy = assertThrows(SubmissionException.class, () -> controller.run(request, null, null));
            assertEquals(429, busy.status().value());
            assertEquals("RUN_BUSY", busy.code());

            // 失败通知也可能在工作线程上直接触发重试，不能让重试撞上前一次占用的槽位。
            var retry = first.handle((ignored, error) -> {
                assertEquals(
                        "CUSTOM_RUN_UNAVAILABLE",
                        assertInstanceOf(SubmissionException.class, error).code());
                return controller.run(request, null, null);
            });
            release.countDown();
            var third = retry.get(5, TimeUnit.SECONDS);
            var failed = assertThrows(java.util.concurrent.CompletionException.class, third::join);
            assertEquals(
                    "CUSTOM_RUN_UNAVAILABLE",
                    assertInstanceOf(SubmissionException.class, failed.getCause())
                            .code());
            verify(prerequisite, times(2)).resolveProblemJudgeSnapshot(id.toString(), "cpp");
        } finally {
            release.countDown();
            controller.close();
        }
    }

    @Test
    void cancellationKeepsSlotUntilRunningTaskFinishesCleanup() throws Exception {
        var prerequisite = mock(SubmissionPrerequisites.class);
        var id = UUID.randomUUID();
        var worker = new CompletableFuture<Thread>();
        var interrupted = new CountDownLatch(1);
        var finishCleanup = new CountDownLatch(1);
        when(prerequisite.resolveProblemJudgeSnapshot(id.toString(), "cpp")).thenAnswer(inv -> {
            worker.complete(Thread.currentThread());
            try {
                finishCleanup.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException cancelled) {
                interrupted.countDown();
                finishCleanup.await(5, TimeUnit.SECONDS);
            }
            return null;
        });
        var controller = new CustomRunController(prerequisite, new ObjectMapper(), "http://127.0.0.1:1", SIGNER, 1);
        try {
            var request = new CustomRunController.Request(id, "cpp", "int main(){}", "");
            var first = controller.run(request, null, null);
            var running = worker.get(5, TimeUnit.SECONDS);
            assertTrue(first.cancel(true));
            assertTrue(interrupted.await(5, TimeUnit.SECONDS));
            var busy = assertThrows(SubmissionException.class, () -> controller.run(request, null, null));
            assertEquals("RUN_BUSY", busy.code());

            finishCleanup.countDown();
            assertTrue(running.join(Duration.ofSeconds(5)));
            var next = controller.run(request, null, null);
            var failed = assertThrows(java.util.concurrent.CompletionException.class, next::join);
            assertEquals(
                    "CUSTOM_RUN_UNAVAILABLE",
                    assertInstanceOf(SubmissionException.class, failed.getCause())
                            .code());
            verify(prerequisite, times(2)).resolveProblemJudgeSnapshot(id.toString(), "cpp");
        } finally {
            finishCleanup.countDown();
            controller.close();
        }
    }

    @Test
    void aFullyEscapedCoreSnapshotFitsButAnOversizedResponseDoesNot() throws Exception {
        var json = new ObjectMapper();
        String id = UUID.randomUUID().toString();
        var snapshot = new ProblemJudgeSnapshot(
                id,
                "title",
                "cpp",
                "CORE",
                "\001".repeat(ExecutionLimits.MAX_DRIVER_BYTES),
                "\002".repeat(ExecutionLimits.MAX_PREFIX_BYTES - 1) + "\n");
        byte[] body = json.writeValueAsBytes(snapshot);
        var response = new java.util.concurrent.atomic.AtomicReference<>(body);
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/submission/problem-snapshot", exchange -> {
            byte[] bytes = response.get();
            exchange.sendResponseHeaders(200, bytes.length);
            try (var out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort();
            var client = new HttpSubmissionPrerequisites(json, url, url, SIGNER);
            assertEquals(snapshot, client.resolveProblemJudgeSnapshot(id, "cpp"));
            byte[] oversized = Arrays.copyOf(body, ExecutionJsonLimits.SNAPSHOT_BYTES + 1);
            Arrays.fill(oversized, body.length, oversized.length, (byte) ' ');
            response.set(oversized);
            var failure = assertThrows(SubmissionException.class, () -> client.resolveProblemJudgeSnapshot(id, "cpp"));
            assertEquals("JUDGING_NOT_READY", failure.code());
        } finally {
            server.stop(0);
        }
    }
}
