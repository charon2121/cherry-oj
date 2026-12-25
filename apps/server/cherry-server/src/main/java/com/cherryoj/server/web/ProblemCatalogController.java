package com.cherryoj.server.web;

import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.http.api.CursorPagination;
import com.cherryoj.problemservice.api.PublicProblemDtos.*;
import com.cherryoj.problemservice.application.ProblemLanguagesService;
import com.cherryoj.problemservice.application.PublicProblemService;
import jakarta.validation.constraints.*;
import java.util.List;
import org.hibernate.validator.constraints.CodePointLength;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
final class ProblemCatalogController {
    private static final String SLUG = "^[a-z0-9]+(?:-[a-z0-9]+)*$";
    private final PublicProblemService catalog;
    private final ProblemLanguagesService languages;

    ProblemCatalogController(PublicProblemService catalog, ProblemLanguagesService languages) {
        this.catalog = catalog;
        this.languages = languages;
    }

    record Page(List<ProblemSummary> items) {}

    @GetMapping("/languages")
    ApiSuccess<LanguageDirectory> directory(@RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(catalog.languageDirectory(), requestId);
    }

    @GetMapping("/problems")
    ApiSuccess<Page> list(
            @RequestParam(required = false) @CodePointLength(min = 1, max = ProblemTextLimits.MAX_KEYWORD_CODE_POINTS)
                    String q,
            @RequestParam(required = false) States.Difficulty difficulty,
            @RequestParam(required = false) States.CodeMode codeMode,
            @RequestParam(required = false) @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String language,
            @RequestParam(defaultValue = States.Sort.DEFAULT) States.Sort sort,
            @RequestParam(required = false) @Size(min = 1, max = ProblemTextLimits.MAX_CURSOR_LENGTH) String cursor,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestParam MultiValueMap<String, String> query,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        // 必须保留每个 tag 内的逗号，并拒绝重复的精确筛选条件。
        var tags = query.get("tag");
        var ids = query.get("problemId");
        if (ids != null && (ids.size() != 1 || !ids.getFirst().matches(States.UUID_PATTERN)))
            throw BrowserErrors.malformed();
        if (tags != null
                && (tags.size() > 10
                        || tags.stream().anyMatch(v -> v.isBlank() || v.codePointCount(0, v.length()) > 32)))
            throw BrowserErrors.malformed();
        var result =
                catalog.list(query.getFirst("problemId"), q, difficulty, tags, codeMode, language, sort, cursor, size);
        return ApiSuccess.of(
                new Page(result.items()), requestId, new CursorPagination(result.nextCursor(), result.hasMore()));
    }

    @GetMapping("/problems/{slug}")
    ApiSuccess<ProblemDetail> get(
            @PathVariable @Pattern(regexp = SLUG) @Size(max = 128) String slug,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(catalog.detail(slug), requestId);
    }

    @GetMapping("/problems/{slug}/languages")
    ApiSuccess<ProblemLanguages> ready(
            @PathVariable @Pattern(regexp = SLUG) @Size(max = 128) String slug,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(languages.ready(slug, null), requestId);
    }
}
