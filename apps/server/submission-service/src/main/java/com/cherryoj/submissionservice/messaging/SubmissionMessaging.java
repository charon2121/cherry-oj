package com.cherryoj.submissionservice.messaging;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
@ConditionalOnProperty(name = "cherry.submission.messaging-enabled", havingValue = "true")
public class SubmissionMessaging {
    private static final Logger log = LoggerFactory.getLogger(SubmissionMessaging.class);
    private final SubmissionOutboxStore outbox;
    private final SubmissionLifecycle lifecycle;
    private final KafkaTemplate<String, String> kafka;
    private final ObjectMapper json;
    private final String requests, deadLetters;

    public SubmissionMessaging(
            SubmissionOutboxStore outbox,
            SubmissionLifecycle lifecycle,
            KafkaTemplate<String, String> kafka,
            ObjectMapper json,
            @Value("${cherry.submission.requests-topic}") String requests,
            @Value("${cherry.submission.lifecycle-topic}") String lifecycleTopic) {
        this.outbox = outbox;
        this.lifecycle = lifecycle;
        this.kafka = kafka;
        this.json = json;
        this.requests = requests;
        this.deadLetters = lifecycleTopic + ".dlt";
    }

    @Scheduled(fixedDelay = 1000)
    public void publish() {
        List<SubmissionOutboxStore.ClaimedOutbox> batch =
                outbox.claimOutbox(SubmissionOutboxStore.OUTBOX_BATCH_SIZE, SubmissionOutboxStore.OUTBOX_LEASE);
        for (int i = 0; i < batch.size(); i++) {
            var event = batch.get(i);
            try {
                var record = new ProducerRecord<String, String>(requests, event.messageKey(), event.payload());
                if (event.traceParent() != null)
                    record.headers().add("traceparent", event.traceParent().getBytes(StandardCharsets.US_ASCII));
                kafka.send(record).get(10, TimeUnit.SECONDS);
                outbox.markPublished(event.eventId(), event.leaseToken());
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                List<String> remaining = batch.subList(i, batch.size()).stream()
                        .map(SubmissionOutboxStore.ClaimedOutbox::eventId)
                        .toList();
                outbox.releaseOutboxLease(remaining, event.leaseToken());
                return;
            } catch (Exception error) {
                String summary = error.getClass().getSimpleName()
                        + (error.getMessage() == null ? "" : ": " + error.getMessage());
                boolean deadLettered =
                        outbox.recordPublishFailure(event.eventId(), event.leaseToken(), event.attempts(), summary);
                if (deadLettered) {
                    log.error(
                            "submission.outbox.dead_lettered eventId={} submissionId={} attempts={} error={}",
                            event.eventId(),
                            event.messageKey(),
                            event.attempts() + 1,
                            summary);
                } else {
                    log.warn(
                            "submission.outbox.publish.retry eventId={} submissionId={} attempts={} error={}",
                            event.eventId(),
                            event.messageKey(),
                            event.attempts() + 1,
                            summary);
                }
            }
        }
    }

    @KafkaListener(topics = "${cherry.submission.lifecycle-topic}")
    public void receive(ConsumerRecord<String, String> record) {
        try {
            lifecycle.apply(record.key(), record.value());
        } catch (IllegalArgumentException | java.time.DateTimeException | tools.jackson.core.JacksonException invalid) {
            // 毒消息只传播安全定位信息。绝不把未验证原文再写入 DLT 或日志。
            String summary = json.writeValueAsString(java.util.Map.of(
                    "code",
                    "INVALID_LIFECYCLE",
                    "topic",
                    record.topic(),
                    "partition",
                    record.partition(),
                    "offset",
                    record.offset()));
            try {
                kafka.send(deadLetters, null, summary).get(10, TimeUnit.SECONDS);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("dead letter interrupted");
            } catch (Exception error) {
                throw new IllegalStateException("dead letter unavailable");
            }
        }
    }
}
