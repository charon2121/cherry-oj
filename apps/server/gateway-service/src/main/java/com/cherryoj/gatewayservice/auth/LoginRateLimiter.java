package com.cherryoj.gatewayservice.auth;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.UnknownHostException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

@Component
final class LoginRateLimiter {
    private static final Logger log = LoggerFactory.getLogger(LoginRateLimiter.class);
    private static final int MAX_KEYS = 10_000;
    private static final long WINDOW_SECONDS = 60L;
    private static final Duration REDIS_TIMEOUT = Duration.ofMillis(500);
    private static final String REDIS_KEY_PREFIX = "cherry:ratelimit:login:";
    private static final DefaultRedisScript<List> INCREMENT_SCRIPT = incrementScript();

    private final ConcurrentHashMap<String, Window> windows = new ConcurrentHashMap<>();
    private final AtomicLong calls = new AtomicLong();
    private final int accountLimit;
    private final int ipLimit;
    private final List<CidrRule> trustedProxies;
    private final ReactiveStringRedisTemplate redis;
    private final Clock clock;

    @Autowired
    LoginRateLimiter(
            GatewayAuthProperties properties,
            @Value("${cherry.gateway.login-ip-rate-limit-per-minute:120}") int ipLimit,
            @Value("${cherry.gateway.trusted-proxies:}") List<String> trustedProxies,
            ObjectProvider<ReactiveStringRedisTemplate> redisProvider) {
        this(
                properties.loginRateLimitPerMinute(),
                ipLimit,
                trustedProxies,
                redisProvider.getIfAvailable(),
                Clock.systemUTC());
    }

    LoginRateLimiter(int limit, Clock clock) {
        this(limit, limit, List.of(), null, clock);
    }

    LoginRateLimiter(
            int accountLimit,
            int ipLimit,
            List<String> trustedProxies,
            ReactiveStringRedisTemplate redis,
            Clock clock) {
        this.accountLimit = accountLimit;
        this.ipLimit = Math.max(accountLimit, ipLimit);
        this.trustedProxies = parseTrustedProxies(trustedProxies);
        this.redis = redis;
        this.clock = clock;
    }

    void check(ServerWebExchange exchange) {
        check(exchange, null).block();
    }

    /**
     * 双维度登录限流：
     * 1) (clientIp + username) 使用较严阈值，防止针对单账号撞库且不误伤机房/校园网 NAT 同出口的其他学生；
     * 2) clientIp 使用较宽兜底阈值，防止单出口分布式扫号。
     * 多副本部署下优先使用 Redis 原子计数，Redis 异常时自动降级到本地内存窗口。
     */
    Mono<Void> check(ServerWebExchange exchange, String username) {
        String clientIp = resolveClientIp(exchange);
        Mono<Void> checkIp = enforceLimit(exchange, "ip:" + clientIp, ipLimit);
        if (username == null || username.isBlank()) {
            return checkIp;
        }
        String normalizedUser = username.trim().toLowerCase(Locale.ROOT);
        return enforceLimit(exchange, "acct:" + clientIp + ":" + normalizedUser, accountLimit)
                .then(checkIp);
    }

    private Mono<Void> enforceLimit(ServerWebExchange exchange, String key, int limit) {
        if (redis == null) {
            return Mono.fromRunnable(() -> checkLocal(exchange, key, limit));
        }
        return redis.execute(INCREMENT_SCRIPT, List.of(REDIS_KEY_PREFIX + key), Long.toString(WINDOW_SECONDS))
                .next()
                .timeout(REDIS_TIMEOUT)
                .flatMap(result -> {
                    long count = ((Number) result.get(0)).longValue();
                    long ttlSeconds = Math.max(1L, ((Number) result.get(1)).longValue());
                    if (count > limit) {
                        return Mono.<Void>error(rateLimited(exchange, ttlSeconds));
                    }
                    return Mono.<Void>empty();
                })
                .onErrorResume(error -> !(error instanceof ApiProblemException), error -> {
                    log.warn("gateway.login.ratelimit.redis_fallback error={}", error.getMessage());
                    return Mono.fromRunnable(() -> checkLocal(exchange, key, limit));
                });
    }

    private void checkLocal(ServerWebExchange exchange, String key, int limit) {
        Instant now = clock.instant();
        Window window = windows.compute(key, (ignored, current) -> {
            if (current == null || !now.isBefore(current.startedAt().plus(1, ChronoUnit.MINUTES))) {
                return new Window(now, 1);
            }
            return new Window(current.startedAt(), current.count() + 1);
        });

        if ((calls.incrementAndGet() & 255) == 0 || windows.size() > MAX_KEYS) {
            windows.entrySet()
                    .removeIf(
                            entry -> !now.isBefore(entry.getValue().startedAt().plus(2, ChronoUnit.MINUTES)));
        }
        if (window.count() > limit) {
            long remainingMillis = Duration.between(now, window.startedAt().plus(1, ChronoUnit.MINUTES))
                    .toMillis();
            long retryAfterSeconds = Math.max(1, (remainingMillis + 999) / 1_000);
            throw rateLimited(exchange, retryAfterSeconds);
        }
    }

    private static ApiProblemException rateLimited(ServerWebExchange exchange, long retryAfterSeconds) {
        exchange.getResponse().getHeaders().set(HttpHeaders.RETRY_AFTER, Long.toString(retryAfterSeconds));
        return new ApiProblemException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", "请求过于频繁", "请稍后重试。");
    }

    String resolveClientIp(ServerWebExchange exchange) {
        InetSocketAddress remote = exchange.getRequest().getRemoteAddress();
        if (remote == null || remote.getAddress() == null) {
            return "unknown";
        }
        InetAddress directAddress = remote.getAddress();
        String directIp = directAddress.getHostAddress();
        if (trustedProxies.isEmpty() || !isTrustedProxy(directAddress)) {
            return directIp;
        }
        String forwardedFor = exchange.getRequest().getHeaders().getFirst("X-Forwarded-For");
        if (forwardedFor == null || forwardedFor.isBlank()) {
            return directIp;
        }
        // 从右向左跳过可信代理链，取最右侧首个不可信 IP，防止客户端伪造左侧 X-Forwarded-For 绕过限流。
        String[] parts = forwardedFor.split(",");
        for (int i = parts.length - 1; i >= 0; i--) {
            String candidate = parts[i].trim();
            if (candidate.isEmpty()) continue;
            InetAddress parsed = parseLiteralIp(candidate);
            if (parsed == null) continue;
            if (!isTrustedProxy(parsed)) {
                return parsed.getHostAddress();
            }
        }
        return directIp;
    }

    private boolean isTrustedProxy(InetAddress address) {
        for (CidrRule rule : trustedProxies) {
            if (rule.matches(address)) {
                return true;
            }
        }
        return false;
    }

    private static List<CidrRule> parseTrustedProxies(List<String> rawEntries) {
        if (rawEntries == null || rawEntries.isEmpty()) {
            return List.of();
        }
        var rules = new ArrayList<CidrRule>();
        for (String entry : rawEntries) {
            if (entry == null || entry.isBlank()) continue;
            for (String token : entry.split(",")) {
                String trimmed = token.trim();
                if (!trimmed.isEmpty()) {
                    rules.add(CidrRule.parse(trimmed));
                }
            }
        }
        return List.copyOf(rules);
    }

    private static InetAddress parseLiteralIp(String literal) {
        // 仅接受纯 IP 字面量，绝不做 DNS 解析。
        if (!literal.matches("[0-9a-fA-F:.]+")) {
            return null;
        }
        try {
            return InetAddress.getByName(literal);
        } catch (UnknownHostException error) {
            return null;
        }
    }

    private static DefaultRedisScript<List> incrementScript() {
        var script = new DefaultRedisScript<List>();
        script.setResultType(List.class);
        script.setScriptText("""
                local current = redis.call('INCR', KEYS[1])
                if current == 1 then
                    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
                end
                local ttl = redis.call('TTL', KEYS[1])
                if ttl < 1 then
                    ttl = tonumber(ARGV[1])
                end
                return {current, ttl}
                """);
        return script;
    }

    private record Window(Instant startedAt, int count) {}

    private record CidrRule(byte[] network, int prefixBits) {
        static CidrRule parse(String spec) {
            String[] parts = spec.split("/", 2);
            InetAddress address = parseLiteralIp(parts[0].trim());
            if (address == null) {
                throw new IllegalArgumentException("Invalid trusted proxy IP/CIDR: " + spec);
            }
            byte[] bytes = address.getAddress();
            int maxBits = bytes.length * 8;
            int prefix = parts.length == 2 ? Integer.parseInt(parts[1].trim()) : maxBits;
            if (prefix < 0 || prefix > maxBits) {
                throw new IllegalArgumentException("Invalid trusted proxy CIDR prefix: " + spec);
            }
            return new CidrRule(bytes, prefix);
        }

        boolean matches(InetAddress candidate) {
            byte[] other = candidate.getAddress();
            if (other.length != network.length) {
                return false;
            }
            int fullBytes = prefixBits / 8;
            for (int i = 0; i < fullBytes; i++) {
                if (network[i] != other[i]) return false;
            }
            int remainingBits = prefixBits % 8;
            if (remainingBits == 0) return true;
            int mask = 0xFF << (8 - remainingBits);
            return (network[fullBytes] & mask) == (other[fullBytes] & mask);
        }
    }
}
