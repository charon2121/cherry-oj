package com.cherryoj.messaging;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 两个方向共用 judge-events.schema.json 的信封；载荷仍由各自的生产者与消费者负责。 */
public final class JudgeEvents {
    private static final int MAX_BYTES = 1 << 20;

    private JudgeEvents() {}

    public static String encode(
            ObjectMapper json, String id, String type, Instant time, String traceId, Map<String, Object> payload) {
        if (!(payload.get("submissionId") instanceof String submissionId))
            throw new IllegalArgumentException("missing submissionId");
        var event = json.createObjectNode()
                .put("eventId", id)
                .put("eventType", type)
                .put("eventVersion", 1)
                .put("occurredAt", time.toString())
                .put("traceId", traceId)
                .put("aggregateId", submissionId);
        event.set("payload", json.valueToTree(payload));
        String body = json.writeValueAsString(event);
        requireSize(body);
        return body;
    }

    public static JsonNode decode(ObjectMapper json, String key, String body) {
        requireSize(body);
        var event = json.reader()
                .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .readTree(body);
        var version = event.path("eventVersion");
        if (!event.isObject()
                || event.size() != 7
                || !version.isIntegralNumber()
                || !version.canConvertToInt()
                || version.intValue() != 1
                || !event.path("eventId").isString()
                || !event.path("eventType").isString()
                || !event.path("occurredAt").isString()
                || !event.path("traceId").isString()
                || !event.get("traceId").stringValue().matches("[0-9a-f]{32}")
                || key == null
                || !key.equals(event.path("aggregateId").stringValue(null))
                || !key.equals(event.path("payload").path("submissionId").stringValue(null))) {
            throw new IllegalArgumentException("invalid judge event");
        }
        UUID.fromString(key);
        UUID.fromString(event.get("eventId").stringValue());
        Instant.parse(event.get("occurredAt").stringValue());
        return event;
    }

    private static void requireSize(String body) {
        if (body == null || body.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES)
            throw new IllegalArgumentException("invalid judge event size");
    }
}
