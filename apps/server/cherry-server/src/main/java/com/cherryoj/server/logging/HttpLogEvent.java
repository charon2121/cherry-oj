package com.cherryoj.server.logging;

import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.spi.LoggingEventBuilder;

final class HttpLogEvent {

    private static final Logger log = LoggerFactory.getLogger(HttpLogEvent.class);

    private HttpLogEvent() {}

    static void completed(String method, String route, int status, long startedNs, String requestId) {
        long durationMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedNs);
        LoggingEventBuilder event = log.atInfo()
                .addKeyValue("event", "http.server.completed")
                .addKeyValue("http_method", method)
                .addKeyValue("http_route", route == null || route.isBlank() ? "unmatched" : route)
                .addKeyValue("http_status", status)
                .addKeyValue("duration_ms", durationMs);
        if (validRequestId(requestId)) {
            event.addKeyValue("request_id", requestId);
        }
        event.log("http.server.completed");
    }

    private static boolean validRequestId(String requestId) {
        if (requestId == null || requestId.length() > 128 || requestId.isBlank()) {
            return false;
        }
        for (int i = 0; i < requestId.length(); i++) {
            char ch = requestId.charAt(i);
            boolean asciiLetter = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
            boolean digit = ch >= '0' && ch <= '9';
            if (!asciiLetter && !digit && ch != '_' && ch != '-') {
                return false;
            }
        }
        return true;
    }
}
