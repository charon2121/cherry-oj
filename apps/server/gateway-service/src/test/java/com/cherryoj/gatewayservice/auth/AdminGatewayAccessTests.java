package com.cherryoj.gatewayservice.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import com.cherryoj.identity.token.CallUser;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.web.server.ServerWebInputException;
import reactor.core.publisher.Mono;

class AdminGatewayAccessTests {
    private static final String USER_ID = "019c8e42-7f70-7000-8000-000000000001";
    private static final String REQUEST_ID = "req_0123456789abcdef0123456789abcdef";

    @Test
    void writesRequireASingleFullUuidMatchingTheFreshAdminSession() {
        var authentication = mock(GatewayAuthenticationService.class);
        when(authentication.currentFresh(any(), any())).thenReturn(Mono.just(state("ADMIN", false)));
        var access = new AdminGatewayAccess(authentication);
        assertThat(write(access, USER_ID).user().id()).isEqualTo(USER_ID);
        assertThatThrownBy(() -> write(access)).isInstanceOf(ServerWebInputException.class);
        assertThatThrownBy(() -> write(access, "1-1-1-1-1")).isInstanceOf(ServerWebInputException.class);
        assertThatThrownBy(() -> write(access, USER_ID, USER_ID)).isInstanceOf(ServerWebInputException.class);
        assertThatThrownBy(() -> write(access, "019c8e42-7f70-7000-8000-000000000002"))
                .isInstanceOfSatisfying(ApiProblemException.class, error -> {
                    assertThat(error.status().value()).isEqualTo(409);
                    assertThat(error.code()).isEqualTo("SESSION_CHANGED");
                });
    }

    private static ActingUser write(AdminGatewayAccess access, String... ids) {
        var request = MockServerHttpRequest.patch("/api/admin/problems/1");
        if (ids.length > 0) request.header("X-Expected-User-Id", ids);
        return access.actingUser(MockServerWebExchange.from(request.build()), REQUEST_ID)
                .block();
    }

    @Test
    void rejectsPasswordChangeRequiredBeforeRoleAuthorization() {
        assertThatThrownBy(() -> AdminGatewayAccess.requireAdmin(state("ADMIN", true), REQUEST_ID))
                .isInstanceOfSatisfying(
                        ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("PASSWORD_CHANGE_REQUIRED"));
    }

    @Test
    void rejectsUserAndActsOnlyForAnAdmin() {
        assertThatThrownBy(() -> AdminGatewayAccess.requireAdmin(state("USER", false), REQUEST_ID))
                .isInstanceOfSatisfying(
                        ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("FORBIDDEN"));

        ActingUser identity = AdminGatewayAccess.requireAdmin(state("ADMIN", false), REQUEST_ID);
        assertThat(identity.user()).isEqualTo(new CallUser(USER_ID, "ADMIN"));
        assertThat(identity.requestId()).isEqualTo(REQUEST_ID);
    }

    private static AuthSessionState state(String role, boolean passwordChangeRequired) {
        Instant now = Instant.parse("2026-08-30T00:00:00Z");
        return new AuthSessionState(
                new UserAccountData(USER_ID, "admin", role, "ACTIVE", passwordChangeRequired, now, now, 1),
                "s".repeat(43),
                now.plus(Duration.ofDays(30)),
                now);
    }
}
