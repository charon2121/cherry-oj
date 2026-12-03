package com.cherryoj.gatewayservice.problem;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferLimitException;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.http.HttpStatus;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/** 只处理有固定字节上限的编辑 JSON，保持省略、null 与空字符串的区别。 */
final class TestDataEditBody {
    private static final int MAX_BYTES = 2 << 20;

    private TestDataEditBody() {}

    static Mono<byte[]> read(Flux<DataBuffer> content) {
        return DataBufferUtils.join(content, MAX_BYTES)
                .map(buffer -> {
                    try {
                        byte[] body = new byte[buffer.readableByteCount()];
                        buffer.read(body);
                        return body;
                    } finally {
                        DataBufferUtils.release(buffer);
                    }
                })
                .filter(body -> body.length > 0)
                .switchIfEmpty(Mono.error(new ApiProblemException(
                        HttpStatus.BAD_REQUEST, "MALFORMED_REQUEST", "请求格式错误", "需要一个测试数据编辑 JSON 对象。")))
                .onErrorMap(
                        DataBufferLimitException.class,
                        error -> new ApiProblemException(
                                HttpStatus.CONTENT_TOO_LARGE, "PAYLOAD_TOO_LARGE", "请求体过大", "测试数据编辑请求不能超过 2 MiB。"));
    }
}
