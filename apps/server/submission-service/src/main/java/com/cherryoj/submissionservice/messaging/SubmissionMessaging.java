package com.cherryoj.submissionservice.messaging;

import com.cherryoj.messaging.KafkaDelivery;
import org.apache.kafka.clients.consumer.ConsumerRecord;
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
    private final KafkaDelivery delivery;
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
        this.delivery = new KafkaDelivery(kafka, json);
        this.requests = requests;
        this.deadLetters = lifecycleTopic + ".dlt";
    }

    @Scheduled(fixedDelay = 1000)
    public void publish() {
        delivery.publish(outbox, requests, log, "submission");
    }

    @Scheduled(fixedDelay = 60_000)
    public void reconcile() {
        for (var replay : outbox.requeueUnfinished())
            log.warn(
                    "submission.reconcile.request eventId={} submissionId={} status={}",
                    replay.eventId(),
                    replay.messageKey(),
                    replay.status());
    }

    @KafkaListener(topics = "${cherry.submission.lifecycle-topic}")
    public void receive(ConsumerRecord<String, String> record) {
        try {
            lifecycle.apply(record.key(), record.value());
        } catch (IllegalArgumentException | java.time.DateTimeException | tools.jackson.core.JacksonException invalid) {
            // 毒消息只传播安全定位信息。绝不把未验证原文再写入 DLT 或日志。
            delivery.deadLetter(deadLetters, "INVALID_LIFECYCLE", record);
        }
    }
}
