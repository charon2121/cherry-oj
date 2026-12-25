package com.cherryoj.judging.trial;

import com.cherryoj.error.FailureKind;
import com.cherryoj.judging.api.JudgingApiException;

final class CustomRunErrors {
    private CustomRunErrors() {}

    static JudgingApiException error(FailureKind kind, String code, String detail) {
        return new JudgingApiException(kind, code, detail);
    }

    static JudgingApiException unavailable() {
        return error(FailureKind.UNAVAILABLE, "CUSTOM_RUN_UNAVAILABLE", "运行服务暂不可用。");
    }

    static JudgingApiException timeout() {
        return error(FailureKind.TIMEOUT, "CUSTOM_RUN_TIMEOUT", "本次运行结果未能确认，请稍后重试。");
    }
}
