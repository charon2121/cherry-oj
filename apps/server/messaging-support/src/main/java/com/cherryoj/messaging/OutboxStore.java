package com.cherryoj.messaging;

import java.time.Duration;
import java.util.List;

/** 单批共用一个租约。每个服务在自己的事务内领取，所有后续写入均以租约令牌为前置条件。 */
public interface OutboxStore {
    int MAX_OUTBOX_ATTEMPTS = 20;

    record ClaimedOutbox(String id, String key, String payload, String traceParent, int attempts, String leaseToken) {
        @Override
        public String toString() {
            return "ClaimedOutbox[id=" + id + ", attempts=" + attempts + "]";
        }
    }

    List<ClaimedOutbox> claimOutbox(int limit, Duration lease);

    void markPublished(String id, String leaseToken);

    enum Failure {
        RETRY,
        DEAD_LETTERED,
        LEASE_LOST
    }

    Failure recordPublishFailure(String id, String leaseToken, int currentAttempts, String errorSummary);

    void releaseOutboxLease(List<String> ids, String leaseToken);

    static long backoffSeconds(int currentAttempts) {
        return Math.min(300L, 5L << Math.clamp(currentAttempts, 0, 6));
    }

    static String truncateError(String error) {
        if (error == null || error.isBlank()) return "publish failed";
        return error.length() <= 255 ? error : error.substring(0, 255);
    }
}
