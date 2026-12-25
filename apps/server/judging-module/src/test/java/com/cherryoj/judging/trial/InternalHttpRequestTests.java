package com.cherryoj.judging.trial;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class InternalHttpRequestTests {
    private static final String TRACE = "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01";
    private static final Duration TIMEOUT = Duration.ofSeconds(3);

    @Test
    void postPreservesBasePathTimeoutCallerHeadersAndValidTrace() {
        var builder = InternalHttpRequest.builder("http://localhost/root/", "/judge?q=a%20b", TIMEOUT, TRACE)
                .header("Authorization", "Bearer test");
        var request = InternalHttpRequest.postJson(builder, new byte[] {'{', '}'});
        assertThat(request.uri().toString()).isEqualTo("http://localhost/root/judge?q=a%20b");
        assertThat(request.timeout()).contains(TIMEOUT);
        assertThat(request.method()).isEqualTo("POST");
        assertThat(request.headers().firstValue("Content-Type")).contains("application/json");
        assertThat(request.headers().firstValue("Authorization")).contains("Bearer test");
        assertThat(request.headers().firstValue("traceparent")).contains(TRACE);
    }

    @Test
    void dropsMissingMalformedAndInjectedTraceHeaders() {
        for (String trace : new String[] {null, "", "bad", TRACE + "\n", TRACE + "\r\nX-Header: injected"}) {
            var request = InternalHttpRequest.builder("http://localhost", "/data", TIMEOUT, trace)
                    .GET()
                    .build();
            assertThat(request.uri().toString()).isEqualTo("http://localhost/data");
            assertThat(request.headers().firstValue("traceparent")).isEmpty();
        }
    }
}
