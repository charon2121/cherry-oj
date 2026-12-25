package com.cherryoj.submission.integration;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ProblemJudgeSnapshot;

public interface SubmissionPrerequisites {
    ProblemJudgeSnapshot resolveProblemJudgeSnapshot(String problemId, String languageId);

    ExecutionProfile resolveExecutionProfile(ProblemJudgeSnapshot snapshot);
}
