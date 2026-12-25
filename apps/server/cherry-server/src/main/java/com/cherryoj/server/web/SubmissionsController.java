package com.cherryoj.server.web;

import com.cherryoj.contract.States;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.http.api.PagePagination;
import com.cherryoj.judgingservice.api.JudgeNodeDtos.NodeStatusList;
import com.cherryoj.judgingservice.application.JudgeNodeRegistry;
import com.cherryoj.submissionservice.api.SubmissionDtos.*;
import com.cherryoj.submissionservice.application.SubmissionService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
final class SubmissionsController {
    private final SubmissionService submissions;
    private final BrowserSessions sessions;
    private final ObjectProvider<JudgeNodeRegistry> nodes;

    SubmissionsController(
            SubmissionService submissions, BrowserSessions sessions, ObjectProvider<JudgeNodeRegistry> nodes) {
        this.submissions = submissions;
        this.sessions = sessions;
        this.nodes = nodes;
    }

    @GetMapping("/admin/judging/judge-nodes")
    ApiSuccess<NodeStatusList> nodes(@RequestHeader(BrowserRequests.HEADER) String requestId) {
        var registry = nodes.getIfAvailable();
        return ApiSuccess.of(registry == null ? new NodeStatusList(List.of()) : registry.status(), requestId);
    }

    @PostMapping("/submissions")
    ResponseEntity<ApiSuccess<View>> submit(
            @Valid @RequestBody Create body,
            @RequestHeader("Idempotency-Key") @Pattern(regexp = States.UUID_PATTERN) String key,
            HttpServletRequest request) {
        var result = submissions.create(
                sessions.participant(request, true), UUID.fromString(key).toString(), body);
        return ResponseEntity.status(result.fresh() ? 201 : 200)
                .location(URI.create("/api/submissions/" + result.view().id()))
                .body(ApiSuccess.of(result.view(), request.getHeader(BrowserRequests.HEADER)));
    }

    @GetMapping("/submissions")
    ApiSuccess<List<View>> history(
            HttpServletRequest request,
            @RequestParam MultiValueMap<String, String> params,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size) {
        String user = sessions.participant(request, true);
        if (params.values().stream().anyMatch(values -> values.size() != 1))
            throw new BrowserErrors.Rejection(400, "INVALID_HISTORY_QUERY", "提交记录查询条件不合法。");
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
        var result = submissions.history(user, query);
        return ApiSuccess.of(
                result.items(),
                request.getHeader(BrowserRequests.HEADER),
                new PagePagination(result.page(), result.size(), result.totalElements(), result.totalPages()));
    }

    @GetMapping("/submissions/progress")
    ApiSuccess<Progress> progress(HttpServletRequest request, @RequestParam MultiValueMap<String, String> params) {
        return ApiSuccess.of(
                submissions.progress(sessions.participant(request, true), params.get("problemId")),
                request.getHeader(BrowserRequests.HEADER));
    }

    @GetMapping("/submissions/{id}/source")
    ApiSuccess<SubmissionSource> source(
            HttpServletRequest request, @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id) {
        return ApiSuccess.of(
                submissions.source(
                        sessions.participant(request, true), UUID.fromString(id).toString()),
                request.getHeader(BrowserRequests.HEADER));
    }

    @GetMapping("/submissions/{id}")
    ApiSuccess<View> get(HttpServletRequest request, @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id) {
        return ApiSuccess.of(
                submissions.get(
                        sessions.participant(request, false),
                        UUID.fromString(id).toString()),
                request.getHeader(BrowserRequests.HEADER));
    }

    @GetMapping("/submission-requests/{key}")
    ApiSuccess<View> byKey(
            HttpServletRequest request, @PathVariable @Pattern(regexp = States.UUID_PATTERN) String key) {
        return ApiSuccess.of(
                submissions.request(
                        sessions.participant(request, false),
                        UUID.fromString(key).toString()),
                request.getHeader(BrowserRequests.HEADER));
    }
}
