package com.cherryoj.judgingservice.judge;

public interface JudgeGateway {
    JudgeResult judge(String endpointRef, JudgeRequest request, String traceParent) throws JudgeCallException;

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
            String mode) {}

    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    record JudgeLimits(long cpuNs, long memoryBytes, Long clockNs) {}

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
            if (verdict == null || (cpuNs != null && cpuNs < 0) || (memoryBytes != null && memoryBytes < 0))
                return false;
            boolean accepted = verdict.equals("AC");
            if (score != null && score != (accepted ? 100 : 0)) return false;
            if (verdict.equals("CE")) return testcaseResults == null || testcaseResults.isEmpty();
            int expected = severity(verdict);
            if (expected < 0) return false;
            if (testcaseResults == null) return true;
            int executed = testcaseResults.size();
            if (executed == 0 || executed > testcaseCount || (accepted && executed != testcaseCount)) return false;
            int worst = 0;
            int index = 0;
            for (var test : testcaseResults) {
                if (test == null
                        || test.idx() != ++index
                        || (test.cpuNs() != null && test.cpuNs() < 0)
                        || (test.memoryBytes() != null && test.memoryBytes() < 0)) return false;
                int rank = severity(test.verdict());
                if (rank < 0) return false;
                worst = Math.max(worst, rank);
            }
            return worst == expected;
        }

        private static int severity(String verdict) {
            return switch (verdict) {
                case "AC" -> 0;
                case "PE" -> 1;
                case "WA" -> 2;
                case "TLE" -> 3;
                case "OLE" -> 4;
                case "MLE" -> 5;
                case "RE" -> 6;
                case null, default -> -1;
            };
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

    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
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

        public JudgeCallException(int status) {
            super("JUDGE_HTTP_" + status);
            fault = Fault.http(status);
        }

        public JudgeCallException(String message) {
            this(message, null);
        }

        public JudgeCallException(String message, Throwable cause) {
            super(message, cause);
            fault = cause instanceof InterruptedException ? Fault.CANCELLED : Fault.NODE;
        }

        public Fault fault() {
            return fault;
        }
    }
}
