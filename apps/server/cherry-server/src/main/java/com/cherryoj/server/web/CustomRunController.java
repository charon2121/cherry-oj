package com.cherryoj.server.web;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States;
import com.cherryoj.http.ClosedRequest;
import com.cherryoj.http.Utf8;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.judgingservice.trial.CustomRunDtos;
import com.cherryoj.judgingservice.trial.CustomRunProperties;
import com.cherryoj.judgingservice.trial.CustomRunService;
import com.cherryoj.submissionservice.application.JudgeSources;
import com.cherryoj.submissionservice.integration.SubmissionPrerequisites;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.web.bind.annotation.*;

@RestController
final class CustomRunController {
    private static final RedisScript<Long> RELEASE = RedisScript.of(
            "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", Long.class);
    private final StringRedisTemplate redis;
    private final BrowserSessions sessions;
    private final SubmissionPrerequisites prerequisites;
    private final CustomRunService runs;
    private final boolean enabled;

    CustomRunController(
            StringRedisTemplate redis,
            BrowserSessions sessions,
            SubmissionPrerequisites prerequisites,
            CustomRunService runs,
            @Value("${cherry.custom-run.enabled}") boolean enabled) {
        this.enabled = enabled;
        this.redis = redis;
        this.sessions = sessions;
        this.prerequisites = prerequisites;
        this.runs = runs;
    }

    record Input(
            @NotNull UUID problemId,

            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

            @NotBlank @Size(max = ExecutionLimits.MAX_SOURCE_BYTES)
            String source,

            @NotNull @Size(max = ExecutionLimits.MAX_INPUT_BYTES)
            String inputText)
            implements ClosedRequest {
        @Override
        public String toString() {
            return "Input[private]";
        }
    }

    record Run(
            UUID problemId,
            String languageId,
            @JsonUnwrapped CustomRunDtos.Result result) {}

    @PostMapping("/api/custom-runs")
    ApiSuccess<Run> run(HttpServletRequest request, @Valid @RequestBody Input input) {
        var user = sessions.participant(request, true);
        if (!enabled) throw new BrowserErrors.Rejection(503, "CUSTOM_RUN_DISABLED", "自定义运行暂未开放。");
        if (!Utf8.fits(input.source(), ExecutionLimits.MAX_SOURCE_BYTES)
                || !Utf8.fits(input.inputText(), ExecutionLimits.MAX_INPUT_BYTES))
            throw new BrowserErrors.Rejection(413, "RUN_INPUT_TOO_LARGE", "代码或输入过大。");
        String key = "cherry:server:custom-run:{" + user + "}:active";
        String owner = UUID.randomUUID().toString();
        long deadline = System.currentTimeMillis() + CustomRunProperties.DEADLINE.toMillis();
        if (!Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(key, owner, Duration.ofSeconds(215))))
            throw new BrowserErrors.Rejection(429, "RUN_BUSY", "已有一份代码正在运行。");
        try {
            var snapshot =
                    prerequisites.resolveProblemJudgeSnapshot(input.problemId().toString(), input.languageId());
            if (!JudgeSources.consistent(snapshot))
                throw new BrowserErrors.Rejection(503, "CUSTOM_RUN_UNAVAILABLE", "运行服务暂不可用。");
            var files = JudgeSources.of(snapshot, input.source());
            var result = runs.run(
                    new CustomRunDtos.Request(
                            input.problemId(),
                            input.languageId(),
                            files.mainFileSource(),
                            files.solutionFileSource(),
                            files.solutionPrefixLineCount(),
                            input.inputText(),
                            deadline),
                    null);
            return ApiSuccess.of(
                    new Run(input.problemId(), input.languageId(), result), request.getHeader(BrowserRequests.HEADER));
        } finally {
            try {
                redis.execute(RELEASE, List.of(key), owner);
            } catch (org.springframework.dao.DataAccessException unavailable) {
                org.slf4j.LoggerFactory.getLogger(getClass()).warn("custom.run.lease.release.failed");
            }
        }
    }
}
