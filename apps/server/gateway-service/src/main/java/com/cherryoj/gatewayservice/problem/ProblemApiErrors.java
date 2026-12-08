package com.cherryoj.gatewayservice.problem;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import com.cherryoj.gatewayservice.api.DownstreamCallRejection;
import java.util.Set;
import java.util.concurrent.TimeoutException;
import org.springframework.core.codec.DecodingException;
import org.springframework.core.io.buffer.DataBufferLimitException;
import org.springframework.http.HttpStatus;
import org.springframework.web.reactive.function.client.WebClientRequestException;

final class ProblemApiErrors {
    private static final Set<String> SAFE_CLIENT_CODES = Set.of(
            "VALIDATION_FAILED",
            "MALFORMED_REQUEST",
            "INVALID_QUERY",
            "INVALID_CURSOR",
            "PROBLEM_NOT_FOUND",
            "LANGUAGE_NOT_FOUND",
            "TEST_DATA_NOT_FOUND",
            "TEST_DATA_FILE_NOT_FOUND",
            "TEST_DATA_CHANGED",
            "ROW_VERSION_CONFLICT",
            "RESOURCE_STATE_CONFLICT",
            "SLUG_CONFLICT",
            "PAYLOAD_TOO_LARGE",
            "UNSUPPORTED_MEDIA_TYPE",
            "DUPLICATE_LANGUAGE",
            "UNSUPPORTED_LANGUAGE",
            "TEST_DATA_EMPTY",
            "INVALID_TEST_DATA_ARCHIVE",
            "INVALID_PROBLEM_PACKAGE",
            "IDEMPOTENCY_CONFLICT",
            "AUTHORING_COMPARISON_UNAVAILABLE",
            "AUTHORING_JOB_NOT_FOUND",
            "AUTHORING_INPUT_CHANGED",
            "AUTHORING_ARTIFACT_CHANGED",
            "AUTHORING_QUEUE_FULL",
            "JUDGING_STATE_CONFLICT",
            "JUDGING_VALIDATION_FAILED");

    private ProblemApiErrors() {}

    static ApiProblemException map(Throwable error, boolean publicApi) {
        return map(error, publicApi, null);
    }

    static ApiProblemException map(Throwable error, boolean publicApi, String requestId) {
        if (error instanceof ApiProblemException problem) {
            return problem;
        }
        if (error instanceof TimeoutException) {
            return gatewayTimeout();
        }
        if (error instanceof WebClientRequestException) {
            return unavailable();
        }
        if (error instanceof DecodingException || error instanceof DataBufferLimitException) {
            return badGateway();
        }
        if (error instanceof ProblemServiceClientException upstream) {
            int status = upstream.status().value();
            if (!publicApi && status == 503) {
                String detail = switch (upstream.code()) {
                    case "NO_ONLINE_JUDGE_NODE" -> "当前没有在线判题节点，请启动节点并等待注册后重试。";
                    case "JUDGE_NODE_UNREACHABLE" -> "判题节点暂时无法连接，请等待节点恢复后重试。";
                    case "JUDGE_NODE_DATA_REJECTED" -> "判题节点拒绝测试数据，请检查数据包后重新部署。";
                    case "JUDGE_NODE_RECEIPT_MISMATCH" -> "判题节点返回的数据回执不匹配，请重新部署或联系管理员。";
                    case "PROBLEM_PACKAGE_ASSET_UNAVAILABLE", "TEST_DATA_STORAGE_UNAVAILABLE" ->
                        "题目材料暂时无法完整读取或写入，请检查测试数据存储后重试。";
                    case "AUTHORING_UNAVAILABLE" -> upstream.detail() == null ? "出题服务暂不可用。" : upstream.detail();
                    default -> null;
                };
                if (detail != null)
                    return new ApiProblemException(HttpStatus.SERVICE_UNAVAILABLE, upstream.code(), "服务暂不可用", detail);
            }
            if (status >= 500) {
                return status == 504 ? gatewayTimeout() : unavailable();
            }
            // problem-service 的 401 只可能是调用令牌被拒：gateway 不转发任何需要它自己认证的东西。
            if (status == 401 || DownstreamCallRejection.isTrustFailure(status, upstream.code())) {
                DownstreamCallRejection.record("problem-service", requestId, status, upstream.code());
                return DownstreamCallRejection.unavailable();
            }
            if (status == 403) {
                return client(HttpStatus.FORBIDDEN, "FORBIDDEN");
            }
            if (publicApi && status == 404) {
                return "PROBLEM_NOT_FOUND".equals(upstream.code())
                        ? client(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND")
                        : badGateway();
            }
            if (!SAFE_CLIENT_CODES.contains(upstream.code())) {
                return badGateway();
            }
            HttpStatus clientStatus = HttpStatus.resolve(status);
            return clientStatus != null && clientStatus.is4xxClientError()
                    ? client(clientStatus, upstream.code(), upstream.detail())
                    : badGateway();
        }
        return badGateway();
    }

    private static ApiProblemException client(HttpStatus status, String code) {
        return client(status, code, null);
    }

    private static ApiProblemException client(HttpStatus status, String code, String upstreamDetail) {
        return new ApiProblemException(
                status,
                code,
                switch (status) {
                    case BAD_REQUEST -> "请求格式错误";
                    case FORBIDDEN -> "无权访问";
                    case NOT_FOUND -> "资源不存在";
                    case CONFLICT -> "资源状态冲突";
                    case CONTENT_TOO_LARGE -> "请求体过大";
                    case UNSUPPORTED_MEDIA_TYPE -> "媒体类型不受支持";
                    case UNPROCESSABLE_CONTENT -> "请求参数校验失败";
                    default -> "请求失败";
                },
                upstreamDetail != null
                        ? upstreamDetail
                        : switch (status) {
                            case FORBIDDEN -> "当前身份无权执行此操作。";
                            case NOT_FOUND -> "请求的资源不存在。";
                            case CONFLICT -> "资源当前状态不允许此操作。";
                            case CONTENT_TOO_LARGE -> "请求体超过允许大小。";
                            case UNSUPPORTED_MEDIA_TYPE -> "请使用受支持的请求格式。";
                            case UNPROCESSABLE_CONTENT -> "请检查请求内容。";
                            default -> "请求无法完成。";
                        });
    }

    private static ApiProblemException unavailable() {
        return new ApiProblemException(
                HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE", "服务暂不可用", "服务暂时不可用，请稍后重试。");
    }

    private static ApiProblemException gatewayTimeout() {
        return new ApiProblemException(HttpStatus.GATEWAY_TIMEOUT, "GATEWAY_TIMEOUT", "上游响应超时", "服务暂时不可用，请稍后重试。");
    }

    private static ApiProblemException badGateway() {
        return new ApiProblemException(HttpStatus.BAD_GATEWAY, "BAD_GATEWAY", "上游响应无效", "服务暂时不可用，请稍后重试。");
    }
}
