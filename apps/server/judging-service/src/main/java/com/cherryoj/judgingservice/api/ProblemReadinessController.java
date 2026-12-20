package com.cherryoj.judgingservice.api;

import com.cherryoj.judgingservice.application.JudgingReadinessService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
public class ProblemReadinessController {
    private final JudgingReadinessService service;

    public ProblemReadinessController(JudgingReadinessService service) {
        this.service = service;
    }

    @PostMapping("/internal/problems/readiness")
    ResponseEntity<JudgingDtos.ProblemReadiness> readiness(
            @Valid @RequestBody JudgingDtos.ProblemReadinessRequest request,
            @RequestParam(required = false) @Pattern(regexp = JudgingDtos.UUID_PATTERN) String limitSetId) {
        JudgingApiException.requireDistinctLanguages(request.languageIds());
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.readinessBatch(request, limitSetId).publicView());
    }
}
