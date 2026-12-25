package com.cherryoj.problemservice.api;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.function.Function;
import org.springframework.http.HttpStatus;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 按实际读取的字节数限制大小，拒绝重复字段、尾随内容和非对象请求体。 */
public record JsonObjectRequest<T>(
        ObjectMapper json, int maxBytes, String tooLarge, String malformed, Function<JsonNode, T> decode) {
    public T read(HttpServletRequest request) {
        try {
            byte[] bytes = request.getInputStream().readNBytes(maxBytes + 1);
            if (bytes.length > maxBytes) {
                throw new ProblemApiException(HttpStatus.CONTENT_TOO_LARGE, "PAYLOAD_TOO_LARGE", tooLarge);
            }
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

    private ProblemApiException invalidBody() {
        return new ProblemApiException(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", malformed);
    }
}
