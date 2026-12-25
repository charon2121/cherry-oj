package com.cherryoj.submissionservice.application;

import com.cherryoj.submissionservice.judging.ExecutionProfile;
import com.cherryoj.submissionservice.judging.JudgeInput;
import com.cherryoj.submissionservice.judging.ProblemJudgeSnapshot;

/** 与提交、冻结输入和幂等记录共用业务事务。 */
@FunctionalInterface
public interface SubmissionDispatch {
    /** 准备好核验操作，在受理事务中复核题目、指纹和限制。 */
    default Runnable guard(ProblemJudgeSnapshot snapshot, ExecutionProfile profile) {
        return () -> {};
    }

    void accept(String eventId, JudgeInput input, ExecutionProfile profile, String traceId, String traceParent);
}
