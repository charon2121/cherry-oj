package com.cherryoj.server.web.api;

import java.net.URI;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;

public record ProblemDescription(String code, String title, String detail) {
    private static final String INTERNAL_ERROR_DETAIL = "服务暂时不可用，请稍后重试。";

    public ProblemDetail body(HttpStatusCode status, String requestId, List<FieldViolation> violations) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setType(URI.create("urn:cherry-oj:problem:" + problemType(code)));
        problem.setTitle(title);
        problem.setInstance(URI.create("urn:cherry-oj:request:" + requestId));
        problem.setProperty("code", code);
        problem.setProperty("meta", new ApiMeta(requestId));
        if (!violations.isEmpty()) {
            problem.setProperty("violations", violations);
        }

        return problem;
    }

    private static String problemType(String code) {
        return code.toLowerCase(Locale.ROOT).replace('_', '-');
    }

    public static ProblemDescription describe(HttpStatusCode statusCode) {
        HttpStatus status = HttpStatus.resolve(statusCode.value());
        if (status == null) {
            return new ProblemDescription("HTTP_ERROR", "请求失败", "请求无法完成。");
        }

        return switch (status) {
            case BAD_REQUEST -> new ProblemDescription("MALFORMED_REQUEST", "请求格式错误", "请求格式无效。");
            case UNAUTHORIZED -> new ProblemDescription("UNAUTHENTICATED", "未认证", "请先完成登录认证。");
            case FORBIDDEN -> new ProblemDescription("FORBIDDEN", "无权访问", "当前身份无权执行此操作。");
            case NOT_FOUND -> new ProblemDescription("NOT_FOUND", "资源不存在", "请求的资源不存在。");
            case METHOD_NOT_ALLOWED -> new ProblemDescription("METHOD_NOT_ALLOWED", "请求方法不受支持", "该资源不支持当前请求方法。");
            case CONFLICT -> new ProblemDescription("CONFLICT", "资源状态冲突", "资源当前状态不允许此操作。");
            case PRECONDITION_FAILED -> new ProblemDescription("PRECONDITION_FAILED", "前置条件失败", "请求的前置条件不成立。");
            case CONTENT_TOO_LARGE -> new ProblemDescription("PAYLOAD_TOO_LARGE", "请求体过大", "请求体超过允许大小。");
            case UNSUPPORTED_MEDIA_TYPE -> new ProblemDescription("UNSUPPORTED_MEDIA_TYPE", "媒体类型不受支持", "请使用受支持的请求格式。");
            case UNPROCESSABLE_CONTENT -> new ProblemDescription("VALIDATION_FAILED", "请求参数校验失败", "请检查标记字段。");
            case TOO_MANY_REQUESTS -> new ProblemDescription("RATE_LIMITED", "请求过于频繁", "请稍后重试。");
            case BAD_GATEWAY -> new ProblemDescription("BAD_GATEWAY", "上游响应无效", INTERNAL_ERROR_DETAIL);
            case SERVICE_UNAVAILABLE -> new ProblemDescription("SERVICE_UNAVAILABLE", "服务暂不可用", INTERNAL_ERROR_DETAIL);
            case GATEWAY_TIMEOUT -> new ProblemDescription("GATEWAY_TIMEOUT", "上游响应超时", INTERNAL_ERROR_DETAIL);
            default ->
                status.is5xxServerError()
                        ? new ProblemDescription("INTERNAL_ERROR", "服务器内部错误", INTERNAL_ERROR_DETAIL)
                        : new ProblemDescription("HTTP_ERROR", "请求失败", "请求无法完成。");
        };
    }
}
