package com.cherryoj.contract.judging;

import com.cherryoj.contract.States.VerificationVerdict;
import java.util.List;

/** 仅在题目模块与判题模块间传递，不进入消息或模型上下文。 */
public record VerificationTrial(String name, String input, String expected) {
    public static final int MAX_REQUEST_BYTES = 16 << 20;

    /** 仅当程序或节点无法继续运行时中止后续批次。单个超限文件不影响后面的测试点。 */
    public record Batch(List<Point> points, String stopReason) {}

    public record Point(
            String name,
            VerificationVerdict verdict,
            String reason,
            String expected,
            String actual,
            boolean truncated) {
        public static Point skipped(String name, String reason) {
            return new Point(name, VerificationVerdict.SKIPPED, reason, null, null, false);
        }

        public static Point uncertain(String name) {
            return new Point(name, VerificationVerdict.NODE_ERROR, "未获得完整的节点回执。", null, null, false);
        }
    }
}
