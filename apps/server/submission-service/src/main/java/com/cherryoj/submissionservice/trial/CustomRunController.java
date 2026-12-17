package com.cherryoj.submissionservice.trial;

import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.submissionservice.api.SubmissionException;
import com.cherryoj.submissionservice.application.JudgeSources;
import com.cherryoj.submissionservice.integration.SubmissionPrerequisites;
import com.cherryoj.submissionservice.judging.ProblemJudgeSnapshot;
import jakarta.annotation.PreDestroy;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.net.http.*;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
public class CustomRunController {
    private static final Duration DEADLINE = Duration.ofSeconds(195);
    private static final int DEFAULT_MAX_CONCURRENCY = 16;

    private final SubmissionPrerequisites prerequisites;

    private final ObjectMapper json;

    private final String url;

    private final CallTokenSigner calls;

    private final Semaphore slots;

    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    @Autowired
    public CustomRunController(
            SubmissionPrerequisites prerequisites,
            ObjectMapper json,
            @Value("${cherry.submission.judging-url}") String url,
            CallTokenSigner calls,
            @Value("${cherry.submission.custom-run-max-concurrency:16}") int maxConcurrency) {
        this.prerequisites = prerequisites;
        this.json = json;
        this.url = url;
        this.calls = calls;
        this.slots = new Semaphore(Math.max(1, maxConcurrency));
    }

    CustomRunController(SubmissionPrerequisites prerequisites, ObjectMapper json, String url, CallTokenSigner calls) {
        this(prerequisites, json, url, calls, DEFAULT_MAX_CONCURRENCY);
    }

    public record Request(
            @NotNull UUID problemId,

            @NotNull @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String languageId,

            @NotBlank @Size(max = 262144) String source,
            @NotNull @Size(max = 65536) String inputText) {
        @Override
        public String toString() {
            return "CustomRunRequest[private]";
        }
    }

    /**
     * 自测请求可能持续最长 195 秒，改为 Servlet 异步返回并施加独立并发舱壁，
     * 避免自测洪峰占满 Tomcat 线程池而反向阻断正式提交与 judging-service 拉取 JudgeInput。
     */
    @PostMapping("/api/custom-runs")
    public CompletableFuture<ResponseEntity<JsonNode>> run(
            @Valid @RequestBody Request r,
            @RequestHeader(value = "X-Custom-Run-Deadline", required = false) Long outerDeadline,
            @RequestHeader(value = "traceparent", required = false) String trace) {
        long deadline = Math.min(
                outerDeadline == null ? Long.MAX_VALUE : outerDeadline,
                System.currentTimeMillis() + DEADLINE.toMillis());
        long waitMs = deadline - System.currentTimeMillis();
        if (waitMs <= 0) throw timeout();
        String userSource = r.source();
        if (userSource.getBytes(StandardCharsets.UTF_8).length > 262144
                || r.inputText().getBytes(StandardCharsets.UTF_8).length > 65536)
            throw failure(HttpStatus.PAYLOAD_TOO_LARGE, "RUN_INPUT_TOO_LARGE", "源码或输入超过大小限制。");
        if (!slots.tryAcquire()) throw failure(HttpStatus.TOO_MANY_REQUESTS, "RUN_BUSY", "运行服务繁忙，请稍后重试。");

        var started = new AtomicInteger();
        var released = new AtomicBoolean();
        Runnable release = () -> {
            if (released.compareAndSet(false, true)) slots.release();
        };
        var resultFuture = new CompletableFuture<ResponseEntity<JsonNode>>();
        java.util.concurrent.Future<?> task;
        try {
            task = executor.submit(() -> {
                if (!started.compareAndSet(0, 1)) return;
                try {
                    ResponseEntity<JsonNode> response;
                    try {
                        response = execute(r, userSource, deadline, trace);
                    } finally {
                        // 完成通知可能同步发起下一次自测。执行结束后先归还槽位，再通知调用方。
                        release.run();
                    }
                    resultFuture.complete(response);
                } catch (SubmissionException known) {
                    resultFuture.completeExceptionally(known);
                } catch (Throwable error) {
                    resultFuture.completeExceptionally(unavailable());
                }
            });
        } catch (RejectedExecutionException stopped) {
            release.run();
            throw unavailable();
        }
        Runnable cancelRunning = () -> {
            task.cancel(true);
            if (started.compareAndSet(0, 2)) release.run();
        };
        CompletableFuture.delayedExecutor(Math.max(1, waitMs), TimeUnit.MILLISECONDS)
                .execute(() -> {
                    if (resultFuture.completeExceptionally(timeout())) cancelRunning.run();
                });
        resultFuture.whenComplete((ignored, error) -> {
            if (resultFuture.isCancelled()) cancelRunning.run();
        });
        return resultFuture;
    }

    private ResponseEntity<JsonNode> execute(Request r, String userSource, long deadline, String trace) {
        ProblemJudgeSnapshot snapshot =
                prerequisites.resolveProblemJudgeSnapshot(r.problemId().toString(), r.languageId());
        if (snapshot == null
                || !r.problemId().toString().equals(snapshot.problemId())
                || !JudgeSources.consistent(snapshot)
                || !r.languageId().equals(snapshot.languageId())) throw unavailable();
        // 与正式提交同一套合并：CORE 送驱动文件 + 用户文件，judging-service 据前缀行数换算报错行号。
        JudgeSources judgeSources = JudgeSources.of(snapshot, userSource);
        var body = new java.util.LinkedHashMap<String, Object>(Map.of(
                "problemId",
                snapshot.problemId(),
                "languageId",
                r.languageId(),
                "source",
                judgeSources.mainFileSource(),
                "inputText",
                r.inputText(),
                "deadlineEpochMs",
                deadline));
        if (judgeSources.solutionFileSource() != null) {
            body.put("solutionSource", judgeSources.solutionFileSource());
            body.put("solutionPrefixLineCount", judgeSources.solutionPrefixLineCount());
        }
        long remaining = deadline - System.currentTimeMillis();
        if (remaining <= 0) throw timeout();
        var builder = HttpRequest.newBuilder(URI.create(url.replaceAll("/$", "") + "/internal/submission/trials"))
                .timeout(Duration.ofMillis(remaining))
                .header("Content-Type", "application/json")
                .header("Authorization", calls.authorization(ServiceNames.JUDGING, null))
                .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body)));
        if (trace != null && trace.matches("[a-f0-9]{2}-[a-f0-9]{32}-[a-f0-9]{16}-[a-f0-9]{2}"))
            builder.header("traceparent", trace);
        var future = http.sendAsync(builder.build(), ignored -> new LimitedBody(1024 * 1024));
        try {
            var response = future.get(remaining, TimeUnit.MILLISECONDS);
            if (response.statusCode() != 200) {
                org.slf4j.LoggerFactory.getLogger(getClass())
                        .warn("custom.run.failed stage=judging httpStatus={}", response.statusCode());
                throw switch (response.statusCode()) {
                    case 429 -> failure(HttpStatus.TOO_MANY_REQUESTS, "RUN_BUSY", "运行服务繁忙，请稍后重试。");
                    case 422 -> failure(HttpStatus.UNPROCESSABLE_ENTITY, "RUN_LIMIT_UNSUPPORTED", "此题目的执行预算超过自测期限。");
                    case 504 -> timeout();
                    default -> unavailable();
                };
            }
            var result = json.readTree(response.body());
            if (!result.isObject()
                    || !Set.of(
                                    "COMPLETED",
                                    "COMPILE_ERROR",
                                    "RUNTIME_ERROR",
                                    "TIME_LIMIT_EXCEEDED",
                                    "MEMORY_LIMIT_EXCEEDED",
                                    "OUTPUT_LIMIT_EXCEEDED")
                            .contains(result.path("status").asText())) throw unavailable();
            var output = json.createObjectNode();
            for (String field : List.of(
                    "status", "cpuNs", "memoryBytes", "stdout", "stderr", "compileDiagnostic", "effectiveLimits"))
                if (result.has(field)) output.set(field, result.get(field));
            output.put("problemId", snapshot.problemId());
            output.put("languageId", r.languageId());
            return ResponseEntity.ok().header("Cache-Control", "no-store").body(output);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw timeout();
        } catch (TimeoutException e) {
            throw timeout();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof HttpTimeoutException) throw timeout();
            throw unavailable();
        } finally {
            if (!future.isDone()) future.cancel(true);
        }
    }

    @PreDestroy
    public void close() {
        executor.shutdownNow();
    }

    private static SubmissionException failure(HttpStatus s, String c, String m) {
        return new SubmissionException(s, c, m);
    }

    private static SubmissionException unavailable() {
        return failure(HttpStatus.SERVICE_UNAVAILABLE, "CUSTOM_RUN_UNAVAILABLE", "运行服务暂不可用。");
    }

    private static SubmissionException timeout() {
        return failure(HttpStatus.GATEWAY_TIMEOUT, "CUSTOM_RUN_TIMEOUT", "本次运行结果未能确认，请稍后重试。");
    }
}
