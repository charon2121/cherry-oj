package com.cherryoj.server.submissions;

import com.cherryoj.judgingservice.api.JudgingApiException;
import com.cherryoj.judgingservice.application.ExecutionProfileService;
import com.cherryoj.problemservice.application.ProblemJudgeSnapshotService;
import com.cherryoj.submissionservice.integration.SubmissionPrerequisites;
import com.cherryoj.submissionservice.judging.ExecutionProfile;
import com.cherryoj.submissionservice.judging.ProblemJudgeSnapshot;
import tools.jackson.databind.ObjectMapper;

record LocalPrerequisites(ProblemJudgeSnapshotService problems, ExecutionProfileService profiles, ObjectMapper json)
        implements SubmissionPrerequisites {
    @Override
    public ProblemJudgeSnapshot resolveProblemJudgeSnapshot(String id, String language) {
        var p = problems.resolve(id, language);
        return new ProblemJudgeSnapshot(
                id, p.problemTitle(), language, p.codeMode(), p.judgeTemplate(), p.solutionPrefix());
    }

    @Override
    public ExecutionProfile resolveExecutionProfile(ProblemJudgeSnapshot snapshot) {
        try {
            var resolved = profiles.resolve(
                    snapshot.problemId(), snapshot.languageId(), ExecutionProfileService.Purpose.FORMAL, null);
            var limits = resolved.limits();
            return new ExecutionProfile(
                    snapshot.problemId(),
                    snapshot.languageId(),
                    limits.calibrationId(),
                    new ExecutionProfile.JudgeLimits(limits.cpuNs(), limits.memoryBytes(), limits.clockNs()),
                    limits.limitSource(),
                    limits.limitDerivation() == null ? null : json.valueToTree(limits.limitDerivation()),
                    resolved.executionBudgetNs(),
                    resolved.testDataDigest());
        } catch (ExecutionProfileService.Rejected error) {
            throw JudgingApiException.from(error);
        }
    }
}
