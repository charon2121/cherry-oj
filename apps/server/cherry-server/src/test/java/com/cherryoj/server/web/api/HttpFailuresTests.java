package com.cherryoj.server.web.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.error.FailureKind;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class HttpFailuresTests {
    @ParameterizedTest
    @CsvSource({
        "MALFORMED,400",
        "NOT_FOUND,404",
        "CONFLICT,409",
        "TOO_LARGE,413",
        "INVALID,422",
        "BUSY,429",
        "UPSTREAM_FAILURE,502",
        "UNAVAILABLE,503",
        "TIMEOUT,504"
    })
    void preservesStatusAtHttpBoundary(FailureKind kind, int expected) {
        assertThat(HttpFailures.status(kind).value()).isEqualTo(expected);
    }
}
