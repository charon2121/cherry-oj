package com.cherryoj.error;

public abstract class OperationFailure extends RuntimeException {
    private final FailureKind kind;
    private final String code;

    protected OperationFailure(FailureKind kind, String code, String message) {
        super(message);
        this.kind = kind;
        this.code = code;
    }

    public final FailureKind kind() {
        return kind;
    }

    public final String code() {
        return code;
    }
}
