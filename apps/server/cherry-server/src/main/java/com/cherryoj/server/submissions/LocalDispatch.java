package com.cherryoj.server.submissions;

import com.cherryoj.judgingservice.application.JudgingReadinessService;
import com.cherryoj.judgingservice.formal.EventJudge;
import com.cherryoj.messaging.TaskMessage;
import com.cherryoj.messaging.TaskOutbox;
import com.cherryoj.problemservice.application.ProblemJudgeSnapshotService;
import com.cherryoj.submissionservice.api.SubmissionException;
import com.cherryoj.submissionservice.application.SubmissionDispatch;
import com.cherryoj.submissionservice.judging.*;
import java.time.*;
import org.springframework.http.HttpStatus;

record LocalDispatch(
        EventJudge judge, TaskOutbox events, ProblemJudgeSnapshotService problems, JudgingReadinessService readiness)
        implements SubmissionDispatch {
    @Override
    public Runnable guard(ProblemJudgeSnapshot snapshot, ExecutionProfile profile) {
        var target = new ProblemJudgeSnapshotService.ProblemJudgeSnapshot(
                snapshot.problemId(),
                snapshot.problemTitle(),
                snapshot.languageId(),
                snapshot.codeMode(),
                snapshot.judgeTemplate(),
                snapshot.solutionPrefix());
        var check = problems.prepareFreeze(target, profile.testDataDigest());
        return () -> {
            var set = check.lockAndReadLimitSet().get();
            var current = readiness.onlineLimits(
                    snapshot.problemId(), snapshot.languageId(), profile.testDataDigest(), check.maxIoBytes(), set);
            if (current == null || !current.calibrationId().equals(profile.languageCalibrationId()))
                throw new SubmissionException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_NOT_READY", "当前题目暂时无法判题。");
        };
    }

    @Override
    public void accept(String event, JudgeInput input, ExecutionProfile profile, String trace, String parent) {
        String task = judge.create(input.submissionId(), input.createdAt(), profile.executionBudgetNs(), trace, parent);
        events.enqueue(
                event, TaskMessage.Kind.JUDGE, task, 1, LocalDateTime.ofInstant(input.createdAt(), ZoneOffset.UTC));
    }
}
