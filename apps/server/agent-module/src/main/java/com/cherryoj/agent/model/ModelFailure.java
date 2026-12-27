package com.cherryoj.agent.model;

import com.cherryoj.agent.AgentException;
import com.cherryoj.error.FailureKind;

/** 模型未交付可用结果。保留可核实的用量，不携带服务商的正文或请求。 */
public final class ModelFailure extends AgentException {
    private final boolean retryable;
    private final int inputTokens;
    private final int outputTokens;

    ModelFailure(String reason, String message, boolean retryable, int inputTokens, int outputTokens) {
        super(FailureKind.UPSTREAM_FAILURE, reason, message);
        this.retryable = retryable;
        this.inputTokens = inputTokens;
        this.outputTokens = outputTokens;
    }

    public boolean retryable() {
        return retryable;
    }

    public int inputTokens() {
        return inputTokens;
    }

    public int outputTokens() {
        return outputTokens;
    }
}
