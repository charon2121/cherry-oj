package com.cherryoj.gatewayservice.problem;

import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.gatewayservice.api.ApiRequestContext;
import com.cherryoj.gatewayservice.api.ApiSuccess;
import com.cherryoj.gatewayservice.api.CursorPagination;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.hibernate.validator.constraints.CodePointLength;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.ServerWebInputException;
import reactor.core.publisher.Mono;

@RestController
@RequestMapping("/api")
@Validated
public class ProblemsController {

    private final ProblemServiceClient problemService;

    ProblemsController(ProblemServiceClient problemService) {
        this.problemService = problemService;
    }

    @GetMapping("/languages")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.PublicLanguageDirectory>>> languageDirectory(
            ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return problemService
                .languageDirectory(requestId)
                .map(ProblemsController::validateDirectory)
                .onErrorMap(error -> ProblemApiErrors.map(error, true, requestId))
                .map(directory -> ResponseEntity.ok().body(ApiSuccess.of(directory, requestId)));
    }

    private static ProblemDtos.PublicLanguageDirectory validateDirectory(
            ProblemDtos.PublicLanguageDirectory directory) {
        if (directory.items() == null) throw new IllegalStateException("missing language directory items");
        String previous = "";
        for (var item : directory.items()) {
            if (item == null
                    || item.id() == null
                    || !item.id().matches(States.LANGUAGE_ID_PATTERN)
                    || item.id().compareTo(previous) <= 0
                    || item.displayName() == null
                    || item.displayName().isBlank()
                    || item.displayName().codePointCount(0, item.displayName().length()) > 64) {
                throw new IllegalStateException("invalid language directory");
            }
            previous = item.id();
        }
        return directory;
    }

    @GetMapping("/problems")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.ProblemListData>>> list(
            @RequestParam(required = false) @CodePointLength(min = 1, max = ProblemTextLimits.MAX_KEYWORD_CODE_POINTS)
                    String q,
            @RequestParam(required = false) @Pattern(regexp = States.Difficulty.PATTERN) String difficulty,
            @RequestParam(required = false) @Pattern(regexp = States.CodeMode.PATTERN) String codeMode,
            @RequestParam(required = false) @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String language,
            @RequestParam(defaultValue = States.Sort.DEFAULT) @Pattern(regexp = States.Sort.PATTERN) String sort,
            @RequestParam(required = false) @Size(min = 1, max = ProblemTextLimits.MAX_CURSOR_LENGTH) String cursor,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        var ids = exchange.getRequest().getQueryParams().get("problemId");
        // 单个 tag 也要保留内部逗号，不能使用 Spring 的逗号分隔列表转换器。
        var tag = exchange.getRequest().getQueryParams().get("tag");
        if (tag != null
                && (tag.size() > 10
                        || tag.stream()
                                .anyMatch(value -> value == null
                                        || value.isBlank()
                                        || value.codePointCount(0, value.length()) > 32))) {
            return Mono.error(new ServerWebInputException("Invalid tag"));
        }
        String problemId = ids == null ? null : ids.getFirst();
        if (ids != null
                && (ids.size() != 1
                        || problemId == null
                        || !problemId.matches("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"))) {
            return Mono.error(new ServerWebInputException("Invalid problemId"));
        }
        // Deliberately does not resolve a WebSession: public browsing must not depend on Redis/auth.
        return problemService
                .listPublic(problemId, q, difficulty, tag, codeMode, language, sort, cursor, size, requestId)
                .map(result -> validateList(result, problemId))
                .onErrorMap(error -> ProblemApiErrors.map(error, true, requestId))
                .map(result -> ResponseEntity.ok()
                        .body(ApiSuccess.of(
                                new ProblemDtos.ProblemListData(result.items()),
                                requestId,
                                new CursorPagination(result.nextCursor(), result.hasMore()))));
    }

    @GetMapping("/problems/{slug}")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.ProblemDetail>>> get(
            @PathVariable @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128) String slug,
            ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return problemService
                .getPublic(slug, requestId)
                .map(ProblemsController::validateDetail)
                .onErrorMap(error -> ProblemApiErrors.map(error, true, requestId))
                .map(detail -> ResponseEntity.ok().body(ApiSuccess.of(detail, requestId)));
    }

    private static ProblemDtos.ProblemList validateList(ProblemDtos.ProblemList result, String problemId) {
        if (result == null
                || result.items() == null
                || result.items().size() > 100
                || (problemId != null && (result.items().size() > 1 || result.hasMore()))
                || result.items().stream()
                        .anyMatch(item -> item == null
                                || item.problemId() == null
                                || (problemId != null && !problemId.equalsIgnoreCase(item.problemId()))
                                || item.slug() == null
                                || item.title() == null
                                || item.tags() == null
                                || item.allowedLanguages() == null)
                || (result.hasMore() && result.nextCursor() == null)
                || (!result.hasMore() && result.nextCursor() != null)) {
            throw new IllegalStateException("invalid public problem list contract");
        }
        return result;
    }

    @GetMapping("/problems/{slug}/languages")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.PublicProblemLanguages>>> languages(
            @PathVariable @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128) String slug,
            ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return problemService
                .readyLanguages(slug, requestId)
                .map(value -> {
                    if (value.items() == null
                            || value.items().size() > 32
                            || value.items().stream()
                                    .anyMatch(language -> language.id() == null
                                            || language.displayName() == null
                                            || language.starterCode() == null))
                        throw new IllegalStateException("invalid ready language contract");
                    return value;
                })
                .onErrorMap(error -> ProblemApiErrors.map(error, true, requestId))
                .map(value -> ResponseEntity.ok()
                        .cacheControl(org.springframework.http.CacheControl.noStore())
                        .body(ApiSuccess.of(value, requestId)));
    }

    private static ProblemDtos.ProblemDetail validateDetail(ProblemDtos.ProblemDetail detail) {
        if (detail == null
                || detail.problemId() == null
                || detail.slug() == null
                || detail.codeMode() == null
                || detail.title() == null
                || detail.difficulty() == null
                || detail.tags() == null
                || detail.statementMarkdown() == null
                || detail.inputDescriptionMarkdown() == null
                || detail.outputDescriptionMarkdown() == null
                || detail.samples() == null
                || detail.allowedLanguages() == null) {
            throw new IllegalStateException("invalid public problem detail contract");
        }
        return detail;
    }
}
