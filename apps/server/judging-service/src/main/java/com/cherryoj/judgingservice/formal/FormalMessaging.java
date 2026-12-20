package com.cherryoj.judgingservice.formal;

import com.cherryoj.messaging.KafkaDelivery;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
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
            if (record.value() == null || record.value().getBytes(StandardCharsets.UTF_8).length > 1048576)
                throw new IllegalArgumentException();
            var event = json.reader()
                    .with(tools.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .with(tools.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readTree(record.value());
            if (!event.isObject()) throw new IllegalArgumentException();
            for (var entry : event.properties())
                if (!Set.of("eventId", "eventType", "eventVersion", "occurredAt", "traceId", "aggregateId", "payload")
                        .contains(entry.getKey())) throw new IllegalArgumentException();
            if (!"JudgeRequested".equals(event.path("eventType").asString())
                    || !event.path("eventVersion").isIntegralNumber()
                    || !event.path("eventVersion").canConvertToInt()
                    || !event.path("traceId").isString()
                    || event.path("eventVersion").asInt() != 1) throw new IllegalArgumentException();
            String id = event.path("aggregateId").asString(),
                    eventId = event.path("eventId").asString(),
                    trace = event.path("traceId").asString();
            UUID.fromString(id);
            UUID.fromString(eventId);
            if (!id.equals(record.key()) || !trace.matches("[a-f0-9]{32}")) throw new IllegalArgumentException();
            var payload = event.path("payload");
            if (!payload.isObject()
                    || payload.size() != 2
                    || !id.equals(payload.path("submissionId").asString())
                    || !payload.path("judgeInputContractVersion").isString()
                    || !"2".equals(payload.path("judgeInputContractVersion").asString()))
                throw new IllegalArgumentException();
            var header = record.headers().lastHeader("traceparent");
            String parent = header == null || header.value() == null
                    ? null
                    : new String(header.value(), StandardCharsets.US_ASCII);
            if (parent != null && !parent.matches("00-[a-f0-9]{32}-[a-f0-9]{16}-0[01]")) parent = null;
            store.receive(eventId, id, Instant.parse(event.path("occurredAt").asString()), trace, parent);
        } catch (IllegalArgumentException | java.time.DateTimeException | tools.jackson.core.JacksonException invalid) {
            delivery.deadLetter(properties.requestsTopic() + ".dlt", "INVALID_JUDGE_REQUEST", record);
        }
    }

    @Scheduled(fixedDelay = 1000, scheduler = "formalTaskScheduler")
    public void publish() {
        delivery.publish(store, properties.lifecycleTopic(), log, "judging");
    }
}
