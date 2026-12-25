package com.cherryoj.server.submissions;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ProblemJudgeSnapshot;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.ExecutionProfileService;
import com.cherryoj.problem.application.ProblemJudgeSnapshotService;
import com.cherryoj.submission.integration.SubmissionPrerequisites;

record LocalPrerequisites(ProblemJudgeSnapshotService problems, ExecutionProfileService profiles)
        implements SubmissionPrerequisites {
    @Override
    public ProblemJudgeSnapshot resolveProblemJudgeSnapshot(String id, String language) {
        return problems.resolve(id, language);
    }

    @Override
    public ExecutionProfile resolveExecutionProfile(ProblemJudgeSnapshot snapshot) {
        try {
            return profiles.resolve(
                    snapshot.problemId(), snapshot.languageId(), ExecutionProfileService.Purpose.FORMAL, null);
        } catch (ExecutionProfileService.Rejected error) {
            throw JudgingApiException.from(error);
        }
    }
}
