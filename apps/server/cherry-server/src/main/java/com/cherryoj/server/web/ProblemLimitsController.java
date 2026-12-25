package com.cherryoj.server.web;

import com.cherryoj.contract.States;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.problemservice.api.AdminProblemDtos.LanguageCalibration;
import com.cherryoj.problemservice.api.LanguageSettingDtos.*;
import com.cherryoj.problemservice.api.LimitRequests.*;
import com.cherryoj.problemservice.application.LanguageSettingService;
import com.cherryoj.problemservice.application.ProblemCalibrationService;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.LanguageLimitsList;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.OverrideRemoval;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin")
final class ProblemLimitsController {
    private final ProblemCalibrationService calibration;
    private final LanguageSettingService settings;

    ProblemLimitsController(ProblemCalibrationService calibration, LanguageSettingService settings) {
        this.calibration = calibration;
        this.settings = settings;
    }

    @GetMapping("/languages")
    ApiSuccess<LanguageSettingList> languages(@RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(settings.list(), requestId);
    }

    @PutMapping("/languages/{languageId}")
    ApiSuccess<LanguageSetting> update(
            @PathVariable @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String languageId,
            @Valid @RequestBody UpdateLanguageSettingRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(settings.update(languageId, body, admin), requestId);
    }

    @GetMapping("/problems/{id}/limits")
    ApiSuccess<LanguageLimitsList> limits(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(calibration.limits(id, admin, null), requestId);
    }

    @PutMapping("/problems/{id}/limits")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void set(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @Valid @RequestBody SetProblemLimitsRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin) {
        calibration.setLimits(id, body, admin, null);
    }

    @PostMapping("/problems/{id}/calibration")
    ApiSuccess<LanguageCalibration> calibrate(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @Valid @RequestBody CalibrateProblemRequest body,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(calibration.calibrate(id, body, admin, null), requestId);
    }

    @DeleteMapping("/problems/{id}/calibration/overrides/{languageId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void revoke(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String languageId,
            @RequestParam @Pattern(regexp = States.UUID_PATTERN) String calibrationId,
            @RequestParam @Pattern(regexp = States.TEST_DATA_DIGEST) String testDataDigest,
            @RequestAttribute(BrowserSessions.ADMIN) String admin) {
        calibration.revokeOverride(new OverrideRemoval(id, languageId, calibrationId, testDataDigest), admin, null);
    }
}
