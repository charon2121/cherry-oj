package com.cherryoj.judging.trial;

import static com.cherryoj.judging.trial.CustomRunErrors.*;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.error.FailureKind;
import com.cherryoj.http.LimitedHttpBody;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.ExecutionProfileService;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.judge.LanguageFiles;
import com.cherryoj.judging.trial.CustomRunDtos.EffectiveLimits;
import com.cherryoj.judging.trial.CustomRunDtos.Request;
import com.cherryoj.judging.trial.CustomRunDtos.Result;
import com.cherryoj.text.Utf8;
import jakarta.annotation.PreDestroy;
import java.net.http.HttpClient;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

@Service
public class CustomRunService {
    private final ExecutionProfileService profiles;
    private final JudgeNodeRouter router;
    private final FormalProperties budgets;
    private final ObjectMapper json;
    private final HttpClient http;
    private final LanguageCatalog languages;
    private final BoundedTasks tasks;

    CustomRunService(
            ExecutionProfileService profiles,
            JudgeNodeRouter router,
            FormalProperties budgets,
            CustomRunProperties customRunProperties,
            ObjectMapper json,
            HttpClient http,
            LanguageCatalog languages) {
        this.profiles = profiles;
        this.router = router;
        this.budgets = budgets;
        this.tasks = new BoundedTasks(customRunProperties.maxConcurrency());
        this.json = json;
        this.http = http;
        this.languages = languages;
    }

    public Result run(Request request, String trace) {
        return run(request, trace, null);
    }

    public Result run(Request request, String trace, ExecutionProfile approved) {
        CompletableFuture<Result> future = runAsync(request, trace, approved);
        try {
            return future.get();
        } catch (InterruptedException e) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw timeout();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof JudgingApiException known) throw known;
            throw unavailable();
        }
    }

    CompletableFuture<Result> runAsync(Request request, String trace) {
        return runAsync(request, trace, null);
    }

    private CompletableFuture<Result> runAsync(Request request, String trace, ExecutionProfile approved) {
        if (!Utf8.fits(request.source(), ExecutionLimits.MAX_DRIVER_BYTES)
                || (request.solutionSource() != null
                        && !Utf8.fits(request.solutionSource(), ExecutionLimits.MAX_SOLUTION_BYTES))
                || !Utf8.fits(request.inputText(), ExecutionLimits.MAX_INPUT_BYTES))
            throw error(FailureKind.TOO_LARGE, "RUN_INPUT_TOO_LARGE", "代码或输入过大。");
        if ((request.solutionSource() == null) != (request.solutionPrefixLineCount() == null))
            throw error(FailureKind.MALFORMED, "INVALID_RUN_REQUEST", "用户文件与前缀行数必须同时给出。");
        long deadline = Math.min(
                request.deadlineEpochMs(), System.currentTimeMillis() + CustomRunProperties.DEADLINE.toMillis());
        long waitMs = remaining(deadline);
        return tasks.submit(
                waitMs,
                () -> execute(request, trace, deadline, approved),
                () -> error(FailureKind.BUSY, "RUN_BUSY", "运行服务繁忙，请稍后重试。"),
                CustomRunErrors::timeout,
                this::failureForTask);
    }

    private JudgingApiException failureForTask(Throwable error) {
        if (error instanceof ExecutionProfileService.Rejected rejected) return JudgingApiException.from(rejected);
        var known = error instanceof JudgingApiException api ? api : null;
        org.slf4j.LoggerFactory.getLogger(getClass())
                .warn("custom.run.failed stage=execution code={}", known != null ? known.code() : "UNEXPECTED_FAILURE");
        return known != null ? known : unavailable();
    }

    private Result execute(Request r, String trace, long deadline, ExecutionProfile approved) {
        ExecutionProfile profile =
                profiles.resolve(r.problemId().toString(), r.languageId(), ExecutionProfileService.Purpose.TRIAL);
        if (approved != null && !approved.equals(profile))
            throw error(FailureKind.CONFLICT, "TRIAL_CHANGED", "运行条件已变化，请重新确认。");
        var limits = profile.effectiveLimits();
        long clock =
                limits.clockNs() != null ? limits.clockNs() : Math.multiplyExact(limits.cpuNs(), budgets.wallRatio());
        var effective = new EffectiveLimits(limits.cpuNs(), limits.memoryBytes(), clock);
        if (profile.executionBudgetNs() > TimeUnit.MILLISECONDS.toNanos(remaining(deadline))) throw timeout();
        // 自测只用请求里的输入，不读测试数据：由路由器优先分发到未运行正式判题且负载最低的健康节点。
        var lease = router.acquire(r.languageId(), JudgeNodeRouter.Workload.TRIAL);
        if (lease == null) throw unavailable();
        try (lease) {
            var node = lease.node();
            Map<String, Object> body = new LinkedHashMap<>(Map.of(
                    "submissionId",
                    UUID.randomUUID().toString(),
                    "problemId",
                    r.problemId(),
                    "languageId",
                    r.languageId(),
                    "source",
                    r.source(),
                    "limits",
                    effective,
                    "mode",
                    "trial",
                    "testcases",
                    List.of(Map.of("input", r.inputText()))));
            if (r.solutionSource() != null) body.put("solutionSource", r.solutionSource());
            // CORE：报错里用户文件的行号按前缀行数换算；ACM 时两者为 null，只清理路径。
            String solutionFile = r.solutionSource() == null ? null : solutionFile(r.languageId());
            Integer prefixLines = r.solutionPrefixLineCount();
            Duration wait = Duration.ofNanos(
                    Math.min(profile.executionBudgetNs(), TimeUnit.MILLISECONDS.toNanos(remaining(deadline))));
            var request = InternalHttpRequest.postJson(
                    InternalHttpRequest.builder(node.endpoint(), "/judge", wait, trace), json.writeValueAsBytes(body));
            try {
                var received = LimitedHttpBody.send(http, request, 2 * 1024 * 1024, wait);
                if (received.statusCode() != 200) throw new JudgeGateway.JudgeCallException(received.statusCode());
                var tree = json.reader()
                        .with(tools.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                        .with(tools.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                        .readTree(received.body());
                Result result = TrialResultMapper.fromJudge(tree, effective, solutionFile, prefixLines);
                if (Thread.currentThread().isInterrupted()) throw timeout();
                lease.markSucceeded();
                return result;
            } catch (JudgeGateway.JudgeCallException e) {
                if (!Thread.currentThread().isInterrupted() && e.fault() == JudgeGateway.Fault.NODE) lease.markFailed();
                org.slf4j.LoggerFactory.getLogger(getClass())
                        .warn("custom.run.failed stage=judge code={}", e.getMessage());
                throw unavailable();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw timeout();
            } catch (java.io.IOException | RuntimeException e) {
                if (Thread.currentThread().isInterrupted()) throw timeout();
                lease.markFailed();
                if (e instanceof HttpTimeoutException) throw timeout();
                throw unavailable();
            }
        }
    }

    private static long remaining(long deadline) {
        long ms = deadline - System.currentTimeMillis();
        if (ms <= 0) throw timeout();
        return ms;
    }

    /** CORE 自测要用该语言的用户文件名；不支持核心代码模式的语言没有这个名字，直接拒绝而不是送出一个编不过的程序。 */
    private String solutionFile(String languageId) {
        LanguageFiles files = languages.coreFiles(languageId);
        if (files == null) throw error(FailureKind.INVALID, "UNSUPPORTED_LANGUAGE", "该语言不支持核心代码模式。");
        return files.solutionFile();
    }

    @PreDestroy
    public void close() {
        tasks.close();
    }
}
