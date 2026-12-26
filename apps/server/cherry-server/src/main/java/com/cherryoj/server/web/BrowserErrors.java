package com.cherryoj.server.web;

import com.cherryoj.account.domain.AuthenticationFailedException;
import com.cherryoj.account.domain.IdentityConflictException;
import com.cherryoj.account.domain.IdentityNotFoundException;
import com.cherryoj.account.domain.IdentityValidationException;
import com.cherryoj.account.domain.SessionInvalidException;
import com.cherryoj.agent.AgentException;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.server.web.api.FieldViolation;
import com.cherryoj.server.web.api.HttpFailures;
import com.cherryoj.server.web.api.ProblemDescription;
import com.cherryoj.submission.api.SubmissionException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import java.util.List;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;

@RestControllerAdvice
final class BrowserErrors {
    static final class Rejection extends RuntimeException {
        private final int status;
        private final String code;

        Rejection(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    static Rejection malformed() {
        return new Rejection(400, "MALFORMED_REQUEST", "请求格式无效。");
    }

    static ProblemDetail forbidden(HttpServletRequest request, boolean csrf) {
        return csrf
                ? problem(request, 403, "CSRF_REJECTED", "请求缺少有效的 CSRF token。")
                : problem(request, 403, "FORBIDDEN", "当前身份无权执行此操作。");
    }

    @ExceptionHandler(Exception.class)
    ProblemDetail error(Exception error, HttpServletRequest request) {
        return switch (error) {
            case Rejection rejected -> problem(request, rejected.status, rejected.code, rejected.getMessage());
            case AgentException rejected ->
                problem(request, HttpFailures.status(rejected.kind()).value(), rejected.code(), rejected.getMessage());
            case SubmissionException rejected ->
                problem(request, HttpFailures.status(rejected.kind()).value(), rejected.code(), rejected.getMessage());
            case JudgingApiException rejected ->
                problem(request, HttpFailures.status(rejected.kind()).value(), rejected.code(), rejected.getMessage());
            case ProblemApiException rejected -> problemFailure(request, rejected);
            case MaxUploadSizeExceededException ignored -> standard(request, HttpStatus.CONTENT_TOO_LARGE);
            case MultipartException ignored -> standard(request, HttpStatus.BAD_REQUEST);
            case SessionInvalidException ignored -> problem(request, 401, "UNAUTHENTICATED", "请先完成登录认证。");
            case AuthenticationFailedException ignored ->
                problem(request, 401, "AUTHENTICATION_FAILED", "用户名或密码错误，或账号当前不可登录。");
            case IdentityConflictException conflict -> problem(request, 409, conflict.code(), "资源当前状态不允许此操作。");
            case IdentityNotFoundException ignored -> problem(request, 404, "USER_NOT_FOUND", "请求的账号不存在。");
            case IdentityValidationException invalid -> problem(request, 422, invalid.code(), "请检查请求参数。");
            case MethodArgumentNotValidException invalid ->
                validation(
                        request,
                        invalid.getAllErrors().stream()
                                .limit(100)
                                .map(item -> FieldViolation.from(item, "$"))
                                .toList());
            case HandlerMethodValidationException invalid ->
                validation(
                        request,
                        invalid.getParameterValidationResults().stream()
                                .flatMap(result -> result.getResolvableErrors().stream()
                                        .map(item -> FieldViolation.from(
                                                item,
                                                result.getMethodParameter().getParameterName())))
                                .limit(100)
                                .toList());
            case ConstraintViolationException invalid ->
                validation(
                        request,
                        invalid.getConstraintViolations().stream()
                                .limit(100)
                                .map(FieldViolation::from)
                                .toList());
            case HttpMessageNotReadableException ignored -> standard(request, HttpStatus.BAD_REQUEST);
            case org.springframework.beans.TypeMismatchException ignored -> standard(request, HttpStatus.BAD_REQUEST);
            case ErrorResponse response -> standard(request, response.getStatusCode());
            default -> {
                LoggerFactory.getLogger(BrowserErrors.class)
                        .error(
                                "browser.request.failed requestId={} type={}",
                                request.getHeader(BrowserRequests.HEADER),
                                error.getClass().getName());
                yield error instanceof DataAccessException
                        ? problem(request, 503, "SERVICE_UNAVAILABLE", "服务暂不可用，请稍后重试。")
                        : problem(request, 500, "INTERNAL_ERROR", "服务暂时不可用，请稍后重试。");
            }
        };
    }

    private static ProblemDetail problemFailure(HttpServletRequest request, ProblemApiException error) {
        var status = HttpFailures.status(error.kind());
        if (status.is5xxServerError()) {
            return switch (error.code()) {
                case "NO_ONLINE_JUDGE_NODE", "JUDGE_NODE_UNREACHABLE", "AUTHORING_UNAVAILABLE" ->
                    problem(request, 503, error.code(), error.getMessage());
                case "PROBLEM_PACKAGE_ASSET_UNAVAILABLE", "TEST_DATA_STORAGE_UNAVAILABLE" ->
                    problem(request, 503, error.code(), "题目材料暂时无法完整读取或写入，请检查测试数据存储后重试。");
                default -> standard(request, HttpStatus.SERVICE_UNAVAILABLE);
            };
        }
        return problem(request, status.value(), error.code(), error.getMessage());
    }

    private static ProblemDetail validation(HttpServletRequest request, List<FieldViolation> violations) {
        var status = HttpStatus.UNPROCESSABLE_CONTENT;
        return ProblemDescription.describe(status).body(status, request.getHeader(BrowserRequests.HEADER), violations);
    }

    private static ProblemDetail standard(HttpServletRequest request, HttpStatusCode status) {
        return ProblemDescription.describe(status).body(status, request.getHeader(BrowserRequests.HEADER), List.of());
    }

    private static ProblemDetail problem(HttpServletRequest request, int status, String code, String detail) {
        var http = HttpStatusCode.valueOf(status);
        return new ProblemDescription(code, ProblemDescription.describe(http).title(), detail)
                .body(http, request.getHeader(BrowserRequests.HEADER), List.of());
    }
}
