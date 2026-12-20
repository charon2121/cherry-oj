package com.cherryoj.judgingservice.formal;

import java.time.Duration;
import java.time.Instant;

/** 排队、取数和各次尝试共用 JudgeRequested 的原始时间，领取或续租都不能重新计时。 */
record FormalDeadline(Instant expiresAt, Duration budget) {
    static final String EXPIRED = "JUDGE_DEADLINE_EXCEEDED";
    private static final Duration MIN_LIFETIME = Duration.ofSeconds(300);
    private static final Duration MAX_LIFETIME = Duration.ofSeconds(480);
    private static final Duration QUEUE_ALLOWANCE = Duration.ofSeconds(120);

    static FormalDeadline pending(Instant createdAt) {
        // 尚未取得冻结数据时只能检查硬期限，此时没有可分派的执行预算。
        return new FormalDeadline(createdAt.plus(MAX_LIFETIME), Duration.ZERO);
    }

    static FormalDeadline resolved(Instant createdAt, Duration budget) {
        long lifetimeNs = budget.multipliedBy(2).plus(QUEUE_ALLOWANCE).toNanos();
        long bounded = Math.clamp(lifetimeNs, MIN_LIFETIME.toNanos(), MAX_LIFETIME.toNanos());
        return new FormalDeadline(createdAt.plusNanos(bounded), budget);
    }

    boolean canStart(Instant at) {
        return at.isBefore(expiresAt) && !at.plus(budget).isAfter(expiresAt);
    }

    void requireTime(Instant now) {
        if (!now.isBefore(expiresAt)) throw new FormalFailure(EXPIRED);
        if (!canStart(now)) throw new FormalFailure("JUDGE_BUDGET_UNAVAILABLE");
    }
}
