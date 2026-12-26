package com.cherryoj.messaging;

import com.cherryoj.json.StrictJson;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.dialect.Dialects;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** 消息体、路由和大小上限都取自同一份契约。 */
public record TaskMessage(int version, UUID eventId, Kind kind, UUID taskId, int attemptNo) {
    public enum Kind {
        JUDGE,
        AUTHORING,
        AGENT
    }

    static final JsonMapper JSON =
            (JsonMapper) StrictJson.configure(JsonMapper.builder()).build();
    static final JsonNode CONTRACT = load();
    static final JsonNode TRANSPORT = CONTRACT.required("x-transport");
    static final int MAX_BYTES = CONTRACT.required("x-max-utf8-bytes").intValue();
    private static final Schema SCHEMA = SchemaRegistry.withDefaultDialect(Dialects.getDraft7())
            .getSchema(((ObjectNode) CONTRACT.deepCopy())
                    .without(List.of("x-contract-version", "x-max-utf8-bytes", "x-transport")));

    private static JsonNode load() {
        try (var stream = new ClassPathResource("contracts/task-message.schema.json").getInputStream()) {
            return JSON.readTree(stream);
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        }
    }

    static String route(Kind kind) {
        return TRANSPORT.required("routingKeys").required(kind.name()).asString();
    }

    static Optional<TaskMessage> decode(String queue, byte[] bytes) {
        if (bytes.length > MAX_BYTES) return Optional.empty();
        try {
            var value = JSON.readTree(new String(bytes, StandardCharsets.UTF_8));
            if (!SCHEMA.validate(value).isEmpty()) return Optional.empty();
            var message = JSON.treeToValue(value, TaskMessage.class);
            return route(message.kind).equals(queue) ? Optional.of(message) : Optional.empty();
        } catch (JacksonException | IllegalArgumentException invalid) {
            // 解析异常可能含有原文，拒绝时不向外传递。
            return Optional.empty();
        }
    }
}
