package com.cherryoj.server.web;

import com.cherryoj.contract.AuthoringLimits;
import com.cherryoj.contract.States;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.problemservice.api.JsonObjectRequest;
import com.cherryoj.problemservice.api.ProblemRequests.RowVersionRequest;
import com.cherryoj.problemservice.api.TestDataDtos.TestData;
import com.cherryoj.problemservice.application.AuthoringService;
import com.cherryoj.problemservice.application.AuthoringService.*;
import com.cherryoj.problemservice.application.PackageComparison;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import java.net.URI;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/admin/problems/{id}")
final class AuthoringController {
    private static final String JOBS = "/authoring/jobs";
    private static final String JOB = JOBS + "/{jobId}";
    private final AuthoringService jobs;
    private final JsonObjectRequest<JsonNode> input;

    AuthoringController(AuthoringService jobs, ObjectMapper json) {
        this.jobs = jobs;
        this.input = new JsonObjectRequest<>(
                json, AuthoringLimits.MAX_JOB_BYTES, "出题输入超过大小上限。", "出题请求需要一个 JSON 对象。", body -> body);
    }

    @GetMapping(JOBS)
    ApiSuccess<JobList> list(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(jobs.list(id), requestId);
    }

    @PostMapping(value = JOBS, consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<ApiSuccess<JobDetail>> create(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            HttpServletRequest request) {
        return accepted(id, jobs.create(id, input.read(request), admin), request.getHeader(BrowserRequests.HEADER));
    }

    @PostMapping(value = "/package/rebuild", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<ApiSuccess<JobDetail>> rebuild(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestHeader("Idempotency-Key") @Pattern(regexp = States.UUID_PATTERN) String key,
            @Valid @RequestBody RowVersionRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return accepted(id, jobs.rebuild(id, body.rowVersion(), key, admin), requestId);
    }

    @GetMapping(JOB)
    ApiSuccess<JobDetail> get(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String jobId,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(jobs.get(id, jobId), requestId);
    }

    @GetMapping(value = JOB + "/report", produces = "text/plain;charset=UTF-8")
    String report(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String jobId) {
        return jobs.report(id, jobId);
    }

    @PostMapping(JOB + "/retry")
    ResponseEntity<ApiSuccess<JobDetail>> retry(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String jobId,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return accepted(id, jobs.retry(id, jobId, admin), requestId);
    }

    @PostMapping(JOB + "/cancel")
    ApiSuccess<JobDetail> cancel(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String jobId,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(jobs.cancel(id, jobId, admin), requestId);
    }

    @PostMapping(value = JOB + "/apply", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiSuccess<TestData> apply(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String jobId,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            HttpServletRequest request) {
        return ApiSuccess.of(
                jobs.apply(id, jobId, input.read(request), admin), request.getHeader(BrowserRequests.HEADER));
    }

    @GetMapping(JOB + "/candidate")
    ApiSuccess<Candidate> candidate(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String jobId,
            @RequestParam String testDataDigest,
            @RequestParam(defaultValue = "1") int ordinal,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        if (!testDataDigest.matches(States.TEST_DATA_DIGEST)
                || ordinal < 1
                || ordinal > AuthoringLimits.MAX_BUILD_CASES)
            throw new BrowserErrors.Rejection(400, "INVALID_QUERY", "候选指纹或测试点序号无效。");
        return ApiSuccess.of(jobs.candidate(id, jobId, testDataDigest, ordinal), requestId);
    }

    @GetMapping(JOB + "/comparison")
    ApiSuccess<PackageComparison> comparison(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String jobId,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(jobs.comparison(id, jobId), requestId);
    }

    private static ResponseEntity<ApiSuccess<JobDetail>> accepted(String id, JobDetail result, String requestId) {
        return ResponseEntity.accepted()
                .location(URI.create(
                        "/api/admin/problems/" + id + JOBS + "/" + result.job().id()))
                .body(ApiSuccess.of(result, requestId));
    }
}
