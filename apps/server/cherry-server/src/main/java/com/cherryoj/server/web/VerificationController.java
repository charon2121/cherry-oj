package com.cherryoj.server.web;

import com.cherryoj.contract.AuthoringLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.problem.application.VerificationService;
import com.cherryoj.problem.application.VerificationService.*;
import com.cherryoj.server.web.api.ApiSuccess;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/admin/problems/{id}/test-data/verification")
final class VerificationController {
    private final VerificationService verification;
    private final JsonObjectRequest<JsonNode> input;

    VerificationController(VerificationService verification, ObjectMapper json) {
        this.verification = verification;
        this.input = new JsonObjectRequest<>(
                json, AuthoringLimits.MAX_JOB_BYTES, "验证请求过大。", "验证请求须为 JSON 对象。", body -> body);
    }

    @GetMapping
    ApiSuccess<Overview> overview(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(verification.overview(id), requestId);
    }

    @PutMapping(value = "/programs/{kind}", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiSuccess<Program> save(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable VerificationKind kind,
            @RequestAttribute(BrowserSessions.ADMIN) String actor,
            HttpServletRequest request) {
        return ApiSuccess.of(
                verification.save(id, kind, input.read(request), actor), request.getHeader(BrowserRequests.HEADER));
    }

    @PostMapping(value = "/runs", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<ApiSuccess<Run>> start(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String actor,
            HttpServletRequest request) {
        var run = verification.start(id, input.read(request), actor);
        return ResponseEntity.accepted().body(ApiSuccess.of(run, request.getHeader(BrowserRequests.HEADER)));
    }

    @GetMapping("/runs/{runId}")
    ApiSuccess<Report> report(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String runId,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(verification.report(id, runId), requestId);
    }
}
