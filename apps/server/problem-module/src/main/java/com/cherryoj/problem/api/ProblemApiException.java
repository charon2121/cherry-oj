package com.cherryoj.problem.api;

import com.cherryoj.error.FailureKind;
import com.cherryoj.error.OperationFailure;

public final class ProblemApiException extends OperationFailure {

    public ProblemApiException(FailureKind kind, String code, String message) {
        super(kind, code, message);
    }
}
