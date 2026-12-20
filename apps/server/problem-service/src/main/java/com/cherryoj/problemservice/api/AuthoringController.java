package com.cherryoj.problemservice.api;

import static com.cherryoj.contract.AuthoringLimits.*;

import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.problemservice.application.AuthoringService;
import com.cherryoj.problemservice.application.PackageComparison;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@Validated
@RequestMapping("/internal/admin/problems/{problemId}")
public class AuthoringController {
    private static final String ID = AdminProblemDtos.UUID_PATTERN;

    private final AuthoringService jobs;
    private final JsonObjectRequest<JsonNode> input;

    AuthoringController(AuthoringService jobs, ObjectMapper json) {
        this.jobs = jobs;
        this.input = new JsonObjectRequest<>(json, MAX_JOB_BYTES, "出题输入超过大小上限。", "出题请求需要一个 JSON 对象。", body -> body);
    }

    @GetMapping("/authoring/jobs")
    ResponseEntity<AuthoringService.JobList> list(@PathVariable @Pattern(regexp = ID) String problemId) {
        return reply(HttpStatus.OK, jobs.list(problemId));
    }

    @PostMapping(value = "/authoring/jobs", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<AuthoringService.JobDetail> create(
            @PathVariable @Pattern(regexp = ID) String problemId, HttpServletRequest request) {
        return reply(HttpStatus.ACCEPTED, jobs.create(problemId, input.read(request), actor()));
    }

    @GetMapping("/authoring/jobs/{jobId}")
    ResponseEntity<AuthoringService.JobDetail> get(
            @PathVariable @Pattern(regexp = ID) String problemId, @PathVariable @Pattern(regexp = ID) String jobId) {
        return reply(HttpStatus.OK, jobs.get(problemId, jobId));
    }

    @GetMapping(value = "/authoring/jobs/{jobId}/report", produces = "text/plain;charset=UTF-8")
    ResponseEntity<String> report(
            @PathVariable @Pattern(regexp = ID) String problemId, @PathVariable @Pattern(regexp = ID) String jobId) {
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "plain", java.nio.charset.StandardCharsets.UTF_8))
                .cacheControl(CacheControl.noStore())
                .body(jobs.report(problemId, jobId));
    }

    @PostMapping("/authoring/jobs/{jobId}/retry")
    ResponseEntity<AuthoringService.JobDetail> retry(
            @PathVariable @Pattern(regexp = ID) String problemId, @PathVariable @Pattern(regexp = ID) String jobId) {
        return reply(HttpStatus.ACCEPTED, jobs.retry(problemId, jobId, actor()));
    }

    @PostMapping("/authoring/jobs/{jobId}/cancel")
    ResponseEntity<AuthoringService.JobDetail> cancel(
            @PathVariable @Pattern(regexp = ID) String problemId, @PathVariable @Pattern(regexp = ID) String jobId) {
        return reply(HttpStatus.OK, jobs.cancel(problemId, jobId, actor()));
    }

    @PostMapping(value = "/authoring/jobs/{jobId}/apply", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<TestDataDtos.TestData> apply(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @PathVariable @Pattern(regexp = ID) String jobId,
            HttpServletRequest request) {
        return reply(HttpStatus.OK, jobs.apply(problemId, jobId, input.read(request), actor()));
    }

    @PostMapping(value = "/package/rebuild", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<AuthoringService.JobDetail> rebuild(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @RequestHeader("Idempotency-Key") @Pattern(regexp = ID) String key,
            HttpServletRequest request) {
        var body = input.read(request);
        var version = body.path("rowVersion");
        if (body.size() != 1 || !version.isIntegralNumber() || !version.canConvertToLong() || version.asLong() < 0) {
            throw new ProblemApiException(
                    HttpStatus.UNPROCESSABLE_CONTENT, "VALIDATION_FAILED", "请提供当前题目的 rowVersion。");
        }
        var result = jobs.rebuild(problemId, version.asLong(), key, actor());
        return ResponseEntity.accepted()
                .location(java.net.URI.create("/internal/admin/problems/" + problemId + "/authoring/jobs/"
                        + result.job().id()))
                .cacheControl(CacheControl.noStore())
                .body(result);
    }

    @GetMapping("/authoring/jobs/{jobId}/candidate")
    ResponseEntity<AuthoringService.Candidate> candidate(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @PathVariable @Pattern(regexp = ID) String jobId,
            @RequestParam String testDataDigest,
            @RequestParam(defaultValue = "1") int ordinal) {
        return reply(HttpStatus.OK, jobs.candidate(problemId, jobId, testDataDigest, ordinal));
    }

    @GetMapping("/authoring/jobs/{jobId}/comparison")
    ResponseEntity<PackageComparison> comparison(
            @PathVariable @Pattern(regexp = ID) String problemId, @PathVariable @Pattern(regexp = ID) String jobId) {
        return reply(HttpStatus.OK, jobs.comparison(problemId, jobId));
    }

    private static String actor() {
        return CurrentCall.requireUser().id();
    }

    private static <T> ResponseEntity<T> reply(HttpStatus code, T response) {
        return ResponseEntity.status(code).cacheControl(CacheControl.noStore()).body(response);
    }
}
