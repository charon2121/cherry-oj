package com.cherryoj.judging.formal;

final class FormalFailure extends RuntimeException {
    FormalFailure(String code) {
        super(code);
    }
}
