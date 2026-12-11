package com.cherryoj.submissionservice.messaging;

import static org.junit.jupiter.api.Assertions.*;

import com.cherryoj.submissionservice.persistence.SubmissionMapper;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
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
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@ActiveProfiles("test")
@SpringBootTest(properties = {"cherry.submission.messaging-enabled=false", "cherry.submission.accepting=false"})
@Testcontainers
class SubmissionOutboxStoreTests {
    @Container
    static final MySQLContainer<?> MYSQL = new MySQLContainer<>("mysql:8.4").withDatabaseName("submissions");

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
        assertNotEquals(batchA.getFirst().eventId(), batchB.getFirst().eventId());
        assertTrue(batchC.isEmpty());

        store.markPublished(batchA.getFirst().eventId(), batchA.getFirst().leaseToken());

        clock.advance(31);
        var recovered = store.claimOutbox(10, Duration.ofSeconds(30));
        assertEquals(1, recovered.size());
        assertEquals(batchB.getFirst().eventId(), recovered.getFirst().eventId());
    }

    @Test
    void outboxBackoffPreventsHeadOfLineBlockingAndDeadLettersPoisonEvent() {
        String poisonEvent = UUID.randomUUID().toString();
        String healthyEvent = UUID.randomUUID().toString();
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
        mapper.putOutbox(poisonEvent, UUID.randomUUID().toString(), "{\"poison\":true}", null, now);

        var claimed = store.claimOutbox(1, Duration.ofSeconds(30));
        assertEquals(1, claimed.size());
        assertFalse(store.recordPublishFailure(poisonEvent, claimed.getFirst().leaseToken(), 0, "broker rejected"));

        // 新事件立即可被认领，不被已退避的坏消息阻塞。
        mapper.putOutbox(healthyEvent, UUID.randomUUID().toString(), "{\"healthy\":true}", null, now);
        var nextBatch = store.claimOutbox(1, Duration.ofSeconds(30));
        assertEquals(1, nextBatch.size());
        assertEquals(healthyEvent, nextBatch.getFirst().eventId());
        store.markPublished(healthyEvent, nextBatch.getFirst().leaseToken());

        for (int attempt = 1; attempt < SubmissionOutboxStore.MAX_OUTBOX_ATTEMPTS; attempt++) {
            clock.advance(SubmissionOutboxStore.outboxBackoffSeconds(attempt - 1));
            var retryBatch = store.claimOutbox(10, Duration.ofSeconds(30));
            assertEquals(1, retryBatch.size());
            assertEquals(poisonEvent, retryBatch.getFirst().eventId());
            boolean dead = store.recordPublishFailure(
                    poisonEvent, retryBatch.getFirst().leaseToken(), attempt, "record too large");
            assertEquals(attempt + 1 == SubmissionOutboxStore.MAX_OUTBOX_ATTEMPTS, dead);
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
