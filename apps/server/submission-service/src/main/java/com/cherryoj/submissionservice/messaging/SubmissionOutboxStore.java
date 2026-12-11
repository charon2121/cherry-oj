package com.cherryoj.submissionservice.messaging;

import com.cherryoj.submissionservice.persistence.SubmissionMapper;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class SubmissionOutboxStore {
    static final int OUTBOX_BATCH_SIZE = 50;
    static final Duration OUTBOX_LEASE = Duration.ofSeconds(30);
    static final int MAX_OUTBOX_ATTEMPTS = 20;
    private static final long OUTBOX_BASE_BACKOFF_SECONDS = 5L;
    private static final long OUTBOX_MAX_BACKOFF_SECONDS = 300L;

    public record ClaimedOutbox(
            String eventId, String messageKey, String payload, String traceParent, int attempts, String leaseToken) {}

    private final SubmissionMapper mapper;
    private final TransactionTemplate transaction;
    private final Clock clock;

    @Autowired
    public SubmissionOutboxStore(SubmissionMapper mapper, PlatformTransactionManager transactionManager) {
        this(mapper, transactionManager, Clock.systemUTC());
    }

    SubmissionOutboxStore(SubmissionMapper mapper, PlatformTransactionManager transactionManager, Clock clock) {
        this.mapper = mapper;
        this.transaction = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    public List<ClaimedOutbox> claimOutbox(int limit, Duration lease) {
        if (limit <= 0) return List.of();
        return transaction.execute(status -> {
            LocalDateTime current = now();
            var rows = mapper.lockPending(current, limit);
            if (rows.isEmpty()) return List.of();
            String leaseToken = UUID.randomUUID().toString();
            LocalDateTime leaseUntil = current.plus(lease);
            var claimed = new ArrayList<ClaimedOutbox>(rows.size());
            for (var row : rows) {
                mapper.claimOutbox(row.eventId(), leaseToken, leaseUntil);
                claimed.add(new ClaimedOutbox(
                        row.eventId(), row.messageKey(), row.payload(), row.traceParent(), row.attempts(), leaseToken));
            }
            return claimed;
        });
    }

    public void markPublished(String eventId, String leaseToken) {
        mapper.markPublished(eventId, leaseToken);
    }

    public boolean recordPublishFailure(String eventId, String leaseToken, int currentAttempts, String errorSummary) {
        int nextAttempts = currentAttempts + 1;
        String truncated = truncateError(errorSummary);
        if (nextAttempts >= MAX_OUTBOX_ATTEMPTS) {
            mapper.deadLetterOutbox(eventId, leaseToken, nextAttempts, truncated);
            return true;
        }
        LocalDateTime nextAttemptAt = now().plusSeconds(outboxBackoffSeconds(currentAttempts));
        mapper.retryOutbox(eventId, leaseToken, nextAttempts, nextAttemptAt, truncated);
        return false;
    }

    public void releaseOutboxLease(List<String> eventIds, String leaseToken) {
        for (String eventId : eventIds) {
            mapper.releaseOutboxLease(eventId, leaseToken);
        }
    }

    static long outboxBackoffSeconds(int currentAttempts) {
        int shift = Math.min(Math.max(currentAttempts, 0), 6);
        return Math.min(OUTBOX_MAX_BACKOFF_SECONDS, OUTBOX_BASE_BACKOFF_SECONDS << shift);
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }

    private static String truncateError(String error) {
        if (error == null || error.isBlank()) return "publish failed";
        return error.length() <= 255 ? error : error.substring(0, 255);
    }
}
