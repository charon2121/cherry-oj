package com.cherryoj.submissionservice.integration;

import com.cherryoj.http.ExecutionJsonLimits;
import com.cherryoj.http.InternalHttpRequest;
import com.cherryoj.http.LimitedHttpBody;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.submissionservice.api.SubmissionException;
import com.cherryoj.submissionservice.judging.ExecutionProfile;
import com.cherryoj.submissionservice.judging.ProblemJudgeSnapshot;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
public class HttpSubmissionPrerequisites implements SubmissionPrerequisites {
    private static final Logger LOGGER = LoggerFactory.getLogger(HttpSubmissionPrerequisites.class);
    private static final int MAX_PROFILE_BYTES = 4 * 1024 * 1024;
    private final String problemUrl, judgingUrl;
    private final CallTokenSigner calls;
    private final ObjectMapper json;
    private final HttpClient http = LimitedHttpBody.newClient(Duration.ofSeconds(2));

    public HttpSubmissionPrerequisites(
            ObjectMapper json,
            @Value("${cherry.submission.problem-url}") String problemUrl,
            @Value("${cherry.submission.judging-url}") String judgingUrl,
            CallTokenSigner calls) {
        this.json = json;
        this.problemUrl = problemUrl;
        this.judgingUrl = judgingUrl;
        this.calls = calls;
    }

    public ProblemJudgeSnapshot resolveProblemJudgeSnapshot(String problemId, String languageId) {
        return post(
                problemUrl,
                "/internal/submission/problem-snapshot",
                ServiceNames.PROBLEM,
                Map.of("problemId", problemId, "languageId", languageId),
                ProblemJudgeSnapshot.class,
                ExecutionJsonLimits.SNAPSHOT_BYTES);
    }

    public ExecutionProfile resolveExecutionProfile(ProblemJudgeSnapshot snapshot) {
        return post(
                judgingUrl,
                "/internal/submission/execution-profile",
                ServiceNames.JUDGING,
                Map.of("problemId", snapshot.problemId(), "languageId", snapshot.languageId(), "purpose", "formal"),
                ExecutionProfile.class,
                MAX_PROFILE_BYTES);
    }

    private <T> T post(String base, String path, String audience, Object body, Class<T> type, int maxBytes) {
        try {
            var builder = InternalHttpRequest.builder(base, path, Duration.ofSeconds(5), null)
                    .header("Authorization", calls.authorization(audience, null));
            var request = InternalHttpRequest.postJson(builder, json.writeValueAsBytes(body));
            var response = LimitedHttpBody.send(http, request, maxBytes, Duration.ofSeconds(6));
            if (response.statusCode() == 404)
                throw new SubmissionException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_AVAILABLE", "题目当前不可提交。");
            if (response.statusCode() == 422)
                throw new SubmissionException(HttpStatus.UNPROCESSABLE_CONTENT, "UNSUPPORTED_LANGUAGE", "当前题目不支持这门语言。");
            if (response.statusCode() != 200) throw unavailable(path, "status " + response.statusCode());
            return json.readValue(response.body(), type);
        } catch (SubmissionException error) {
            throw error;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw unavailable(path, "interrupted");
        } catch (Exception error) {
            throw unavailable(path, error.getClass().getSimpleName());
        }
    }
    // 对用户统一说"暂时无法判题"，但运维要能看出是哪个依赖、因为什么失败；不记令牌与请求体。
    private static SubmissionException unavailable(String path, String reason) {
        LOGGER.atWarn()
                .addKeyValue("event", "submission.prerequisite.unavailable")
                .addKeyValue("path", path)
                .addKeyValue("reason", reason)
                .log("submission.prerequisite.unavailable");
        return new SubmissionException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_NOT_READY", "当前题目暂时无法判题。");
    }
}
