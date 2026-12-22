package com.cherryoj.gatewayservice.submission;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.gatewayservice.api.*;
import com.cherryoj.gatewayservice.auth.*;
import com.cherryoj.http.ClosedRequest;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.ServerWebInputException;
import reactor.core.publisher.Mono;

@RestController
public final class SubmissionController {
    // UUID.fromString also accepts abbreviated or unevenly padded groups.
    private static final java.util.regex.Pattern UUID_FORMAT =
            java.util.regex.Pattern.compile("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private final SubmissionGatewayAccess access;
    private final SubmissionServiceClient client;

    SubmissionController(SubmissionGatewayAccess access, SubmissionServiceClient client) {
        this.access = access;
        this.client = client;
    }

    @PostMapping("/api/submissions")
    Mono<ResponseEntity<ApiSuccess<View>>> create(
            @RequestHeader("Idempotency-Key") UUID key,
            @RequestHeader("X-Expected-User-Id") UUID expectedUserId,
            @Valid @RequestBody Create body,
            ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return access.identity(exchange, requestId, expectedUserId)
                .flatMap(identity -> client.create(identity, key, body))
                .map(result -> ResponseEntity.status(result.getStatusCode())
                        .header("Cache-Control", "no-store")
                        .location(URI.create(
                                "/api/submissions/" + result.getBody().id()))
                        .body(ApiSuccess.of(result.getBody(), requestId)));
    }

    @GetMapping("/api/submissions")
    Mono<ResponseEntity<ApiSuccess<List<View>>>> history(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestHeader("X-Expected-User-Id") String expectedUserId,
            ServerWebExchange exchange) {
        if (!UUID_FORMAT.matcher(expectedUserId).matches()) {
            return Mono.error(new ServerWebInputException("Invalid X-Expected-User-Id"));
        }
        var params = exchange.getRequest().getQueryParams();
        if (params.values().stream().anyMatch(values -> values.size() != 1 || values.getFirst() == null)) {
            return Mono.error(invalidHistoryQuery());
        }
        var query = new HistoryQuery(
                params.getFirst("problemId"),
                params.getFirst("scope"),
                params.getFirst("q"),
                params.getFirst("languageId"),
                params.getFirst("createdFrom"),
                params.getFirst("createdBefore"),
                params.getFirst("verdict"),
                page,
                size);
        String requestId = ApiRequestContext.requestId(exchange);
        return access.identity(exchange, requestId, UUID.fromString(expectedUserId))
                .flatMap(identity -> client.history(identity, query))
                .map(result -> ResponseEntity.ok()
                        .header("Cache-Control", "no-store")
                        .body(ApiSuccess.of(
                                result.items(),
                                requestId,
                                new PagePagination(
                                        result.page(), result.size(), result.totalElements(), result.totalPages()))));
    }

    @GetMapping("/api/submissions/progress")
    Mono<ResponseEntity<ApiSuccess<Progress>>> progress(
            @RequestHeader("X-Expected-User-Id") String expectedUserId, ServerWebExchange exchange) {
        if (!UUID_FORMAT.matcher(expectedUserId).matches()) {
            return Mono.error(new ServerWebInputException("Invalid X-Expected-User-Id"));
        }
        var ids = exchange.getRequest().getQueryParams().get("problemId");
        if (ids == null || ids.isEmpty() || ids.size() > 100) return Mono.error(invalidProgressQuery());
        var problems = new LinkedHashSet<UUID>();
        for (String value : ids) {
            if (value == null || !UUID_FORMAT.matcher(value).matches() || !problems.add(UUID.fromString(value))) {
                return Mono.error(invalidProgressQuery());
            }
        }
        String requestId = ApiRequestContext.requestId(exchange);
        return access.identity(exchange, requestId, UUID.fromString(expectedUserId))
                .flatMap(identity -> client.progress(identity, List.copyOf(problems)))
                .map(progress -> ResponseEntity.ok()
                        .header("Cache-Control", "no-store")
                        .body(ApiSuccess.of(progress, requestId)));
    }

    private static ApiProblemException invalidProgressQuery() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST, "INVALID_PROGRESS_QUERY", "查询条件不合法", "请提供 1 到 100 个不同的题目 ID。");
    }

    @GetMapping("/api/submissions/{id}/source")
    Mono<ResponseEntity<ApiSuccess<Source>>> source(
            @PathVariable UUID id,
            @RequestHeader("X-Expected-User-Id") UUID expectedUserId,
            ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return access.identity(exchange, requestId, expectedUserId)
                .flatMap(identity -> client.source(identity, id))
                .map(source ->
                        ResponseEntity.ok().header("Cache-Control", "no-store").body(ApiSuccess.of(source, requestId)));
    }

    @GetMapping("/api/submissions/{id}")
    Mono<ResponseEntity<ApiSuccess<View>>> get(@PathVariable UUID id, ServerWebExchange exchange) {
        return read("/api/submissions/" + id, exchange);
    }

    @GetMapping("/api/submission-requests/{key}")
    Mono<ResponseEntity<ApiSuccess<View>>> request(@PathVariable UUID key, ServerWebExchange exchange) {
        return read("/api/submission-requests/" + key, exchange);
    }

    private Mono<ResponseEntity<ApiSuccess<View>>> read(String path, ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return access.identity(exchange, requestId)
                .flatMap(identity -> client.read(identity, path))
                .map(view ->
                        ResponseEntity.ok().header("Cache-Control", "no-store").body(ApiSuccess.of(view, requestId)));
    }

    public record Progress(List<ProblemProgress> items) {}

    public record ProblemProgress(UUID problemId, String status) {}

    record HistoryQuery(
            String problemId,
            String scope,
            String q,
            String languageId,
            String createdFrom,
            String createdBefore,
            String verdict,
            int page,
            int size) {
        HistoryQuery {
            if (problemId == null
                    ? !"ALL".equals(scope)
                    : (scope != null || !UUID_FORMAT.matcher(problemId).matches())) {
                throw invalidHistoryQuery();
            }
            if (page < 1
                    || size < 1
                    || size > ExecutionLimits.MAX_HISTORY_PAGE_SIZE
                    || (q != null
                            && (q.isEmpty()
                                    || q.codePointCount(0, q.length()) > ProblemTextLimits.MAX_KEYWORD_CODE_POINTS))
                    || (languageId != null && !languageId.matches(States.LANGUAGE_ID_PATTERN))
                    || (verdict != null && !JudgeVerdict.isFormal(verdict))) {
                throw invalidHistoryQuery();
            }
            var from = time(createdFrom);
            var before = time(createdBefore);
            if (from != null && before != null && !from.isBefore(before)) throw invalidHistoryQuery();
        }

        private static Instant time(String value) {
            if (value == null) return null;
            if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,9})?Z")) {
                throw invalidHistoryQuery();
            }
            try {
                return OffsetDateTime.parse(value).toInstant();
            } catch (DateTimeParseException e) {
                throw invalidHistoryQuery();
            }
        }
    }

    private static ApiProblemException invalidHistoryQuery() {
        return new ApiProblemException(HttpStatus.BAD_REQUEST, "INVALID_HISTORY_QUERY", "查询条件不合法", "请检查提交记录查询条件。");
    }

    public record HistoryPage(List<View> items, int page, int size, long totalElements, int totalPages) {}

    public record Source(UUID submissionId, UUID problemId, String languageId, String source) {
        @Override
        public String toString() {
            return "Source[submissionId=" + submissionId + ", source=<redacted>]";
        }
    }

    public record Create(
            @NotNull UUID problemId,

            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

            @NotBlank @Size(max = ExecutionLimits.MAX_SOURCE_BYTES)
            String source)
            implements ClosedRequest {
        @Override
        public String toString() {
            return "Create[source=<redacted>]";
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record View(
            UUID id,
            UUID problemId,
            String problemTitle,
            String languageId,
            String status,
            Instant createdAt,
            String verdict,
            Long cpuNs,
            Long memoryBytes,
            Integer passedTestcaseCount,
            Integer executedTestcaseCount,
            Integer testcaseCount,
            String message,
            Instant finishedAt) {}
}
