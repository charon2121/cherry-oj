package com.cherryoj.server.web;

import com.cherryoj.http.LoginClientIp;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import java.util.Locale;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

@Component
final class LoginThrottle {
    private static final DefaultRedisScript<Long> LIMIT = new DefaultRedisScript<>("""
        local n = redis.call('INCR', KEYS[1])
        if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end
        if n > tonumber(ARGV[1]) then return math.max(1,redis.call('TTL', KEYS[1])) end
        return 0
        """, Long.class);

    private final StringRedisTemplate redis;
    private final LoginClientIp addresses;
    private final int accountLimit;
    private final int ipLimit;

    LoginThrottle(
            StringRedisTemplate redis,
            @Value("${cherry.browser.trusted-proxies}") List<String> proxies,
            @Value("${cherry.browser.login-rate-limit-per-minute}") int accountLimit,
            @Value("${cherry.browser.login-ip-rate-limit-per-minute}") int ipLimit) {
        if (accountLimit < 1 || accountLimit > 1000 || ipLimit < 1)
            throw new IllegalArgumentException("Invalid login rate limits");
        this.redis = redis;
        addresses = new LoginClientIp(proxies);
        this.accountLimit = accountLimit;
        this.ipLimit = Math.max(accountLimit, ipLimit);
    }

    void check(HttpServletRequest request, HttpServletResponse response, String username) {
        var ip = addresses.resolve(request.getRemoteAddr(), request.getHeader("X-Forwarded-For"));
        enforce("account:" + ip + ":" + username.toLowerCase(Locale.ROOT), accountLimit, response);
        enforce("ip:" + ip, ipLimit, response);
    }

    private void enforce(String key, int limit, HttpServletResponse response) {
        Long retryAfter = redis.execute(LIMIT, List.of("cherry:server:login:" + key), Integer.toString(limit));
        if (retryAfter == null) throw new BrowserErrors.Rejection(503, "SERVICE_UNAVAILABLE", "暂时无法登录，请稍后重试。");
        if (retryAfter > 0) {
            response.setHeader("Retry-After", retryAfter.toString());
            throw new BrowserErrors.Rejection(429, "RATE_LIMITED", "请求过于频繁，请稍后重试。");
        }
    }
}
