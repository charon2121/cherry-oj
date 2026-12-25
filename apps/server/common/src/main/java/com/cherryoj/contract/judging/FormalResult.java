package com.cherryoj.contract.judging;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.text.Utf8;

/** 判题交给提交模块的终态摘要。只允许计数与编译诊断，不携带测试点、输出、文件或差异。 */
public record FormalResult(
        JudgeVerdict verdict,
        Long cpuNs,
        Long memoryBytes,
        Integer passedTestcaseCount,
        Integer executedTestcaseCount,
        Integer testcaseCount,
        String message) {
    public FormalResult {
        if (verdict == null || (cpuNs != null && cpuNs < 0) || (memoryBytes != null && memoryBytes < 0))
            throw new IllegalArgumentException("invalid submission result");
        if (testcaseCount != null && (testcaseCount < 0 || testcaseCount > 1000))
            throw new IllegalArgumentException("invalid testcase count");
        if (passedTestcaseCount == null && executedTestcaseCount == null) {
            testcaseCount = null;
        } else if (passedTestcaseCount == null
                || executedTestcaseCount == null
                || testcaseCount == null
                || passedTestcaseCount < 0
                || passedTestcaseCount > executedTestcaseCount
                || executedTestcaseCount > testcaseCount
                || !consistent(verdict, passedTestcaseCount, executedTestcaseCount, testcaseCount)) {
            throw new IllegalArgumentException("inconsistent testcase counts");
        }
        if (message != null
                && ((verdict != JudgeVerdict.CE && verdict != JudgeVerdict.SE)
                        || !Utf8.fitsCodePoints(message, ExecutionLimits.MAX_MESSAGE_CODE_POINTS)))
            throw new IllegalArgumentException("invalid submission diagnostic");
    }

    private static boolean consistent(JudgeVerdict verdict, int passed, int executed, int total) {
        return switch (verdict) {
            case AC -> passed == total && total > 0;
            case CE -> executed == 0;
            case SE -> true;
            default -> passed < executed;
        };
    }

    @Override
    public String toString() {
        return "FormalResult[verdict=" + verdict + "]";
    }
}
