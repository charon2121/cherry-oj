package com.cherryoj.submissionservice.api;

import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.submissionservice.application.SubmissionService;
import com.cherryoj.submissionservice.judging.JudgeInput;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
public class SubmissionController {
    private final SubmissionService service;

    public SubmissionController(SubmissionService service) {
        this.service = service;
    }

    @PostMapping("/api/submissions")
    public ResponseEntity<SubmissionDtos.View> create(
            @Valid @RequestBody SubmissionDtos.Create body, @RequestHeader("Idempotency-Key") UUID key) {
        var result = service.create(userId(), key.toString(), body);
        return ResponseEntity.status(result.fresh() ? 201 : 200)
                .header("Cache-Control", "no-store")
                .body(result.view());
    }

    @GetMapping("/api/submissions")
    public ResponseEntity<SubmissionDtos.HistoryPage> history(
            @RequestParam MultiValueMap<String, String> params,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size) {
        if (params.values().stream().anyMatch(values -> values.size() != 1)) {
            throw new SubmissionException(HttpStatus.BAD_REQUEST, "INVALID_HISTORY_QUERY", "提交记录查询条件不合法。");
        }
        var query = new SubmissionDtos.HistoryQuery(
                params.getFirst("problemId"),
                params.getFirst("scope"),
                params.getFirst("q"),
                params.getFirst("languageId"),
                params.getFirst("createdFrom"),
                params.getFirst("createdBefore"),
                params.getFirst("verdict"),
                page,
                size);
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.history(userId(), query));
    }

    @GetMapping("/api/submissions/progress")
    public ResponseEntity<SubmissionDtos.Progress> progress(@RequestParam MultiValueMap<String, String> params) {
        return ResponseEntity.ok()
                .header("Cache-Control", "no-store")
                .body(service.progress(userId(), params.get("problemId")));
    }

    @GetMapping("/api/submissions/{id}/source")
    public ResponseEntity<SubmissionDtos.SubmissionSource> source(@PathVariable UUID id) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.source(userId(), id.toString()));
    }

    @GetMapping("/api/submissions/{id}")
    public ResponseEntity<SubmissionDtos.View> get(@PathVariable UUID id) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.get(userId(), id.toString()));
    }

    @GetMapping("/api/submission-requests/{key}")
    public ResponseEntity<SubmissionDtos.View> request(@PathVariable UUID key) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.request(userId(), key.toString()));
    }

    @GetMapping("/internal/judging/judge-inputs/{id}")
    public JudgeInput getJudgeInput(@PathVariable UUID id) {
        return service.getJudgeInput(id.toString());
    }

    @GetMapping("/internal/judging/test-data-in-use")
    public ResponseEntity<SubmissionDtos.TestDataUsage> testDataUsage(
            @RequestParam MultiValueMap<String, String> params) {
        return ResponseEntity.ok()
                .header("Cache-Control", "no-store")
                .body(service.testDataUsage(params.get("problemId"), params.get("testDataDigest")));
    }

    private static String userId() {
        return CurrentCall.requireUser().id();
    }
}
