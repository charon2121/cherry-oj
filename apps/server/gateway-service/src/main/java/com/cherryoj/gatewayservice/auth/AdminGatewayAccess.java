package com.cherryoj.gatewayservice.auth;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import java.util.UUID;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.ServerWebInputException;
import reactor.core.publisher.Mono;

/** 浏览器会话 → 代表管理员调用下游的 ActingUser；改密码前与非管理员在 gateway 就拒绝。 */
@Component
public final class AdminGatewayAccess {

    private final GatewayAuthenticationService authentication;

    AdminGatewayAccess(GatewayAuthenticationService authentication) {
        this.authentication = authentication;
    }

    public Mono<ActingUser> actingUser(ServerWebExchange exchange, String requestId) {
        return exchange.getSession()
                .flatMap(session -> authentication.currentFresh(session, requestId))
                .map(state -> {
                    var actor = requireAdmin(state, requestId);
                    var request = exchange.getRequest();
                    if (!HttpMethod.GET.equals(request.getMethod()) && !HttpMethod.HEAD.equals(request.getMethod())) {
                        var headers = request.getHeaders().getOrEmpty("X-Expected-User-Id");
                        String expected = headers.size() == 1 ? headers.getFirst() : "";
                        if (!isUuid(expected)) throw new ServerWebInputException("Invalid X-Expected-User-Id");
                        if (!actor.user().id().equalsIgnoreCase(expected)) {
                            throw new ApiProblemException(
                                    HttpStatus.CONFLICT,
                                    "SESSION_CHANGED",
                                    "登录账号已切换",
                                    "当前账号与管理页面所属账号不同，操作未执行。请刷新页面后继续。");
                        }
                    }
                    return actor;
                });
    }

    private static boolean isUuid(String value) {
        try {
            return UUID.fromString(value).toString().equalsIgnoreCase(value);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    static ActingUser requireAdmin(AuthSessionState state, String requestId) {
        if (state.user().passwordChangeRequired()) {
            throw new ApiProblemException(
                    HttpStatus.FORBIDDEN, "PASSWORD_CHANGE_REQUIRED", "需要修改密码", "完成首次密码修改后才能访问管理功能。");
        }
        if (!"ADMIN".equals(state.user().role())) {
            throw new ApiProblemException(HttpStatus.FORBIDDEN, "FORBIDDEN", "无权访问", "当前身份无权执行此操作。");
        }
        return ActingUser.of(state, requestId);
    }
}
