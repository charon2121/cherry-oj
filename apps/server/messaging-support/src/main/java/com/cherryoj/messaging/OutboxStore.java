package com.cherryoj.messaging;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BiFunction;

/** 单批共用一个租约。每个服务在自己的事务内领取，所有后续写入均以租约令牌为前置条件。 */
public interface OutboxStore {
    int MAX_OUTBOX_ATTEMPTS = 20;
    Duration RECOVERY_DELAY = Duration.ofMinutes(15);

    /** 每批最多试投一条已到期的发送死信，正常消息优先发送。消费端的隔离消息不进发件箱。 */
    static <T> List<T> claimWithRecovery(int limit, BiFunction<Boolean, Integer, List<T>> lock) {
        if (limit <= 0) return List.of();
        var recovery = lock.apply(true, 1);
        if (limit == recovery.size()) return recovery;
        var rows = lock.apply(false, limit - recovery.size());
        if (recovery.isEmpty()) return rows;
        var batch = new ArrayList<T>(rows);
        batch.addAll(recovery);
        return batch;
    }

    static Duration nextDelay(int currentAttempts) {
        return currentAttempts + 1 >= MAX_OUTBOX_ATTEMPTS
                ? RECOVERY_DELAY
                : Duration.ofSeconds(backoffSeconds(currentAttempts));
    }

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

    /** 退避、转死信和失去租约的判断与服务采用的数据库访问方式无关。 */
    record Retry(int attempts, boolean dead, LocalDateTime nextAttemptAt, String error) {
        public Failure outcome(int affectedRows) {
            if (affectedRows != 1) return Failure.LEASE_LOST;
            return dead ? Failure.DEAD_LETTERED : Failure.RETRY;
        }
    }

    static Retry retry(int currentAttempts, LocalDateTime now, String error) {
        int attempts = Math.incrementExact(currentAttempts);
        return new Retry(
                attempts, attempts >= MAX_OUTBOX_ATTEMPTS, now.plus(nextDelay(currentAttempts)), truncateError(error));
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
