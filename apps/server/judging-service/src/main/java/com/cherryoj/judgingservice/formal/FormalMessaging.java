package com.cherryoj.judgingservice.formal;

import com.cherryoj.messaging.JudgeEvents;
import com.cherryoj.messaging.KafkaDelivery;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
@ConditionalOnProperty(name = "cherry.formal.enabled", havingValue = "true")
public class FormalMessaging {
    private static final Logger log = LoggerFactory.getLogger(FormalMessaging.class);
    private final FormalTaskStore store;
    private final KafkaDelivery delivery;
    private final FormalProperties properties;
    private final ObjectMapper json;

    public FormalMessaging(
            FormalTaskStore store,
            KafkaTemplate<String, String> kafka,
            FormalProperties properties,
            ObjectMapper json) {
        this.store = store;
        this.delivery = new KafkaDelivery(kafka, json);
        this.properties = properties;
        this.json = json;
    }

    @KafkaListener(topics = "${cherry.formal.requests-topic}")
    public void receive(ConsumerRecord<String, String> record) {
        try {
            var event = JudgeEvents.decode(json, record.key(), record.value());
            var payload = event.get("payload");
            if (!"JudgeRequested".equals(event.get("eventType").stringValue())
                    || payload.size() != 2
                    || !"2".equals(payload.path("judgeInputContractVersion").stringValue()))
                throw new IllegalArgumentException();
            var header = record.headers().lastHeader("traceparent");
            String parent = header == null || header.value() == null
                    ? null
                    : new String(header.value(), StandardCharsets.US_ASCII);
            if (parent != null && !parent.matches("00-[a-f0-9]{32}-[a-f0-9]{16}-0[01]")) parent = null;
            store.receive(
                    event.get("eventId").stringValue(),
                    record.key(),
                    Instant.parse(event.get("occurredAt").stringValue()),
                    event.get("traceId").stringValue(),
                    parent);
        } catch (IllegalArgumentException | java.time.DateTimeException | tools.jackson.core.JacksonException invalid) {
            delivery.deadLetter(properties.requestsTopic() + ".dlt", "INVALID_JUDGE_REQUEST", record);
        }
    }

    @Scheduled(fixedDelay = 1000, scheduler = "formalTaskScheduler")
    public void publish() {
        delivery.publish(store, properties.lifecycleTopic(), log, "judging");
    }
}
