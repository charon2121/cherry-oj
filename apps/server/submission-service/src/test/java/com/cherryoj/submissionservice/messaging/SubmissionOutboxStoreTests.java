package com.cherryoj.submissionservice.messaging;

import static org.junit.jupiter.api.Assertions.*;

import com.cherryoj.messaging.OutboxStore;
import com.cherryoj.messaging.OutboxStore.Failure;
import com.cherryoj.submissionservice.persistence.SubmissionMapper;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

@ActiveProfiles("test")
@SpringBootTest(properties = {"cherry.submission.messaging-enabled=false", "cherry.submission.accepting=false"})
@Testcontainers
class SubmissionOutboxStoreTests {
    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("submissions");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
    }

    @Autowired
    SubmissionMapper mapper;

    @Autowired
    PlatformTransactionManager transactionManager;

    @Autowired
    JdbcTemplate jdbc;

    MutableClock clock;
    SubmissionOutboxStore store;

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM outbox_event");
        clock = new MutableClock();
        store = new SubmissionOutboxStore(mapper, transactionManager, clock);
    }

    @Test
    void outboxClaimIsDisjointAcrossReplicasAndRecoversAfterLeaseExpiry() {
        String event1 = UUID.randomUUID().toString();
        String event2 = UUID.randomUUID().toString();
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
        mapper.putOutbox(event1, UUID.randomUUID().toString(), "{\"id\":1}", null, now);
        mapper.putOutbox(event2, UUID.randomUUID().toString(), "{\"id\":2}", null, now);

        var batchA = store.claimOutbox(1, Duration.ofSeconds(30));
        var batchB = store.claimOutbox(1, Duration.ofSeconds(30));
        var batchC = store.claimOutbox(1, Duration.ofSeconds(30));

        assertEquals(1, batchA.size());
        assertEquals(1, batchB.size());
        assertNotEquals(batchA.getFirst().id(), batchB.getFirst().id());
        assertTrue(batchC.isEmpty());

        store.markPublished(batchA.getFirst().id(), batchA.getFirst().leaseToken());

        clock.advance(31);
        var recovered = store.claimOutbox(10, Duration.ofSeconds(30));
        assertEquals(1, recovered.size());
        assertEquals(batchB.getFirst().id(), recovered.getFirst().id());
        var stale = batchB.getFirst();
        for (int attempts : new int[] {0, OutboxStore.MAX_OUTBOX_ATTEMPTS - 1})
            assertEquals(
                    Failure.LEASE_LOST, store.recordPublishFailure(stale.id(), stale.leaseToken(), attempts, "late"));
        store.markPublished(stale.id(), stale.leaseToken());
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        assertEquals(
                Failure.RETRY,
                store.recordPublishFailure(stale.id(), recovered.getFirst().leaseToken(), 0, "retry"));
    }

    @Test
    void releasingPartOfABatchRequiresTheCurrentLease() {
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
        for (int i = 0; i < 3; i++) {
            mapper.putOutbox(UUID.randomUUID().toString(), UUID.randomUUID().toString(), "{}", null, now);
        }
        var batch = store.claimOutbox(3, Duration.ofSeconds(30));
        assertEquals(3, batch.size());
        var tail = List.of(batch.get(1).id(), batch.get(2).id());
        var lease = batch.getFirst().leaseToken();
        store.releaseOutboxLease(tail, UUID.randomUUID().toString());
        assertTrue(store.claimOutbox(3, Duration.ofSeconds(30)).isEmpty());
        store.releaseOutboxLease(tail, lease);
        var retry = store.claimOutbox(3, Duration.ofSeconds(30));
        assertEquals(tail, retry.stream().map(event -> event.id()).toList());
        store.releaseOutboxLease(tail, lease);
        assertTrue(store.claimOutbox(3, Duration.ofSeconds(30)).isEmpty());
    }

    @Test
    void exhaustedRequestsRecoverWithTheOriginalEventAndNeverShareALease() {
        String eventId = UUID.randomUUID().toString();
        String id = UUID.randomUUID().toString();
        mapper.putOutbox(
                eventId,
                id,
                "{\"eventType\":\"JudgeRequested\"}",
                null,
                LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC));
        var event = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        assertEquals(
                Failure.DEAD_LETTERED,
                store.recordPublishFailure(
                        eventId, event.leaseToken(), OutboxStore.MAX_OUTBOX_ATTEMPTS - 1, "TimeoutException"));
        clock.advance(OutboxStore.RECOVERY_DELAY.toSeconds() - 1);
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        clock.advance(1);
        var retry = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        assertEquals(eventId, retry.id());
        assertEquals(id, retry.key());
        assertEquals(event.payload(), retry.payload());
        assertEquals(OutboxStore.MAX_OUTBOX_ATTEMPTS, retry.attempts());
        store.markPublished(eventId, event.leaseToken());
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        assertEquals(
                Failure.DEAD_LETTERED,
                store.recordPublishFailure(eventId, retry.leaseToken(), retry.attempts(), "TimeoutException"));
        clock.advance(OutboxStore.RECOVERY_DELAY.toSeconds());
        var success = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        store.markPublished(success.id(), success.leaseToken());
        assertEquals(
                Boolean.TRUE,
                jdbc.queryForObject(
                        "SELECT published AND NOT dead_lettered FROM outbox_event WHERE event_id=?",
                        Boolean.class,
                        eventId));
        clock.advance(OutboxStore.RECOVERY_DELAY.toSeconds());
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
    }

    @Test
    void reconciliationIsBoundedAndOnlyReplaysOldAcknowledgedUnfinishedRequests() {
        var now = LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
        var problem = UUID.randomUUID().toString();
        var digest = "a".repeat(64);
        for (String status : List.of("PENDING", "JUDGING", "DONE")) {
            String id = UUID.randomUUID().toString();
            mapper.put(id, UUID.randomUUID().toString(), problem, "{}", "x", now);
            mapper.putJudgeInput(id, "{\"testDataDigest\":\"" + digest + "\"}");
            jdbc.update("UPDATE submission SET status=? WHERE id=?", status, id);
            mapper.putOutbox(UUID.randomUUID().toString(), id, "{\"eventType\":\"JudgeRequested\"}", null, now);
        }
        var original = store.claimOutbox(10, Duration.ofSeconds(30));
        assertEquals(3, original.size());
        original.forEach(e -> store.markPublished(e.id(), e.leaseToken()));
        clock.advance(599);
        assertTrue(store.requeueUnfinished().isEmpty());
        clock.advance(1);
        var requests = store.requeueUnfinished();
        assertEquals(
                List.of("JUDGING", "PENDING"),
                requests.stream()
                        .map(SubmissionMapper.StalledRequest::status)
                        .sorted()
                        .toList());
        assertTrue(store.requeueUnfinished().isEmpty());
        assertTrue(mapper.hasUnfinishedInput(problem, digest));
        var replay = store.claimOutbox(10, Duration.ofSeconds(30));
        assertEquals(2, replay.size());
        for (var event : replay) {
            assertTrue(original.stream()
                    .anyMatch(before -> before.id().equals(event.id())
                            && before.key().equals(event.key())
                            && before.payload().equals(event.payload())));
            store.markPublished(event.id(), event.leaseToken());
        }
        assertTrue(store.requeueUnfinished().isEmpty());
        jdbc.update("UPDATE submission SET status='DONE' WHERE problem_id=?", problem);
        clock.advance(601);
        assertTrue(store.requeueUnfinished().isEmpty());
        assertFalse(mapper.hasUnfinishedInput(problem, digest));
    }

    @Test
    void outboxBackoffPreventsHeadOfLineBlockingAndDeadLettersPoisonEvent() {
        String poisonEvent = UUID.randomUUID().toString();
        String healthyEvent = UUID.randomUUID().toString();
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
        mapper.putOutbox(poisonEvent, UUID.randomUUID().toString(), "{\"poison\":true}", null, now);

        var claimed = store.claimOutbox(1, Duration.ofSeconds(30));
        assertEquals(1, claimed.size());
        assertEquals(
                Failure.RETRY,
                store.recordPublishFailure(poisonEvent, claimed.getFirst().leaseToken(), 0, "broker rejected"));

        // 新事件立即可被认领，不被已退避的坏消息阻塞。
        mapper.putOutbox(healthyEvent, UUID.randomUUID().toString(), "{\"healthy\":true}", null, now);
        var nextBatch = store.claimOutbox(1, Duration.ofSeconds(30));
        assertEquals(1, nextBatch.size());
        assertEquals(healthyEvent, nextBatch.getFirst().id());
        store.markPublished(healthyEvent, nextBatch.getFirst().leaseToken());

        for (int attempt = 1; attempt < OutboxStore.MAX_OUTBOX_ATTEMPTS; attempt++) {
            clock.advance(OutboxStore.backoffSeconds(attempt - 1));
            var retryBatch = store.claimOutbox(10, Duration.ofSeconds(30));
            assertEquals(1, retryBatch.size());
            assertEquals(poisonEvent, retryBatch.getFirst().id());
            var failure = store.recordPublishFailure(
                    poisonEvent, retryBatch.getFirst().leaseToken(), attempt, "record too large");
            assertEquals(
                    attempt + 1 == OutboxStore.MAX_OUTBOX_ATTEMPTS ? Failure.DEAD_LETTERED : Failure.RETRY, failure);
        }

        clock.advance(600);
        assertTrue(store.claimOutbox(10, Duration.ofSeconds(30)).isEmpty());
        assertEquals(
                Boolean.TRUE,
                jdbc.queryForObject(
                        "SELECT dead_lettered FROM outbox_event WHERE event_id=?", Boolean.class, poisonEvent));
    }

    static class MutableClock extends Clock {
        Instant now = Instant.parse("2026-09-07T00:00:00Z");

        void advance(long seconds) {
            now = now.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
