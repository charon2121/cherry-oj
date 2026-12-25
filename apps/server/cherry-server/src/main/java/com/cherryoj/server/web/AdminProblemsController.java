package com.cherryoj.server.web;

import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.http.api.PagePagination;
import com.cherryoj.problemservice.api.AdminProblemDtos.*;
import com.cherryoj.problemservice.api.ProblemRequests.*;
import com.cherryoj.problemservice.api.PublicProblemDtos.ProblemDetail;
import com.cherryoj.problemservice.application.AdminProblemService;
import com.cherryoj.problemservice.application.ProblemPublicationService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.util.List;
import org.hibernate.validator.constraints.CodePointLength;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/problems")
final class AdminProblemsController {
    private final AdminProblemService problems;
    private final ProblemPublicationService publication;

    AdminProblemsController(AdminProblemService problems, ProblemPublicationService publication) {
        this.problems = problems;
        this.publication = publication;
    }

    record Page(List<ProblemSummary> items) {}

    @GetMapping
    ApiSuccess<Page> list(
            @RequestParam(required = false) @CodePointLength(min = 1, max = ProblemTextLimits.MAX_KEYWORD_CODE_POINTS)
                    String q,
            @RequestParam(required = false) States.ProblemStatus status,
            @RequestParam(required = false) States.Visibility visibility,
            @RequestParam(defaultValue = "1") @Min(1) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        var r = problems.list(q, status, visibility, page, size);
        return ApiSuccess.of(
                new Page(r.items()),
                requestId,
                new PagePagination(r.page(), r.size(), r.totalElements(), r.totalPages()));
    }

    @PostMapping
    ResponseEntity<ApiSuccess<Problem>> create(
            @Valid @RequestBody CreateProblemRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        var result = problems.create(body, admin);
        return ResponseEntity.created(URI.create("/api/admin/problems/" + result.id()))
                .body(ApiSuccess.of(result, requestId));
    }

    @GetMapping("/{id}")
    ApiSuccess<Problem> get(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(problems.getProblem(id), requestId);
    }

    @PatchMapping("/{id}")
    ApiSuccess<Problem> update(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @Valid @RequestBody UpdateProblemRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(problems.update(id, body, admin), requestId);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable @Pattern(regexp = States.UUID_PATTERN) String id, @RequestParam @Min(0) long rowVersion) {
        problems.delete(id, rowVersion);
    }

    @PostMapping("/{id}/archive")
    ApiSuccess<Problem> archive(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @Valid @RequestBody RowVersionRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(problems.archive(id, body.rowVersion(), admin), requestId);
    }

    @GetMapping("/{id}/preview")
    ApiSuccess<ProblemDetail> preview(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(problems.preview(id), requestId);
    }

    @PutMapping("/{id}/languages")
    ApiSuccess<Problem> languages(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @Valid @RequestBody ReplaceProblemLanguagesRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(problems.replaceLanguages(id, body, admin), requestId);
    }

    @GetMapping("/{id}/publish-check")
    ApiSuccess<PublishCheck> check(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(publication.publishCheck(id, admin, null), requestId);
    }

    @PostMapping("/{id}/publish")
    ApiSuccess<Problem> publish(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @Valid @RequestBody RowVersionRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(publication.publish(id, body.rowVersion(), admin, null), requestId);
    }

    @PostMapping("/{id}/unpublish")
    ApiSuccess<Problem> unpublish(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @Valid @RequestBody RowVersionRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(publication.unpublish(id, body.rowVersion(), admin), requestId);
    }
}
