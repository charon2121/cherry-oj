package com.cherryoj.problemservice.integration.judging;

import com.cherryoj.http.LimitedHttpBody;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.CallUser;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.config.JudgingClientProperties;
import java.io.IOException;
import java.net.ConnectException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
public final class HttpJudgingClient implements JudgingClient {
    private static final int MAX_RESPONSE_BYTES = 1_048_576;
    private static final String TRACEPARENT_PATTERN = "^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$";

    private final JudgingClientProperties properties;
    private final ObjectMapper json;
    private final HttpClient http;
    private final CallTokenSigner calls;

    public HttpJudgingClient(JudgingClientProperties properties, ObjectMapper json, CallTokenSigner calls) {
        this.properties = properties;
        this.json = json;
        this.calls = calls;
        this.http = LimitedHttpBody.newClient(properties.connectTimeout());
    }

    @Override
    public void prepareLimits(JudgingDtos.PrepareLimitsRequest value, CallUser admin, String traceparent) {
        send(
                request("/internal/admin/limits/prepare", admin, traceparent)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(writeJson(value)))
                        .build(),
                Void.class);
    }

    @Override
    public boolean testDataInUse(String problemId, String testDataDigest) {
        String path = "/internal/judging/test-data-in-use?problemId=" + encode(problemId) + "&testDataDigest="
                + encode(testDataDigest);
        var response = send(request(path, null, null).GET().build(), JsonNode.class);
        if (response == null || response.size() != 1 || !response.path("inUse").isBoolean()) {
            throw downstream("JUDGING_INVALID_RESPONSE", "无法核对测试数据引用。");
        }
        return response.path("inUse").asBoolean();
    }

    @Override
    public JudgingDtos.ProblemReadiness problemReadiness(
            JudgingDtos.ProblemReadinessRequest value, String limitSetId, String traceparent) {
        return send(
                request(withLimitSet("/internal/problems/readiness", limitSetId), null, traceparent)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(writeJson(value)))
                        .build(),
                JudgingDtos.ProblemReadiness.class);
    }

    @Override
    public JudgingDtos.AdminReadinessBatch adminReadinessBatch(
            JudgingDtos.ProblemReadinessRequest value, String limitSetId, CallUser admin, String traceparent) {
        return send(
                request(withLimitSet("/internal/admin/readiness/batch", limitSetId), admin, traceparent)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(writeJson(value)))
                        .build(),
                JudgingDtos.AdminReadinessBatch.class);
    }

    @Override
    public JudgingDtos.LanguageLimitsList limits(
            String problemId,
            List<String> languageIds,
            String testDataDigest,
            long maxTestcaseIoBytes,
            String limitSetId,
            CallUser admin,
            String traceparent) {
        String query = "?problemId=" + encode(problemId) + "&testDataDigest=" + encode(testDataDigest)
                + "&maxTestcaseIoBytes=" + maxTestcaseIoBytes;
        for (String languageId : languageIds) query += "&languageIds=" + encode(languageId);
        return send(
                request(withLimitSet("/internal/admin/limits" + query, limitSetId), admin, traceparent)
                        .GET()
                        .build(),
                JudgingDtos.LanguageLimitsList.class);
    }

    @Override
    public JudgingDtos.Calibration calibrate(
            JudgingDtos.CalibrationRequest value, String limitSetId, CallUser admin, String traceparent) {
        HttpRequest request = request(withLimitSet("/internal/admin/calibrations", limitSetId), admin, traceparent)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(writeJson(value)))
                .build();
        return send(request, JudgingDtos.Calibration.class);
    }

    @Override
    public void setLimits(
            JudgingDtos.SetProblemLimitsRequest value, String limitSetId, CallUser admin, String traceparent) {
        send(
                request(withLimitSet("/internal/admin/limits", limitSetId), admin, traceparent)
                        .header("Content-Type", "application/json")
                        .PUT(HttpRequest.BodyPublishers.ofByteArray(writeJson(value)))
                        .build(),
                Void.class);
    }

    @Override
    public void revokeOverride(
            JudgingDtos.OverrideRemoval target, String limitSetId, CallUser admin, String traceparent) {
        String path = "/internal/admin/calibrations/overrides/" + encode(target.languageId())
                + "?problemId=" + encode(target.problemId())
                + "&calibrationId=" + encode(target.calibrationId())
                + "&testDataDigest=" + encode(target.testDataDigest());
        send(
                request(withLimitSet(path, limitSetId), admin, traceparent)
                        .DELETE()
                        .build(),
                Void.class);
    }

    @Override
    public JudgingDtos.Readiness readiness(
            String problemId,
            String languageId,
            String testDataDigest,
            long maxTestcaseIoBytes,
            int testcaseCount,
            String limitSetId,
            CallUser admin,
            String traceparent) {
        String query = "?problemId=" + encode(problemId)
                + "&languageId=" + encode(languageId)
                + "&testDataDigest=" + encode(testDataDigest)
                + "&maxTestcaseIoBytes=" + maxTestcaseIoBytes
                + "&testcaseCount=" + testcaseCount;
        var result = send(
                request(withLimitSet("/internal/admin/readiness" + query, limitSetId), admin, traceparent)
                        .GET()
                        .build(),
                JudgingDtos.Readiness.class);
        if (result == null || !result.consistent()) throw downstream("JUDGING_INVALID_RESPONSE", "判题服务返回的就绪检查不完整或不一致。");
        return result;
    }

    private HttpRequest.Builder request(String path, CallUser admin, String traceparent) {
        HttpRequest.Builder request = HttpRequest.newBuilder(resolve(path))
                .timeout(properties.requestTimeout())
                .header("Authorization", calls.authorization(ServiceNames.JUDGING, admin))
                .header("Accept", "application/json");
        if (traceparent != null && traceparent.matches(TRACEPARENT_PATTERN)) request.header("traceparent", traceparent);
        return request;
    }

    private <T> T send(HttpRequest request, Class<T> responseType) {
        try {
            var response = LimitedHttpBody.send(http, request, MAX_RESPONSE_BYTES, properties.requestTimeout());
            byte[] bytes = response.body();
            if (response.statusCode() < 200 || response.statusCode() >= 300) throw status(response.statusCode(), bytes);
            if (responseType == Void.class) {
                if (response.statusCode() != 204 || bytes.length != 0)
                    throw downstream("JUDGING_INVALID_RESPONSE", "判题服务未确认运行限制变更。");
                return null;
            }
            try {
                if (responseType == JsonNode.class) {
                    if (response.statusCode() != 200) throw downstream("JUDGING_INVALID_RESPONSE", "无法核对测试数据引用。");
                    return responseType.cast(json.reader()
                            .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                            .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                            .readTree(bytes));
                }
                return json.readValue(bytes, responseType);
            } catch (Exception error) {
                throw downstream("JUDGING_INVALID_RESPONSE", "判题服务响应格式无效。");
            }
        } catch (LimitedHttpBody.TooLarge error) {
            throw downstream("JUDGING_INVALID_RESPONSE", "判题服务响应超限。");
        } catch (HttpTimeoutException error) {
            throw new ProblemApiException(HttpStatus.GATEWAY_TIMEOUT, "JUDGING_TIMEOUT", "判题服务请求超时，请读取状态后重试。");
        } catch (ConnectException error) {
            throw new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_UNAVAILABLE", "判题服务暂时不可用。");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_INTERRUPTED", "判题服务请求已中断。");
        } catch (IOException error) {
            throw downstream("JUDGING_IO_FAILURE", "判题服务通信失败。");
        }
    }

    private byte[] writeJson(Object value) {
        try {
            return json.writeValueAsBytes(value);
        } catch (Exception error) {
            throw new IllegalStateException("Could not encode judging request", error);
        }
    }

    private URI resolve(String path) {
        String base = properties.baseUrl().toString();
        return URI.create((base.endsWith("/") ? base.substring(0, base.length() - 1) : base) + path);
    }

    private static String withLimitSet(String path, String id) {
        return id == null ? path : path + (path.contains("?") ? "&" : "?") + "limitSetId=" + encode(id);
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private ProblemApiException status(int status, byte[] body) {
        String code;
        try {
            code = json.readTree(body).path("code").asString("");
        } catch (RuntimeException ignored) {
            code = "";
        }
        if (status == 503) {
            String detail = switch (code) {
                case "NO_ONLINE_JUDGE_NODE" -> "当前没有在线判题节点，请启动节点并等待注册后重试。";
                case "JUDGE_NODE_UNREACHABLE" -> "判题节点暂时无法连接，请等待节点恢复后重试。";
                default -> null;
            };
            if (detail != null) return new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, code, detail);
        }
        if (status == 409) {
            if ("TEST_DATA_CHANGED".equals(code))
                return new ProblemApiException(HttpStatus.CONFLICT, code, "测试数据已变化，请刷新运行限制。");
            String detail = switch (code) {
                case "CALIBRATION_STATE_CONFLICT" -> "运行限制已变化，请刷新后重试。";
                case "OVERRIDE_ON_BASE_LANGUAGE" -> "当前基准语言不能单独覆盖，请修改基准限制。";
                default -> "判题资源状态冲突。";
            };
            return new ProblemApiException(HttpStatus.CONFLICT, "JUDGING_STATE_CONFLICT", detail);
        }
        if (status == 422 || status == 400) {
            String detail = switch (code) {
                case "LANGUAGE_NOT_BASE_ELIGIBLE" -> "该语言不能作为基准，请选择其他语言。";
                case "LIMIT_ABOVE_PLATFORM" -> "单点运行限制或整题执行预算超过平台上限，请调低限制或减少测试点后重试。";
                default -> "判题服务拒绝了请求数据。";
            };
            return new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "JUDGING_VALIDATION_FAILED", detail);
        }
        if (status >= 500)
            return new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_UNAVAILABLE", "判题服务暂时不可用。");
        return downstream("JUDGING_REJECTED", "判题服务拒绝了请求。");
    }

    private static ProblemApiException downstream(String code, String message) {
        return new ProblemApiException(HttpStatus.BAD_GATEWAY, code, message);
    }
}
