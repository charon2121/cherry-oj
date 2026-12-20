package com.cherryoj.judgingservice.api;

import com.cherryoj.judgingservice.application.ExecutionProfileService;
import java.util.HashSet;
import java.util.List;
import org.springframework.http.HttpStatus;

public final class JudgingApiException extends RuntimeException {
    private final HttpStatus status;
    private final String code;

    public JudgingApiException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public static JudgingApiException from(ExecutionProfileService.Rejected rejected) {
        return switch (rejected.reason()) {
            case NOT_READY ->
                new JudgingApiException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_NOT_READY", "当前题目暂时无法判题。");
            case TRIAL_BUDGET_EXCEEDED ->
                new JudgingApiException(HttpStatus.UNPROCESSABLE_CONTENT, "RUN_LIMIT_UNSUPPORTED", "此题目的执行预算超过自测期限。");
        };
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    static void requireDistinctLanguages(List<String> languageIds) {
        if (new HashSet<>(languageIds).size() != languageIds.size())
            throw new JudgingApiException(HttpStatus.BAD_REQUEST, "DUPLICATE_LANGUAGE", "语言列表里有重复项。");
    }
}
