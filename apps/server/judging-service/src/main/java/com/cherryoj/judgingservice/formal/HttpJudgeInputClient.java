package com.cherryoj.judgingservice.formal;

import com.cherryoj.http.ExecutionJsonLimits;
import com.cherryoj.http.LimitedHttpBody;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.judgingservice.api.JudgingApiException;
import com.cherryoj.judgingservice.api.JudgingDtos;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
public class HttpJudgeInputClient implements JudgeInputClient {
    private final HttpClient http = LimitedHttpBody.newClient(Duration.ofSeconds(2));
    private final FormalProperties properties;
    private final ObjectMapper json;
    private final CallTokenSigner calls;

    public HttpJudgeInputClient(FormalProperties properties, ObjectMapper json, CallTokenSigner calls) {
        this.properties = properties;
        this.json = json;
        this.calls = calls;
    }

    @Override
    public JudgeInput get(String submissionId, String traceParent) {
        UUID.fromString(submissionId);
        try {
            var payload = fetch("judge-inputs/" + submissionId, traceParent, ExecutionJsonLimits.JUDGE_INPUT_BYTES);
            if (!JudgeInputValidator.validDigest(payload.path("testDataDigest").stringValue(null)))
                throw new FormalFailure("INVALID_JUDGE_INPUT");
            return json.treeToValue(payload, JudgeInput.class);
        } catch (FormalFailure failure) {
            throw failure;
        } catch (RuntimeException error) {
            throw new FormalFailure("JUDGE_INPUT_UNAVAILABLE");
        }
    }

    @Override
    public boolean testDataInUse(String problemId, String testDataDigest, String traceParent) {
        if (!problemId.matches(JudgingDtos.UUID_PATTERN) || !testDataDigest.matches(JudgingDtos.SHA_PATTERN))
            throw new IllegalArgumentException("invalid test data reference");
        try {
            var value = fetch(
                    "test-data-in-use?problemId=" + problemId + "&testDataDigest=" + testDataDigest, traceParent, 1024);
            // 只有明确且唯一的布尔 false 才能被回收方当成无引用。
            if (value.isObject() && value.size() == 1 && value.path("inUse").isBoolean())
                return value.path("inUse").booleanValue();
        } catch (RuntimeException error) {
            throw usageUnavailable();
        }
        throw usageUnavailable();
    }

    private static JudgingApiException usageUnavailable() {
        return new JudgingApiException(HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_USAGE_UNAVAILABLE", "无法确认测试数据引用。");
    }

    private JsonNode fetch(String resource, String traceParent, int maxBytes) {
        var builder = HttpRequest.newBuilder(
                        URI.create(properties.submissionUrl().replaceAll("/$", "") + "/internal/judging/" + resource))
                .timeout(Duration.ofSeconds(5))
                .header("Authorization", calls.authorization(ServiceNames.SUBMISSION, null))
                .GET();
        if (traceParent != null) builder.header("traceparent", traceParent);
        try {
            var response = LimitedHttpBody.send(http, builder.build(), maxBytes, Duration.ofSeconds(6));
            if (response.statusCode() != 200) throw new FormalFailure("JUDGE_INPUT_UNAVAILABLE");
            return json.reader()
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readTree(response.body());
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new FormalFailure("JUDGE_INPUT_INTERRUPTED");
        } catch (Exception error) {
            throw new FormalFailure("JUDGE_INPUT_UNAVAILABLE");
        }
    }
}
