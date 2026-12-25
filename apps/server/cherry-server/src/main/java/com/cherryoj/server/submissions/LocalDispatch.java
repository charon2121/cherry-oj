package com.cherryoj.server.submissions;

import com.cherryoj.contract.judging.*;
import com.cherryoj.error.FailureKind;
import com.cherryoj.judging.application.JudgingReadinessService;
import com.cherryoj.judging.formal.EventJudge;
import com.cherryoj.messaging.TaskMessage;
import com.cherryoj.messaging.TaskOutbox;
import com.cherryoj.problem.application.ProblemJudgeSnapshotService;
import com.cherryoj.submission.api.SubmissionException;
import com.cherryoj.submission.application.SubmissionDispatch;
import java.time.*;

record LocalDispatch(
        EventJudge judge, TaskOutbox events, ProblemJudgeSnapshotService problems, JudgingReadinessService readiness)
        implements SubmissionDispatch {
    @Override
    public Runnable guard(ProblemJudgeSnapshot snapshot, ExecutionProfile profile) {
        var check = problems.prepareFreeze(snapshot, profile.testDataDigest());
        return () -> {
            var set = check.lockAndReadLimitSet().get();
            var current = readiness.onlineLimits(
                    snapshot.problemId(), snapshot.languageId(), profile.testDataDigest(), check.maxIoBytes(), set);
            if (current == null || !current.calibrationId().equals(profile.languageCalibrationId()))
                throw new SubmissionException(FailureKind.UNAVAILABLE, "JUDGING_NOT_READY", "当前题目暂时无法判题。");
        };
    }

    @Override
    public void accept(String event, JudgeInput input, ExecutionProfile profile, String trace, String parent) {
        String task = judge.create(input.submissionId(), input.createdAt(), profile.executionBudgetNs(), trace, parent);
        events.enqueue(
                event, TaskMessage.Kind.JUDGE, task, 1, LocalDateTime.ofInstant(input.createdAt(), ZoneOffset.UTC));
    }
}
