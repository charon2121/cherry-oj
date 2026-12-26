package com.cherryoj.server.web;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States;
import com.cherryoj.json.ClosedRequest;
import com.cherryoj.judging.trial.CustomRunDtos;
import com.cherryoj.judging.trial.CustomRunService;
import com.cherryoj.server.submissions.TrialAdmission;
import com.cherryoj.server.web.api.ApiSuccess;
import com.cherryoj.submission.application.JudgeSources;
import com.cherryoj.submission.integration.SubmissionPrerequisites;
import com.cherryoj.text.Utf8;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;

@RestController
final class CustomRunController {
    private final TrialAdmission admission;
    private final BrowserSessions sessions;
    private final SubmissionPrerequisites prerequisites;
    private final CustomRunService runs;
    private final boolean enabled;

    CustomRunController(
            TrialAdmission admission,
            BrowserSessions sessions,
            SubmissionPrerequisites prerequisites,
            CustomRunService runs,
            @Value("${cherry.custom-run.enabled}") boolean enabled) {
        this.enabled = enabled;
        this.admission = admission;
        this.sessions = sessions;
        this.prerequisites = prerequisites;
        this.runs = runs;
    }

    record Input(
            @NotNull UUID problemId,

            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId,

            @NotBlank @Size(max = ExecutionLimits.MAX_SOURCE_BYTES)
            String source,

            @NotNull @Size(max = ExecutionLimits.MAX_INPUT_BYTES)
            String inputText)
            implements ClosedRequest {
        @Override
        public String toString() {
            return "Input[private]";
        }
    }

    record Run(
            UUID problemId,
            String languageId,
            @JsonUnwrapped CustomRunDtos.Result result) {}

    @PostMapping("/api/custom-runs")
    ApiSuccess<Run> run(HttpServletRequest request, @Valid @RequestBody Input input) {
        var user = sessions.participant(request, true);
        if (!enabled) throw new BrowserErrors.Rejection(503, "CUSTOM_RUN_DISABLED", "自定义运行暂未开放。");
        if (!Utf8.fits(input.source(), ExecutionLimits.MAX_SOURCE_BYTES)
                || !Utf8.fits(input.inputText(), ExecutionLimits.MAX_INPUT_BYTES))
            throw new BrowserErrors.Rejection(413, "RUN_INPUT_TOO_LARGE", "代码或输入过大。");
        return admission.run(user, deadline -> {
            var snapshot =
                    prerequisites.resolveProblemJudgeSnapshot(input.problemId().toString(), input.languageId());
            if (!JudgeSources.consistent(snapshot))
                throw new BrowserErrors.Rejection(503, "CUSTOM_RUN_UNAVAILABLE", "运行服务暂不可用。");
            var files = JudgeSources.of(snapshot, input.source());
            var result = runs.run(
                    new CustomRunDtos.Request(
                            input.problemId(),
                            input.languageId(),
                            files.mainFileSource(),
                            files.solutionFileSource(),
                            files.solutionPrefixLineCount(),
                            input.inputText(),
                            deadline),
                    null);
            return ApiSuccess.of(
                    new Run(input.problemId(), input.languageId(), result), request.getHeader(BrowserRequests.HEADER));
        });
    }
}
