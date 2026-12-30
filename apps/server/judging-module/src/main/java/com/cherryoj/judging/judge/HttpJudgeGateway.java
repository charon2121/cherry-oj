package com.cherryoj.judging.judge;

import com.cherryoj.contract.judging.VerificationTrial;
import com.cherryoj.http.LimitedHttpBody;
import com.cherryoj.json.StrictJson;
import com.cherryoj.judging.config.JudgingProperties;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import org.springframework.stereotype.Component;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;

@Component
public final class HttpJudgeGateway implements JudgeGateway {
    // Up to 1000 cases include 4 KiB output + 8 KiB stderr + diff. JSON escaping can
    // multiply those bytes by six. These private fields are discarded by JudgeResult.
    private static final int MAX_RESULT_BYTES = 96 * 1024 * 1024;
    private final HttpClient client;
    private final ObjectMapper json;
    private final JudgingProperties properties;

    public HttpJudgeGateway(HttpClient client, ObjectMapper json, JudgingProperties properties) {
        this.client = client;
        this.json = StrictJson.configure(json.rebuild())
                .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .build();
        this.properties = properties;
    }

    @Override
    public JudgeResult judge(String endpointRef, JudgeRequest request, String traceParent) throws JudgeCallException {
        return judge(endpointRef, request, traceParent, properties.judgeTimeout());
    }

    @Override
    public JudgeResult judge(String endpointRef, JudgeRequest request, String traceParent, java.time.Duration budget)
            throws JudgeCallException {
        JudgeResult result = send(endpointRef, request, traceParent, budget, JudgeResult.class);
        if (result == null || result.verdict() == null) throw new JudgeCallException("JUDGE_RESPONSE_INVALID");
        return result;
    }

    @Override
    public tools.jackson.databind.JsonNode verification(
            String endpoint, JudgeRequest request, java.time.Duration budget) throws JudgeCallException {
        if (!"trial".equals(request.mode()) || request.testDataLocation() != null) throw new JudgeCallException(400);
        // 超大单组按实际序列化长度预检。控制字符转义后最多膨胀六倍，不能先把超限 JSON 整个分配到堆上。
        if (request.testcases().size() == 1) {
            var test = request.testcases().getFirst();
            if (test.input().length()
                            + (test.expected() == null ? 0 : test.expected().length())
                    > 2 << 20) {
                var counter = new ByteCounter();
                json.writeValue(counter, request);
                if (counter.bytes > VerificationTrial.MAX_REQUEST_BYTES) throw new JudgeCallException(413);
            }
        }
        return send(endpoint, request, null, budget, tools.jackson.databind.JsonNode.class);
    }

    private static final class ByteCounter extends OutputStream {
        private long bytes;

        @Override
        public void write(int b) {
            bytes++;
        }

        @Override
        public void write(byte[] data, int off, int len) {
            bytes += len;
        }
    }

    private <T> T send(
            String endpointRef, JudgeRequest request, String traceParent, java.time.Duration budget, Class<T> type)
            throws JudgeCallException {
        try {
            URI base = URI.create(endpointRef);
            if (!"http".equals(base.getScheme()) && !"https".equals(base.getScheme())) {
                throw new JudgeCallException("JUDGE_ENDPOINT_INVALID");
            }
            URI endpoint = base.resolve(base.getPath().endsWith("/") ? "judge" : base.getPath() + "/judge");
            byte[] body = json.writeValueAsBytes(request);
            if (type == tools.jackson.databind.JsonNode.class && body.length > VerificationTrial.MAX_REQUEST_BYTES)
                throw new JudgeCallException(413);
            HttpRequest.Builder builder = HttpRequest.newBuilder(endpoint)
                    .timeout(budget)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body));
            if (traceParent != null && !traceParent.isBlank()) builder.header("traceparent", traceParent);
            var response = LimitedHttpBody.send(client, builder.build(), MAX_RESULT_BYTES, budget);
            if (response.statusCode() != 200) throw new JudgeCallException(response.statusCode());
            return json.readValue(response.body(), type);
        } catch (JudgeCallException error) {
            throw error;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new JudgeCallException("JUDGE_CALL_INTERRUPTED", error);
        } catch (java.io.IOException | RuntimeException error) {
            throw new JudgeCallException("JUDGE_CALL_FAILED", error);
        }
    }
}
