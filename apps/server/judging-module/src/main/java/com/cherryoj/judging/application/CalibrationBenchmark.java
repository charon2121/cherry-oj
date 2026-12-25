package com.cherryoj.judging.application;

import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.contract.judging.JudgingDtos.BenchmarkSummary;
import com.cherryoj.contract.judging.JudgingDtos.CalibrationRequest;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.JudgeGateway.JudgeCallException;
import com.cherryoj.judging.judge.JudgeGateway.JudgeResult;

/** 在事务外执行标程。节点健康、标程通过、测试数据仍一致是三项独立的判断。 */
record CalibrationBenchmark(BenchmarkSummary summary, String failureCode) {
    static CalibrationBenchmark run(
            JudgeGateway judge,
            JudgeNodeRouter.Lease lease,
            CalibrationRequest request,
            String id,
            String sourceSha,
            String traceId) {
        var input = new JudgeGateway.JudgeRequest(
                id,
                request.problemId(),
                request.testDataLocation(),
                request.languageId(),
                request.referenceSource(),
                request.referenceSolutionSource(),
                new JudgeLimits(request.cpuNs(), request.memoryBytes(), request.clockNs()),
                "submit");
        JudgeResult result;
        try {
            result = judge.judge(lease.node().endpoint(), input, traceId);
        } catch (JudgeCallException error) {
            if (!Thread.currentThread().isInterrupted() && error.fault() == JudgeGateway.Fault.NODE) lease.markFailed();
            return new CalibrationBenchmark(
                    new BenchmarkSummary(sourceSha, "SE", null, null, null),
                    error.getMessage() == null ? "UNKNOWN_FAILURE" : error.getMessage());
        }
        boolean valid = result != null && result.consistentProgramResult(request.testcaseCount());
        if (Thread.currentThread().isInterrupted())
            return new CalibrationBenchmark(
                    new BenchmarkSummary(sourceSha, "SE", null, null, null), "JUDGE_CALL_INTERRUPTED");
        if (!valid) lease.markFailed();
        String verdict = valid ? result.verdict() : "SE";
        var summary = new BenchmarkSummary(
                sourceSha,
                verdict,
                result == null ? null : nonNegative(result.cpuNs()),
                result == null ? null : nonNegative(result.memoryBytes()),
                null);
        if ("AC".equals(verdict) && !request.testDataDigest().equals(result.testDataDigest()))
            return new CalibrationBenchmark(summary, "TEST_DATA_CHANGED");
        if (valid) lease.markSucceeded();
        return new CalibrationBenchmark(summary, "AC".equals(verdict) ? null : "REFERENCE_" + verdict);
    }

    private static Long nonNegative(Long value) {
        return value == null || value < 0 ? null : value;
    }
}
