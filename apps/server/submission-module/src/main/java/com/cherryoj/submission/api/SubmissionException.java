package com.cherryoj.submission.api;

import com.cherryoj.error.FailureKind;
import com.cherryoj.error.OperationFailure;

public final class SubmissionException extends OperationFailure {
    public SubmissionException(FailureKind kind, String code, String message) {
        super(kind, code, message);
    }
}
