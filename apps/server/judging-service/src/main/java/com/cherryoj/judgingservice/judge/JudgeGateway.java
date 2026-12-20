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
        /** 正式判题和标定都使用 submit 模式。程序失败仍是正常返回，SE、自测状态和未知值不能作为程序结论。 */
        public static boolean isProgramVerdict(String verdict) {
            return switch (verdict) {
                case "AC", "WA", "PE", "TLE", "MLE", "OLE", "RE", "CE" -> true;
                case null, default -> false;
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

    final class JudgeCallException extends Exception {
        public JudgeCallException(String message) {
            super(message);
        }

        public JudgeCallException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
