package com.cherryoj.http;

import com.fasterxml.jackson.annotation.JsonAnySetter;

/** 仅限契约声明 additionalProperties: false 的请求，其他入口保留各自的扩展规则。 */
public interface ClosedRequest {
    @JsonAnySetter
    default void rejectUnknownProperty(String name, Object value) {
        throw new IllegalArgumentException("Unknown request field: " + name);
    }
}
