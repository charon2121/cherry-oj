package com.cherryoj.gatewayservice.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import java.net.InetSocketAddress;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;

class LoginRateLimiterTests {

    @Test
    void rateLimitedResponseTellsTheBrowserWhenRetryIsAllowed() {
        LoginRateLimiter limiter =
                new LoginRateLimiter(1, Clock.fixed(Instant.parse("2026-08-26T12:00:00Z"), ZoneOffset.UTC));
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/login")
                .remoteAddress(new InetSocketAddress("192.0.2.10", 12345))
                .build());

        limiter.check(exchange);

        assertThatThrownBy(() -> limiter.check(exchange))
                .isInstanceOfSatisfying(
                        ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("RATE_LIMITED"));
        assertThat(exchange.getResponse().getHeaders().getFirst(HttpHeaders.RETRY_AFTER))
                .isEqualTo("60");
    }

    @Test
    void dualLimitProtectsCampusNatUsersWhileBlockingCredentialStuffing() {
        Clock clock = Clock.fixed(Instant.parse("2026-08-26T12:00:00Z"), ZoneOffset.UTC);
        LoginRateLimiter limiter = new LoginRateLimiter(2, 5, java.util.List.of(), null, clock);
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/login")
                .remoteAddress(new InetSocketAddress("198.51.100.20", 12345))
                .build());

        limiter.check(exchange, "alice").block();
        limiter.check(exchange, "Alice").block();
        // 同一 NAT 出口下 alice 触发单账号上限，但不应误杀同一机房的 bob。
        assertThatThrownBy(() -> limiter.check(exchange, "alice").block())
                .isInstanceOfSatisfying(
                        ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("RATE_LIMITED"));

        limiter.check(exchange, "bob").block();
        limiter.check(exchange, "carol").block();
        limiter.check(exchange, "dave").block();
        // 达到整 IP 兜底上限 5 后拦截扫号。
        assertThatThrownBy(() -> limiter.check(exchange, "erin").block())
                .isInstanceOfSatisfying(
                        ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("RATE_LIMITED"));
    }

    @Test
    void trustedProxyResolvesRightmostUntrustedForwardedIpAndIgnoresSpoofing() {
        Clock clock = Clock.fixed(Instant.parse("2026-08-26T12:00:00Z"), ZoneOffset.UTC);
        LoginRateLimiter withoutProxy = new LoginRateLimiter(10, 120, java.util.List.of(), null, clock);
        MockServerWebExchange spoofed = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/login")
                .remoteAddress(new InetSocketAddress("203.0.113.5", 12345))
                .header("X-Forwarded-For", "198.51.100.99")
                .build());
        assertThat(withoutProxy.resolveClientIp(spoofed)).isEqualTo("203.0.113.5");

        LoginRateLimiter withProxy = new LoginRateLimiter(10, 120, java.util.List.of("10.0.0.0/8"), null, clock);
        MockServerWebExchange proxied = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/login")
                .remoteAddress(new InetSocketAddress("10.0.1.2", 12345))
                .header("X-Forwarded-For", "203.0.113.1, 198.51.100.7, 10.0.2.3")
                .build());
        assertThat(withProxy.resolveClientIp(proxied)).isEqualTo("198.51.100.7");
    }

    @Test
    @SuppressWarnings("unchecked")
    void redisFailureFallsBackToLocalWindow() {
        Clock clock = Clock.fixed(Instant.parse("2026-08-26T12:00:00Z"), ZoneOffset.UTC);
        var redis = org.mockito.Mockito.mock(org.springframework.data.redis.core.ReactiveStringRedisTemplate.class);
        org.mockito.Mockito.when(redis.execute(
                        org.mockito.ArgumentMatchers.any(org.springframework.data.redis.core.script.RedisScript.class),
                        org.mockito.ArgumentMatchers.anyList(),
                        org.mockito.ArgumentMatchers.anyList()))
                .thenReturn(reactor.core.publisher.Flux.error(new RuntimeException("redis unavailable")));
        org.mockito.Mockito.when(redis.execute(
                        org.mockito.ArgumentMatchers.any(org.springframework.data.redis.core.script.RedisScript.class),
                        org.mockito.ArgumentMatchers.anyList(),
                        org.mockito.ArgumentMatchers.<String>any()))
                .thenReturn(reactor.core.publisher.Flux.error(new RuntimeException("redis unavailable")));

        LoginRateLimiter limiter = new LoginRateLimiter(1, 10, java.util.List.of(), redis, clock);
        MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.post("/api/auth/login")
                .remoteAddress(new InetSocketAddress("192.0.2.50", 12345))
                .build());

        limiter.check(exchange, "student1").block();
        assertThatThrownBy(() -> limiter.check(exchange, "student1").block())
                .isInstanceOfSatisfying(
                        ApiProblemException.class,
                        error -> assertThat(error.code()).isEqualTo("RATE_LIMITED"));
    }
}
