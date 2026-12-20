package com.cherryoj.gatewayservice.problem;

import com.cherryoj.gatewayservice.api.ApiRequestContext;
import com.cherryoj.gatewayservice.api.ApiSuccess;
import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.gatewayservice.auth.AdminGatewayAccess;
import java.util.function.Function;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/** 管理端题目请求先核验会话和角色，再调用下游。 */
record AdminProblemCalls(AdminGatewayAccess access) {
    <T> Mono<T> call(ServerWebExchange exchange, Function<ActingUser, Mono<T>> action) {
        String requestId = ApiRequestContext.requestId(exchange);
        return access.actingUser(exchange, requestId)
                .flatMap(action)
                .onErrorMap(error -> ProblemApiErrors.map(error, false, requestId));
    }

    <T> Mono<ResponseEntity<ApiSuccess<T>>> ok(ServerWebExchange exchange, Function<ActingUser, Mono<T>> action) {
        return call(exchange, action)
                .map(value -> ResponseEntity.ok()
                        .cacheControl(CacheControl.noStore())
                        .body(ApiSuccess.of(value, ApiRequestContext.requestId(exchange))));
    }

    Mono<ResponseEntity<Void>> noContent(ServerWebExchange exchange, Function<ActingUser, Mono<Void>> action) {
        return call(exchange, action)
                .thenReturn(ResponseEntity.noContent()
                        .cacheControl(CacheControl.noStore())
                        .build());
    }
}
