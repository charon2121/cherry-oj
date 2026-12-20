package com.cherryoj.http;

import java.net.URI;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.regex.Pattern;

/** 服务调用共享地址拼接和跟踪头校验。调用方负责授权、超时预算和响应处理。 */
public final class InternalHttpRequest {
    private static final Pattern TRACEPARENT = Pattern.compile("[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}");

    private InternalHttpRequest() {}

    public static HttpRequest.Builder builder(String base, String path, Duration timeout, String traceparent) {
        String root = base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
        var request = HttpRequest.newBuilder(URI.create(root + path)).timeout(timeout);
        if (traceparent != null && TRACEPARENT.matcher(traceparent).matches()) {
            request.header("traceparent", traceparent);
        }
        return request;
    }

    public static HttpRequest postJson(HttpRequest.Builder request, byte[] body) {
        return request.header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();
    }
}
