package com.cherryoj.judging.api;

import com.cherryoj.error.FailureKind;
import com.cherryoj.error.OperationFailure;
import com.cherryoj.judging.application.ExecutionProfileService;
import java.util.HashSet;
import java.util.List;

public final class JudgingApiException extends OperationFailure {
    public JudgingApiException(FailureKind kind, String code, String message) {
        super(kind, code, message);
    }

    public static JudgingApiException from(ExecutionProfileService.Rejected rejected) {
        return switch (rejected.reason()) {
            case NOT_READY -> new JudgingApiException(FailureKind.UNAVAILABLE, "JUDGING_NOT_READY", "当前题目暂时无法判题。");
            case TRIAL_BUDGET_EXCEEDED ->
                new JudgingApiException(FailureKind.INVALID, "RUN_LIMIT_UNSUPPORTED", "此题目的执行预算超过自测期限。");
        };
    }

    static void requireDistinctLanguages(List<String> languageIds) {
        if (new HashSet<>(languageIds).size() != languageIds.size())
            throw new JudgingApiException(FailureKind.MALFORMED, "DUPLICATE_LANGUAGE", "语言列表里有重复项。");
    }
}
