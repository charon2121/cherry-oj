package com.cherryoj.judging.judge;

import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import java.util.List;

public interface JudgeGateway {
    JudgeResult judge(String endpointRef, JudgeRequest request, String traceParent) throws JudgeCallException;

    /** 仅供独立验证读取 trial 输出。正式提交始终走不含程序输出的 JudgeResult。 */
    tools.jackson.databind.JsonNode verification(String endpoint, JudgeRequest request, java.time.Duration budget)
            throws JudgeCallException;

    default JudgeResult judge(String endpoint, JudgeRequest request, String traceParent, java.time.Duration budget)
            throws JudgeCallException {
        return judge(endpoint, request, traceParent);
    }

    /**
     * testDataLocation 只有 mode=submit 才带；节点按它读取测试数据，协议见 docs/protocols/testdata.md。
     * solutionSource 只有 CORE 才带：source 是驱动文件，它是用户文件（前缀 + 用户代码）；ACM 时为 null，不序列化。
     */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    record JudgeRequest(
            String submissionId,
            String problemId,
            String testDataLocation,
            String languageId,
            String source,
            String solutionSource,
            JudgeLimits limits,
            String mode,
            List<TrialCase> testcases) {
        public JudgeRequest(
                String submissionId,
                String problemId,
                String testDataLocation,
                String languageId,
                String source,
                String solutionSource,
                JudgeLimits limits,
                String mode) {
            this(submissionId, problemId, testDataLocation, languageId, source, solutionSource, limits, mode, null);
        }
    }

    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    record TrialCase(String input, String expected) {}

    /** 校验逐点判定的同时累计通过数。没有明细时不向外投影测试点计数。 */
    record CheckedTests(int passed, int executed) {
        static final CheckedTests OMITTED = new CheckedTests(0, 0);
    }

    record JudgeResult(
            String verdict,
            Long cpuNs,
            Long memoryBytes,
            Integer score,
            String message,
            java.util.List<TestcaseResult> testcaseResults,
            String testDataDigest) {
        /** submit 可省略明细和分数。提供时必须与整体结论一致，只有失败结果可以提前结束。 */
        public boolean consistentProgramResult(int testcaseCount) {
            return checkedTests(testcaseCount) != null;
        }

        public CheckedTests checkedTests(int testcaseCount) {
            if (verdict == null || (cpuNs != null && cpuNs < 0) || (memoryBytes != null && memoryBytes < 0))
                return null;
            boolean accepted = verdict.equals("AC");
            if (score != null && score != (accepted ? 100 : 0)) return null;
            if (verdict.equals("CE"))
                return testcaseResults == null || testcaseResults.isEmpty() ? CheckedTests.OMITTED : null;
            int expected = JudgeVerdict.testcaseSeverity(verdict);
            if (expected < 0) return null;
            if (testcaseResults == null) return CheckedTests.OMITTED;
            int executed = testcaseResults.size();
            if (executed == 0 || executed > testcaseCount || (accepted && executed != testcaseCount)) return null;
            int worst = 0;
            int passed = 0;
            int index = 0;
            for (var test : testcaseResults) {
                if (test == null
                        || test.idx() != ++index
                        || (test.cpuNs() != null && test.cpuNs() < 0)
                        || (test.memoryBytes() != null && test.memoryBytes() < 0)) return null;
                int rank = JudgeVerdict.testcaseSeverity(test.verdict());
                if (rank < 0) return null;
                if ("AC".equals(test.verdict())) passed++;
                worst = Math.max(worst, rank);
            }
            return worst == expected ? new CheckedTests(passed, executed) : null;
        }

        public JudgeResult(String verdict, Long cpuNs, Long memoryBytes, Integer score) {
            this(verdict, cpuNs, memoryBytes, score, null, null, null);
        }

        public JudgeResult(
                String verdict,
                Long cpuNs,
                Long memoryBytes,
                Integer score,
                String message,
                java.util.List<TestcaseResult> testcaseResults) {
            this(verdict, cpuNs, memoryBytes, score, message, testcaseResults, null);
        }
    }

    // 正式判题丢弃私有内容，只忽略协议明确声明的字段。
    @com.fasterxml.jackson.annotation.JsonIgnoreProperties({"message", "name", "output", "diff", "stderr"})
    record TestcaseResult(int idx, String verdict, Long cpuNs, Long memoryBytes) {}

    /** 请求有误、节点繁忙、节点故障和调用方取消分别处理，避免用 HTTP 文本判断是否冷却。 */
    enum Fault {
        REQUEST,
        BUSY,
        NODE,
        CANCELLED;

        public static Fault http(int status) {
            return switch (status) {
                case 400, 413 -> REQUEST;
                case 503 -> BUSY;
                default -> NODE;
            };
        }
    }

    final class JudgeCallException extends Exception {
        private final Fault fault;
        private final boolean tooLarge;

        public JudgeCallException(int status) {
            super("JUDGE_HTTP_" + status);
            fault = Fault.http(status);
            tooLarge = status == 413;
        }

        public JudgeCallException(String message) {
            this(message, null);
        }

        public JudgeCallException(String message, Throwable cause) {
            super(message, cause);
            fault = cause instanceof InterruptedException ? Fault.CANCELLED : Fault.NODE;
            tooLarge = false;
        }

        public boolean tooLarge() {
            return tooLarge;
        }

        public Fault fault() {
            return fault;
        }
    }
}
