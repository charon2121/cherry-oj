package com.cherryoj.gatewayservice.trial;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.RunStatus;
import com.cherryoj.gatewayservice.api.*;
import com.cherryoj.gatewayservice.auth.*;
import com.cherryoj.http.ClosedRequest;
import com.cherryoj.http.Utf8;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.ServiceNames;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

@RestController
public class CustomRunController {
    private static final Duration DEADLINE = Duration.ofSeconds(195);
    private static final Duration RESPONSE_TIMEOUT = Duration.ofSeconds(200);
    private static final Duration LEASE_DURATION = Duration.ofSeconds(215);

    private final SubmissionGatewayAccess access;

    private final InternalRequests requests;

    private final WebClient client;

    private final ReactiveStringRedisTemplate redis;

    private final boolean enabled;

    // 只保护实际在途请求；TTL 是进程崩溃兜底，不是两次运行之间的冷却。
    private static final RedisScript<Long> ACQUIRE = RedisScript.of("""
			if redis.call('SET',KEYS[1],ARGV[1],'NX','PX',ARGV[2]) then return 0 end
			return 1
			""", Long.class);

    private static final RedisScript<Long> RELEASE = RedisScript.of(
            "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", Long.class);

    public CustomRunController(
            SubmissionGatewayAccess access,
            CallTokenSigner calls,
            WebClient.Builder builder,
            ReactiveStringRedisTemplate redis,
            @Value("${cherry.gateway.submission-service-url:http://127.0.0.1:8083}") String url,
            @Value("${cherry.custom-run.enabled:false}") boolean enabled) {
        this.access = access;
        this.requests = new InternalRequests(calls, ServiceNames.SUBMISSION);
        this.redis = redis;
        this.enabled = enabled;
        client = builder.clone()
                .baseUrl(url)
                .codecs(c -> c.defaultCodecs().maxInMemorySize(1024 * 1024))
                .build();
    }

    public record Request(
            @NotNull UUID problemId,

            @NotNull @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

            @NotBlank @Size(max = ExecutionLimits.MAX_SOURCE_BYTES)
            String source,

            @NotNull @Size(max = ExecutionLimits.MAX_INPUT_BYTES)
            String inputText)
            implements ClosedRequest {
        @Override
        public String toString() {
            return "CustomRunRequest[private]";
        }
    }

    public record Output(
            String text,
            @JsonProperty(required = true) long capturedBytes,
            @JsonProperty(required = true) boolean truncated) {
        @Override
        public String toString() {
            return "RunOutput[private]";
        }
    }

    public record Limits(
            @JsonProperty(required = true) long cpuNs,
            @JsonProperty(required = true) long memoryBytes,
            @JsonProperty(required = true) long clockNs) {}

    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record Result(
            UUID problemId,
            String languageId,
            String status,
            Long cpuNs,
            Long memoryBytes,
            Output stdout,
            Output stderr,
            String compileDiagnostic,
            Limits effectiveLimits) {
        @Override
        public String toString() {
            return "CustomRunResult[status=" + status + "]";
        }
    }

    @PostMapping("/api/custom-runs")
    public Mono<ResponseEntity<ApiSuccess<Result>>> run(
            @Valid @RequestBody Request body,
            @RequestHeader("X-Expected-User-Id") UUID expected,
            ServerWebExchange exchange) {
        if (!enabled) return Mono.error(error(HttpStatus.SERVICE_UNAVAILABLE, "CUSTOM_RUN_DISABLED", "自定义运行暂未开放。"));
        if (!Utf8.fits(body.source(), ExecutionLimits.MAX_SOURCE_BYTES)
                || !Utf8.fits(body.inputText(), ExecutionLimits.MAX_INPUT_BYTES))
            return Mono.error(error(HttpStatus.CONTENT_TOO_LARGE, "RUN_INPUT_TOO_LARGE", "源码或输入超过大小限制。"));
        String id = ApiRequestContext.requestId(exchange),
                owner = UUID.randomUUID().toString();
        List<String> keys = List.of("cherry:custom-run:{" + expected + "}:active");
        return access.identity(exchange, id, expected)
                .flatMap(identity -> withLease(keys, owner, () -> {
                    return requests.authenticated(
                                    client.post()
                                            .uri("/api/custom-runs")
                                            .header(
                                                    "X-Custom-Run-Deadline",
                                                    Long.toString(System.currentTimeMillis() + DEADLINE.toMillis())),
                                    identity)
                            .bodyValue(body)
                            .exchangeToMono(response -> {
                                if (response.statusCode().value() == 200)
                                    return response.bodyToMono(Result.class)
                                            .map(value -> validate(value, body))
                                            .map(value -> ResponseEntity.ok()
                                                    .header("Cache-Control", "no-store")
                                                    .body(ApiSuccess.of(value, id)));
                                int status = response.statusCode().value();
                                return response.releaseBody().then(Mono.defer(() -> {
                                    ApiProblemException failure = switch (status) {
                                        case 404 -> error(HttpStatus.NOT_FOUND, "PROBLEM_NOT_AVAILABLE", "题目不存在或不再公开。");
                                        case 413 ->
                                            error(HttpStatus.CONTENT_TOO_LARGE, "RUN_INPUT_TOO_LARGE", "源码或输入过大。");
                                        case 422 ->
                                            error(
                                                    HttpStatus.UNPROCESSABLE_CONTENT,
                                                    "RUN_LIMIT_UNSUPPORTED",
                                                    "此题目的执行配置暂不支持自测。");
                                        case 429 -> error(HttpStatus.TOO_MANY_REQUESTS, "RUN_BUSY", "运行服务繁忙，请稍后重试。");
                                        case 504 -> timeout();
                                        default -> unavailable();
                                    };
                                    if (status == 429)
                                        exchange.getResponse().getHeaders().set("Retry-After", "2");
                                    org.slf4j.LoggerFactory.getLogger(getClass())
                                            .warn(
                                                    "custom.run.failed stage=submission httpStatus={} code={}",
                                                    status,
                                                    failure.code());
                                    return Mono.error(failure);
                                }));
                            })
                            .switchIfEmpty(Mono.error(unavailable()))
                            .timeout(RESPONSE_TIMEOUT)
                            .onErrorMap(e -> e instanceof ApiProblemException
                                    ? e
                                    : e instanceof java.util.concurrent.TimeoutException ? timeout() : unavailable());
                }));
    }

    // cache 保证取消不打断 Redis 准入结果；清理等待准入结束，再按 owner 删除。
    // usingWhen 在响应交付前完成清理，也覆盖异常和断连；繁忙请求不能释放别人的租约。
    <T> Mono<T> withLease(List<String> keys, String owner, java.util.function.Supplier<Mono<T>> action) {
        return Mono.defer(() -> {
            Mono<Long> acquired = redis.execute(ACQUIRE, keys, List.of(owner, Long.toString(LEASE_DURATION.toMillis())))
                    .single()
                    .cache();
            java.util.function.Function<String, Mono<Void>> cleanup =
                    ignored -> acquired.flatMap(result -> result == 0 ? release(keys, owner) : Mono.<Void>empty())
                            .then()
                            .timeout(Duration.ofSeconds(2))
                            .onErrorResume(error -> Mono.empty());
            return Mono.usingWhen(
                    Mono.just(owner),
                    ignored -> acquired.timeout(Duration.ofSeconds(2))
                            .onErrorMap(error -> unavailable())
                            .flatMap(result -> result == 0
                                    ? Mono.defer(action)
                                    : Mono.error(
                                            error(HttpStatus.TOO_MANY_REQUESTS, "RUN_BUSY", "已有运行正在进行，请等待本次运行结束。"))),
                    cleanup,
                    (ignored, error) -> cleanup.apply(ignored),
                    cleanup);
        });
    }

    // Redis 故障时保留 TTL 兜底，不掩盖原始运行结果。
    private Mono<Void> release(List<String> keys, String owner) {
        return redis.execute(RELEASE, List.of(keys.get(0)), List.of(owner))
                .then()
                .timeout(Duration.ofSeconds(2))
                .onErrorResume(e -> Mono.empty());
    }

    static Result validate(Result v, Request r) {
        if (v == null
                || !r.problemId().equals(v.problemId())
                || !r.languageId().equals(v.languageId())
                || !RunStatus.accepts(v.status())
                || v.effectiveLimits() == null) throw unavailable();
        var l = v.effectiveLimits();
        if (l.cpuNs() < 0 || l.memoryBytes() < 0 || l.clockNs() < 0) throw unavailable();
        if (RunStatus.COMPILE_ERROR.name().equals(v.status())) {
            if (v.stdout() != null
                    || v.stderr() != null
                    || v.cpuNs() != null
                    || v.memoryBytes() != null
                    || v.compileDiagnostic() == null
                    || !Utf8.fits(v.compileDiagnostic(), ExecutionLimits.MAX_DIAGNOSTIC_BYTES)) throw unavailable();
        } else {
            // stdout 是原文，stderr 的 CORE 位置换算可能使展示文本长于实际捕获的字节数。
            if (displayBytes(v.stdout()) > v.stdout().capturedBytes()) throw unavailable();
            displayBytes(v.stderr());
            if (v.cpuNs() == null
                    || v.cpuNs() < 0
                    || v.memoryBytes() == null
                    || v.memoryBytes() < 0
                    || v.compileDiagnostic() != null) throw unavailable();
        }
        return v;
    }

    private static long displayBytes(Output output) {
        if (output == null || output.text() == null || output.capturedBytes() < 0) throw unavailable();
        long bytes = Utf8.length(output.text());
        if (bytes < 0 || bytes > ExecutionLimits.MAX_OUTPUT_BYTES) throw unavailable();
        return bytes;
    }

    static ApiProblemException error(HttpStatus status, String code, String detail) {
        return new ApiProblemException(status, code, "自定义运行未完成", detail);
    }

    static ApiProblemException unavailable() {
        return error(HttpStatus.SERVICE_UNAVAILABLE, "CUSTOM_RUN_UNAVAILABLE", "运行服务暂不可用，请稍后重试。");
    }

    static ApiProblemException timeout() {
        return error(HttpStatus.GATEWAY_TIMEOUT, "CUSTOM_RUN_TIMEOUT", "本次运行结果未能确认，请稍后重试。");
    }
}
