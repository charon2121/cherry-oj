package com.cherryoj.messaging;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.messaging.OutboxStore.ClaimedOutbox;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import tools.jackson.databind.json.JsonMapper;

class KafkaDeliveryTests {
    private final OutboxStore store = mock(OutboxStore.class);

    @SuppressWarnings("unchecked")
    private final KafkaTemplate<String, String> kafka = mock(KafkaTemplate.class);

    private final KafkaDelivery delivery =
            new KafkaDelivery(kafka, JsonMapper.builder().build());

    private void publish() {
        when(store.claimOutbox(50, Duration.ofSeconds(30)))
                .thenReturn(List.of(
                        new ClaimedOutbox("a", "first", "private", null, 1, "lease"),
                        new ClaimedOutbox("b", "second", "private", null, 2, "lease"),
                        new ClaimedOutbox("c", "third", "private", null, 3, "lease")));
        delivery.publish(store, "topic", LoggerFactory.getLogger(getClass()), "test");
    }

    @Test
    void interruptReleasesOnlyUnacknowledgedTailAndPreservesInterrupt() throws Exception {
        var blocked = new CompletableFuture<SendResult<String, String>>() {
            @Override
            public SendResult<String, String> get(long timeout, TimeUnit unit) throws InterruptedException {
                throw new InterruptedException();
            }
        };
        when(kafka.send(anyRecord()))
                .thenReturn(CompletableFuture.completedFuture(null))
                .thenReturn(blocked);
        try {
            publish();
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
        verify(kafka, times(2)).send(anyRecord());
        verify(store).markPublished("a", "lease");
        verify(store).releaseOutboxLease(List.of("b", "c"), "lease");
        verify(store).claimOutbox(50, Duration.ofSeconds(30));
        verifyNoMoreInteractions(store);
    }

    @Test
    void brokerFailureDoesNotExposePayloadOrBlockOtherEvents() {
        when(store.recordPublishFailure("a", "lease", 1, "IllegalStateException"))
                .thenReturn(OutboxStore.Failure.RETRY);
        when(kafka.send(anyRecord()))
                .thenThrow(new IllegalStateException("private"))
                .thenReturn(CompletableFuture.completedFuture(null));
        publish();
        verify(store).recordPublishFailure("a", "lease", 1, "IllegalStateException");
        verify(store).markPublished("b", "lease");
        verify(store).markPublished("c", "lease");
        assertEquals(5, OutboxStore.backoffSeconds(0));
        assertEquals(160, OutboxStore.backoffSeconds(5));
        assertEquals(300, OutboxStore.backoffSeconds(19));
    }

    @Test
    void aRecoveryBatchPreservesRoomForHealthyEvents() {
        var batch = OutboxStore.claimWithRecovery(5, (recovery, limit) -> {
            assertEquals(recovery ? 1 : 4, limit);
            return java.util.Collections.nCopies(limit, recovery);
        });
        assertEquals(List.of(false, false, false, false, true), batch);
        assertEquals(Duration.ofMinutes(15), OutboxStore.nextDelay(19));
        assertEquals(Duration.ofMinutes(15), OutboxStore.nextDelay(20));
    }

    @Test
    void deadLetterMustBeAcknowledgedAndNeverContainsUntrustedData() {
        when(kafka.send(eq("topic.dlt"), isNull(), anyString()))
                .thenReturn(CompletableFuture.failedFuture(new RuntimeException("private")));
        var poison = new ConsumerRecord<>("topic", 3, 7L, "private-key", "private-body");
        var error =
                assertThrows(IllegalStateException.class, () -> delivery.deadLetter("topic.dlt", "INVALID", poison));
        assertEquals("dead letter unavailable", error.getMessage());
        verify(kafka)
                .send(
                        eq("topic.dlt"),
                        isNull(),
                        argThat(summary -> !summary.contains("private")
                                && summary.contains("INVALID")
                                && summary.contains("topic")));
    }

    private static ProducerRecord<String, String> anyRecord() {
        return any();
    }
}
