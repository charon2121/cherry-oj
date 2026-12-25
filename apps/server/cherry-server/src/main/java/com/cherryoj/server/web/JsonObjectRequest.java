package com.cherryoj.server.web;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.function.Function;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 按实际读取的字节数限制大小，拒绝重复字段、尾随内容和非对象请求体。 */
record JsonObjectRequest<T>(
        ObjectMapper json, LimitedRequestBody limit, String malformed, Function<JsonNode, T> decode) {
    JsonObjectRequest(
            ObjectMapper json, int maxBytes, String tooLarge, String malformed, Function<JsonNode, T> decode) {
        this(json, new LimitedRequestBody(maxBytes, "PAYLOAD_TOO_LARGE", tooLarge), malformed, decode);
    }

    T read(HttpServletRequest request) {
        try {
            byte[] bytes = limit.read(request.getInputStream());
            JsonNode body = json.reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .readTree(bytes);
            if (body == null || !body.isObject()) throw invalidBody();
            return decode.apply(body);
        } catch (IOException | JacksonException error) {
            throw invalidBody();
        }
    }

    private BrowserErrors.Rejection invalidBody() {
        return new BrowserErrors.Rejection(400, "VALIDATION_FAILED", malformed);
    }
}
