package com.cherryoj.contract.judging;

import com.cherryoj.contract.States;

/** 同一批次内通过数属于已执行数。请求中断后无法确认的组单列，不能算失败或跳过。 */
public record VerificationCounts(int total, int executed, int passed, int unconfirmed, int skipped) {
    public VerificationCounts {
        if (passed < 0
                || passed > executed
                || skipped < 0
                || unconfirmed < 0
                || (long) executed + unconfirmed + skipped > total
                || total > States.DRIVER_CHECK_LIMIT) throw new IllegalArgumentException("Invalid verification counts");
    }

    public static VerificationCounts finished(int total, int executed, int passed, int unconfirmed) {
        return new VerificationCounts(total, executed, passed, unconfirmed, total - executed - unconfirmed);
    }

    public boolean successful() {
        return total > 0 && total == passed;
    }
}
