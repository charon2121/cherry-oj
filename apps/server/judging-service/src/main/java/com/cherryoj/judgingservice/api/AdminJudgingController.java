package com.cherryoj.judgingservice.api;

import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.judgingservice.application.CalibrationService;
import com.cherryoj.judgingservice.application.JudgeNodeRegistry;
import com.cherryoj.judgingservice.application.JudgingReadinessService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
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
@RequestMapping("/internal/admin")
public class AdminJudgingController {
    private final CalibrationService calibrations;
    private final JudgingReadinessService readiness;
    private final JudgeNodeRegistry nodes;

    public AdminJudgingController(
            CalibrationService calibrations, JudgingReadinessService readiness, JudgeNodeRegistry nodes) {
        this.calibrations = calibrations;
        this.readiness = readiness;
        this.nodes = nodes;
    }

    /** 管理端总览用：已登记判题节点与是否在线。路径在 /internal/admin/** 下，要求 ADMIN 委托身份。 */
    @GetMapping("/judge-nodes")
    ResponseEntity<JudgeNodeDtos.NodeStatusList> judgeNodes() {
        return noStore(nodes.status());
    }

    @PostMapping("/calibrations")
    ResponseEntity<JudgingDtos.Calibration> calibrate(
            @Valid @RequestBody JudgingDtos.CalibrationRequest request,
            @RequestParam(required = false) @Pattern(regexp = JudgingDtos.UUID_PATTERN) String limitSetId,
            @RequestHeader(name = "traceparent", required = false) String traceId) {
        return noStore(calibrations.calibrate(request, CurrentCall.requireUser().id(), traceId, limitSetId));
    }

    @DeleteMapping("/calibrations/overrides/{languageId}")
    ResponseEntity<Void> revokeOverride(
            @PathVariable @Pattern(regexp = JudgingDtos.LANGUAGE_PATTERN) String languageId,
            @RequestParam @Pattern(regexp = JudgingDtos.UUID_PATTERN) String problemId,
            @RequestParam @Pattern(regexp = JudgingDtos.UUID_PATTERN) String calibrationId,
            @RequestParam @Pattern(regexp = JudgingDtos.SHA_PATTERN) String testDataDigest,
            @RequestParam(required = false) @Pattern(regexp = JudgingDtos.UUID_PATTERN) String limitSetId,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        calibrations.revokeOverride(
                new JudgingDtos.OverrideRemoval(problemId, languageId, calibrationId, testDataDigest),
                CurrentCall.requireUser().id(),
                traceparent,
                limitSetId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @GetMapping("/readiness")
    ResponseEntity<JudgingDtos.Readiness> readiness(
            @RequestParam @NotBlank @Pattern(regexp = JudgingDtos.UUID_PATTERN) String problemId,
            @RequestParam @NotBlank @Pattern(regexp = JudgingDtos.LANGUAGE_PATTERN) String languageId,
            @RequestParam @NotBlank @Pattern(regexp = JudgingDtos.SHA_PATTERN) String testDataDigest,
            @RequestParam @Pattern(regexp = "[0-9]+") @Min(1) @Max(1000) String testcaseCount,
            @RequestParam(required = false) @Pattern(regexp = JudgingDtos.UUID_PATTERN) String limitSetId,
            @RequestParam @Min(0) long maxTestcaseIoBytes) {
        return noStore(readiness.readiness(
                problemId,
                languageId,
                testDataDigest,
                Integer.parseInt(testcaseCount),
                maxTestcaseIoBytes,
                limitSetId));
    }

    @PostMapping("/readiness/batch")
    ResponseEntity<JudgingDtos.AdminReadinessBatch> readinessBatch(
            @Valid @RequestBody JudgingDtos.ProblemReadinessRequest request,
            @RequestParam(required = false) @Pattern(regexp = JudgingDtos.UUID_PATTERN) String limitSetId) {
        JudgingApiException.requireDistinctLanguages(request.languageIds());
        return noStore(readiness.readinessBatch(request, limitSetId));
    }

    @PostMapping("/limits/prepare")
    ResponseEntity<Void> prepareLimits(
            @Valid @RequestBody JudgingDtos.PrepareLimitsRequest request,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        calibrations.prepareLimits(request, CurrentCall.requireUser().id(), traceparent);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PutMapping("/limits")
    ResponseEntity<Void> setLimits(
            @Valid @RequestBody JudgingDtos.SetProblemLimitsRequest request,
            @RequestParam(required = false) @Pattern(regexp = JudgingDtos.UUID_PATTERN) String limitSetId,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        calibrations.setLimits(request, CurrentCall.requireUser().id(), traceparent, limitSetId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    /** languageIds 是 problem-service 给出的题目开放语言：judging-service 不知道题目开放了哪些语言。 */
    @GetMapping("/limits")
    ResponseEntity<JudgingDtos.LanguageLimitsList> limits(
            @RequestParam @NotBlank @Pattern(regexp = JudgingDtos.UUID_PATTERN) String problemId,
            @RequestParam @NotBlank @Pattern(regexp = JudgingDtos.SHA_PATTERN) String testDataDigest,
            @RequestParam(required = false) @Pattern(regexp = JudgingDtos.UUID_PATTERN) String limitSetId,
            @RequestParam @Min(0) long maxTestcaseIoBytes,
            @RequestParam @Size(min = 1, max = 32)
                    List<@NotBlank @Pattern(regexp = JudgingDtos.LANGUAGE_PATTERN) String> languageIds) {
        JudgingApiException.requireDistinctLanguages(languageIds);
        return noStore(readiness.limits(problemId, languageIds, testDataDigest, maxTestcaseIoBytes, limitSetId));
    }

    private static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
