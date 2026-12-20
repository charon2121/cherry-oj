package com.cherryoj.judgingservice.problem;

import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.judgingservice.api.JudgingDtos;
import com.cherryoj.judgingservice.http.LimitedHttpBody;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Component;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;

@Component
public class HttpProblemTestDataClient implements ProblemTestDataClient {
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();
    private final ProblemServiceProperties properties;
    private final ObjectMapper json;
    private final CallTokenSigner calls;

    public HttpProblemTestDataClient(ProblemServiceProperties properties, ObjectMapper json, CallTokenSigner calls) {
        this.properties = properties;
        this.json = json;
        this.calls = calls;
    }

    @Override
    public ProblemTestData current(String problemId, String traceParent) {
        return fetch(problemId, null, traceParent);
    }

    @Override
    public ProblemTestData byDigest(String problemId, String digest, String traceParent) {
        if (digest == null || !digest.matches(JudgingDtos.SHA_PATTERN))
            throw new ProblemTestDataException("TEST_DATA_INVALID");
        return fetch(problemId, digest, traceParent);
    }

    private ProblemTestData fetch(String problemId, String digest, String traceParent) {
        UUID.fromString(problemId);
        var builder = HttpRequest.newBuilder(
                        URI.create(properties.url().replaceAll("/$", "") + "/internal/judging/problems/" + problemId
                                + "/test-data" + (digest == null ? "" : "?testDataDigest=" + digest)))
                .timeout(Duration.ofSeconds(5))
                .header("Authorization", calls.authorization(ServiceNames.PROBLEM, null))
                .GET();
        if (traceParent != null && traceParent.matches("[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}")) {
            builder.header("traceparent", traceParent);
        }
        var future = http.sendAsync(builder.build(), ignored -> new LimitedHttpBody(65536));
        try {
            var response = future.get(6, TimeUnit.SECONDS);
            if (response.statusCode() == 404) throw new ProblemTestDataException("TEST_DATA_MISSING");
            if (response.statusCode() == 401 || response.statusCode() == 403) {
                throw new ProblemTestDataException("CALL_REJECTED");
            }
            if (response.statusCode() != 200) throw new ProblemTestDataException("TEST_DATA_UNAVAILABLE");
            var payload = json.reader()
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readTree(response.body());
            if (payload.has("limitSetId") && !payload.get("limitSetId").isString())
                throw new ProblemTestDataException("TEST_DATA_INVALID");
            var data = json.treeToValue(payload, ProblemTestData.class);
            if (data.location() == null
                    || data.location().isBlank()
                    || data.digest() == null
                    || !data.digest().matches(JudgingDtos.SHA_PATTERN)
                    || (digest != null && !digest.equals(data.digest()))
                    || (data.limitSetId() != null && !data.limitSetId().matches(JudgingDtos.UUID_PATTERN))
                    || data.testcaseCount() < 1
                    || data.testcaseCount() > 1000
                    || data.maxTestcaseIoBytes() == null
                    || data.maxTestcaseIoBytes() < 0) {
                throw new ProblemTestDataException("TEST_DATA_INVALID");
            }
            return data;
        } catch (ProblemTestDataException error) {
            throw error;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new ProblemTestDataException("TEST_DATA_UNAVAILABLE");
        } catch (Exception error) {
            throw new ProblemTestDataException("TEST_DATA_UNAVAILABLE");
        } finally {
            if (!future.isDone()) future.cancel(true);
        }
    }
}
