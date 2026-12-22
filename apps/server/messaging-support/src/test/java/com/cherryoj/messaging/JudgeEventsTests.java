package com.cherryoj.messaging;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class JudgeEventsTests {
    @Test
    void rejectsWrongKeysTypesVersionsAndExtraEnvelopeFields() {
        var json = JsonMapper.shared();
        String id = UUID.randomUUID().toString();
        String raw = JudgeEvents.encode(
                json,
                UUID.randomUUID().toString(),
                "JudgeRequested",
                Instant.EPOCH,
                "a".repeat(32),
                Map.of("submissionId", id, "judgeInputContractVersion", "2"));
        var event = JudgeEvents.decode(json, id, raw);
        assertEquals(id, event.get("aggregateId").stringValue());
        assertThrows(
                IllegalArgumentException.class,
                () -> JudgeEvents.decode(json, UUID.randomUUID().toString(), raw));
        var invalid = (ObjectNode) event.deepCopy();
        ((ObjectNode) invalid.get("payload"))
                .put("submissionId", UUID.randomUUID().toString());
        assertThrows(IllegalArgumentException.class, () -> JudgeEvents.decode(json, id, invalid.toString()));
        for (String version : new String[] {"null", "1.0", "\"1\"", "4294967297", "2"}) {
            var copy = (ObjectNode) event.deepCopy();
            copy.set("eventVersion", json.readTree(version));
            assertThrows(IllegalArgumentException.class, () -> JudgeEvents.decode(json, id, copy.toString()));
        }
        assertThrows(
                IllegalArgumentException.class,
                () -> JudgeEvents.decode(json, id, "{\"source\":\"x\"," + raw.substring(1)));
    }
}
