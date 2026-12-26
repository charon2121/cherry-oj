package com.cherryoj.messaging;

import static com.cherryoj.messaging.TaskMessage.*;
import static org.junit.jupiter.api.Assertions.*;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

class TaskMessageTests {
    @Test
    void examplesRoundTripAndCannotCrossQueues() {
        for (var example : CONTRACT.required("examples")) {
            var body = JSON.writeValueAsBytes(example);
            var message = JSON.treeToValue(example, TaskMessage.class);
            assertEquals(message, decode(route(message.kind()), body).orElseThrow());
            var other = message.kind() == Kind.JUDGE ? Kind.AUTHORING : Kind.JUDGE;
            assertTrue(decode(route(other), body).isEmpty());
        }
    }

    @Test
    void rejectsInvalidMessagesWithoutReturningAnyOfTheirContent() {
        var valid = (ObjectNode) CONTRACT.required("examples").get(0).deepCopy();
        for (var field : CONTRACT.required("required")) {
            var missing = valid.deepCopy();
            missing.remove(field.asString());
            rejected(missing.toString());
        }
        rejected(valid.deepCopy().put("version", 2).toString());
        rejected(valid.deepCopy().put("taskId", "1-1-1-1-1").toString());
        rejected(valid.deepCopy().put("eventId", "not-an-id").toString());
        rejected(valid.deepCopy().put("kind", "UNKNOWN").toString());
        rejected(valid.deepCopy().put("source", "private").toString());
        rejected(valid.deepCopy().put("attemptNo", "1").toString());
        rejected(valid.deepCopy().put("attemptNo", 1.5).toString());
        rejected("{\"version\":1," + valid.toString().substring(1));
        rejected(valid + "{}");
        rejected("");
        rejected("null");
        String exact = valid + " ".repeat(MAX_BYTES - valid.toString().length());
        assertTrue(decode(route(Kind.JUDGE), exact.getBytes(StandardCharsets.UTF_8))
                .isPresent());
        rejected(exact + " ");
    }

    @Test
    void attemptsAreBoundedPerTaskKind() {
        for (var kind : Kind.values()) {
            int last = kind == Kind.AUTHORING ? 5 : 3;
            var value = (ObjectNode) CONTRACT.required("examples").get(0).deepCopy();
            value.put("kind", kind.name());
            for (int attempt = 0; attempt <= last + 1; attempt++) {
                value.put("attemptNo", attempt);
                assertEquals(
                        attempt >= 1 && attempt <= last,
                        decode(route(kind), JSON.writeValueAsBytes(value)).isPresent());
            }
        }
    }

    private void rejected(String body) {
        for (var kind : Kind.values())
            assertTrue(
                    decode(route(kind), body.getBytes(StandardCharsets.UTF_8)).isEmpty());
    }
}
