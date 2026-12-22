package com.cherryoj.gatewayservice.api;

import com.cherryoj.contract.States;
import org.springframework.web.reactive.function.client.ClientResponse;
import reactor.core.publisher.Mono;

/** 网关只采纳合法稳定码。各下游的 HTTP 状态映射和可公开的说明由各客户端决定。 */
public record UpstreamError(String code, String detail) {
    public static final UpstreamError EMPTY = new UpstreamError(null, null);

    public static Mono<UpstreamError> read(ClientResponse response) {
        return response.bodyToMono(UpstreamError.class).defaultIfEmpty(EMPTY);
    }

    public String codeOr(String fallback) {
        return code != null && code.matches(States.ERROR_CODE_PATTERN) ? code : fallback;
    }
}
