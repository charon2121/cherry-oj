package com.cherryoj.submissionservice.messaging;

import com.cherryoj.messaging.OutboxStore;
import com.cherryoj.submissionservice.persistence.SubmissionMapper;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class SubmissionOutboxStore implements OutboxStore {
    private final SubmissionMapper mapper;
    private final TransactionTemplate transaction;
    private final Clock clock;

    public SubmissionOutboxStore(SubmissionMapper mapper, PlatformTransactionManager transactionManager, Clock clock) {
        this.mapper = mapper;
        this.transaction = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    @Override
    public List<ClaimedOutbox> claimOutbox(int limit, Duration lease) {
        if (limit <= 0) return List.of();
        return transaction.execute(status -> {
            LocalDateTime current = now();
            var rows = OutboxStore.claimWithRecovery(
                    limit, (recovery, size) -> mapper.lockPending(current, recovery, size));
            if (rows.isEmpty()) return List.of();
            String leaseToken = UUID.randomUUID().toString();
            mapper.claimOutbox(
                    rows.stream().map(SubmissionMapper.PendingOutbox::eventId).toList(),
                    leaseToken,
                    current.plus(lease));
            return rows.stream()
                    .map(row -> new ClaimedOutbox(
                            row.eventId(),
                            row.messageKey(),
                            row.payload(),
                            row.traceParent(),
                            row.attempts(),
                            leaseToken))
                    .toList();
        });
    }

    @Override
    public void markPublished(String eventId, String leaseToken) {
        mapper.markPublished(eventId, leaseToken, now());
    }

    /** 任务硬期限 8 分钟；留出传输余量后只重投原请求，终态必须由判题事件确定。 */
    public List<SubmissionMapper.StalledRequest> requeueUnfinished() {
        return transaction.execute(status -> {
            LocalDateTime current = now();
            var stale = mapper.lockStalled(current.minusMinutes(10));
            if (!stale.isEmpty()) {
                mapper.requeueRequests(
                        stale.stream()
                                .map(SubmissionMapper.StalledRequest::eventId)
                                .toList(),
                        current);
            }
            return stale;
        });
    }

    @Override
    public Failure recordPublishFailure(String eventId, String leaseToken, int currentAttempts, String errorSummary) {
        int nextAttempts = currentAttempts + 1;
        String truncated = OutboxStore.truncateError(errorSummary);
        boolean dead = nextAttempts >= MAX_OUTBOX_ATTEMPTS;
        LocalDateTime nextAttemptAt = now().plus(OutboxStore.nextDelay(currentAttempts));
        if (mapper.retryOutbox(eventId, leaseToken, nextAttempts, dead, nextAttemptAt, truncated) != 1)
            return Failure.LEASE_LOST;
        return dead ? Failure.DEAD_LETTERED : Failure.RETRY;
    }

    @Override
    public void releaseOutboxLease(List<String> eventIds, String leaseToken) {
        if (!eventIds.isEmpty()) mapper.releaseOutboxLease(eventIds, leaseToken);
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }
}
