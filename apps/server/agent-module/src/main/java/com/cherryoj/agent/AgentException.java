package com.cherryoj.agent;

import com.cherryoj.error.FailureKind;

public final class AgentException extends RuntimeException {
    private final FailureKind kind;
    private final String code;

    public AgentException(FailureKind kind, String code, String detail) {
        super(detail);
        this.kind = kind;
        this.code = code;
    }

    public FailureKind kind() {
        return kind;
    }

    public String code() {
        return code;
    }

    public static AgentException invalid(String reason) {
        return new AgentException(FailureKind.INVALID, "AGENT_INVALID", reason);
    }

    public static AgentException conflict(String reason) {
        return new AgentException(FailureKind.CONFLICT, "AGENT_CHANGED", reason);
    }

    public static AgentException missing() {
        return new AgentException(FailureKind.NOT_FOUND, "AGENT_NOT_FOUND", "找不到该项目或已无权访问。");
    }

    public static AgentException unavailable() {
        return new AgentException(FailureKind.UNAVAILABLE, "AGENT_UNAVAILABLE", "未启用模型或任务服务。");
    }

    public static <T> T require(T value) {
        if (value == null) throw missing();
        return value;
    }
}
