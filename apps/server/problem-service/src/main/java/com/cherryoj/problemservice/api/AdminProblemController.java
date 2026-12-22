package com.cherryoj.problemservice.api;

import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.problemservice.api.AdminProblemDtos.CreateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.RowVersionRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.UpdateProblemRequest;
import com.cherryoj.problemservice.api.LimitRequests.CalibrateProblemRequest;
import com.cherryoj.problemservice.application.AdminProblemService;
import com.cherryoj.problemservice.application.ProblemCalibrationService;
import com.cherryoj.problemservice.application.ProblemPublicationService;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import org.hibernate.validator.constraints.CodePointLength;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/internal/admin/problems")
public class AdminProblemController {

    private static final String ID = AdminProblemDtos.UUID_PATTERN;

    private final AdminProblemService problems;
    private final ProblemPublicationService publication;

    private final ProblemCalibrationService calibration;

    public AdminProblemController(
            AdminProblemService problems,
            ProblemPublicationService publication,
            ProblemCalibrationService calibration) {
        this.problems = problems;
        this.publication = publication;
        this.calibration = calibration;
    }

    @GetMapping
    AdminProblemDtos.ProblemPage list(
            @RequestParam(required = false) @CodePointLength(min = 1, max = ProblemTextLimits.MAX_KEYWORD_CODE_POINTS)
                    String q,
            @RequestParam(required = false) ProblemStatus status,
            @RequestParam(required = false) Visibility visibility,
            @RequestParam(defaultValue = "1") @Min(1) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return problems.list(q, status, visibility, page, size);
    }

    @PostMapping
    @org.springframework.web.bind.annotation.ResponseStatus(HttpStatus.CREATED)
    AdminProblemDtos.Problem create(@Valid @RequestBody CreateProblemRequest request) {
        return problems.create(request, actor());
    }

    @GetMapping("/{problemId}")
    ResponseEntity<AdminProblemDtos.Problem> get(@PathVariable @Pattern(regexp = ID) String problemId) {
        return noStore(problems.getProblem(problemId));
    }

    @PatchMapping("/{problemId}")
    AdminProblemDtos.Problem update(
            @PathVariable @Pattern(regexp = ID) String problemId, @Valid @RequestBody UpdateProblemRequest request) {
        return problems.update(problemId, request, actor());
    }

    @DeleteMapping("/{problemId}")
    ResponseEntity<Void> delete(
            @PathVariable @Pattern(regexp = ID) String problemId, @RequestParam @Min(0) long rowVersion) {
        problems.delete(problemId, rowVersion);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{problemId}/archive")
    AdminProblemDtos.Problem archive(
            @PathVariable @Pattern(regexp = ID) String problemId, @Valid @RequestBody RowVersionRequest request) {
        return problems.archive(problemId, request.rowVersion(), actor());
    }

    @GetMapping("/{problemId}/preview")
    ResponseEntity<PublicProblemDtos.ProblemDetail> preview(@PathVariable @Pattern(regexp = ID) String problemId) {
        return noStore(problems.preview(problemId));
    }

    @PostMapping("/{problemId}/calibration")
    ResponseEntity<AdminProblemDtos.LanguageCalibration> calibrate(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @Valid @RequestBody CalibrateProblemRequest request,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        return noStore(calibration.calibrate(problemId, request, CurrentCall.requireUser(), traceparent, actor()));
    }

    @DeleteMapping("/{problemId}/calibration/overrides/{languageId}")
    ResponseEntity<Void> revokeOverride(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @PathVariable @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String languageId,
            @RequestParam @Pattern(regexp = ID) String calibrationId,
            @RequestParam @Pattern(regexp = AdminProblemDtos.SHA_PATTERN) String testDataDigest,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        calibration.revokeOverride(
                new JudgingDtos.OverrideRemoval(problemId, languageId, calibrationId, testDataDigest),
                CurrentCall.requireUser(),
                traceparent);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PutMapping("/{problemId}/languages")
    ResponseEntity<AdminProblemDtos.Problem> languages(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @Valid @RequestBody AdminProblemDtos.ReplaceProblemLanguagesRequest request) {
        return noStore(problems.replaceLanguages(problemId, request, actor()));
    }

    @PutMapping("/{problemId}/limits")
    ResponseEntity<Void> setLimits(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @Valid @RequestBody LimitRequests.SetProblemLimitsRequest request,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        calibration.setLimits(problemId, request, CurrentCall.requireUser(), traceparent);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @GetMapping("/{problemId}/limits")
    ResponseEntity<JudgingDtos.LanguageLimitsList> limits(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        return noStore(calibration.limits(problemId, CurrentCall.requireUser(), traceparent));
    }

    @GetMapping("/{problemId}/publish-check")
    ResponseEntity<AdminProblemDtos.PublishCheck> publishCheck(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        return noStore(publication.publishCheck(problemId, CurrentCall.requireUser(), traceparent));
    }

    @PostMapping("/{problemId}/publish")
    ResponseEntity<AdminProblemDtos.Problem> publish(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @Valid @RequestBody RowVersionRequest request,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        return noStore(
                publication.publish(problemId, request.rowVersion(), CurrentCall.requireUser(), traceparent, actor()));
    }

    @PostMapping("/{problemId}/unpublish")
    ResponseEntity<AdminProblemDtos.Problem> unpublish(
            @PathVariable @Pattern(regexp = ID) String problemId, @Valid @RequestBody RowVersionRequest request) {
        return noStore(publication.unpublish(problemId, request.rowVersion(), actor()));
    }

    private static <T> ResponseEntity<T> noStore(T value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
    }

    private static String actor() {
        return CurrentCall.requireUser().id();
    }
}
