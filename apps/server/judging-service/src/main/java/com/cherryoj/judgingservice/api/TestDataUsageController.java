package com.cherryoj.judgingservice.api;

import com.cherryoj.judgingservice.formal.JudgeInputClient;
import jakarta.validation.constraints.Pattern;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
public class TestDataUsageController {
    private final JudgeInputClient inputs;

    public TestDataUsageController(JudgeInputClient inputs) {
        this.inputs = inputs;
    }

    @GetMapping("/internal/judging/test-data-in-use")
    ResponseEntity<JudgingDtos.TestDataUsage> testDataUsage(
            @RequestParam @Pattern(regexp = JudgingDtos.UUID_PATTERN) String problemId,
            @RequestParam @Pattern(regexp = JudgingDtos.SHA_PATTERN) String testDataDigest,
            @RequestHeader(name = "traceparent", required = false) String traceparent) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new JudgingDtos.TestDataUsage(inputs.testDataInUse(problemId, testDataDigest, traceparent)));
    }
}
