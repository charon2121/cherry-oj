package com.cherryoj.submissionservice.messaging;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.States;
import com.cherryoj.http.Utf8;
import com.cherryoj.submissionservice.api.SubmissionDtos.*;
import com.cherryoj.submissionservice.persistence.SubmissionMapper;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
public class SubmissionLifecycle {
    private final SubmissionMapper store;
    private final ObjectMapper json;
    private final TransactionTemplate transaction;

    public SubmissionLifecycle(SubmissionMapper store, ObjectMapper json, PlatformTransactionManager manager) {
        this.store = store;
        this.json = json;
        transaction = new TransactionTemplate(manager);
    }

    public void apply(String key, String raw) {
        if (raw == null || raw.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 1048576) throw invalid();
        JsonNode event = json.reader()
                .with(tools.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                .with(tools.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .readTree(raw);
        fields(
                event,
                Set.of("eventId", "eventType", "eventVersion", "occurredAt", "traceId", "aggregateId", "payload"));
        String id = text(event, "aggregateId"), eventId = text(event, "eventId"), type = text(event, "eventType");
        UUID.fromString(id);
        UUID.fromString(eventId);
        if (!id.equals(key)
                || (!event.path("eventVersion").isIntegralNumber()
                        || !event.path("eventVersion").canConvertToInt()
                        || event.path("eventVersion").asInt() != 1)
                || !text(event, "traceId").matches("[0-9a-f]{32}")) throw invalid();
        Instant.parse(text(event, "occurredAt"));
        var payload = event.path("payload");
        var allowed = switch (type) {
            case "JudgeStarted" -> Set.of("submissionId", "taskId", "attemptNo", "startedAt");
            case "JudgeCompleted" -> Set.of("submissionId", "taskId", "attemptNo", "finishedAt", "result");
            case "JudgeFailed" -> Set.of("submissionId", "taskId", "attemptNo", "finishedAt", "errorCode", "message");
            default -> throw invalid();
        };
        fields(payload, allowed);
        if (!id.equals(text(payload, "submissionId"))) throw invalid();
        String task = text(payload, "taskId");
        UUID.fromString(task);
        if (!payload.path("attemptNo").isIntegralNumber()
                || !payload.path("attemptNo").canConvertToInt()) throw invalid();
        int attempt = payload.path("attemptNo").asInt();
        if (attempt < 1) throw invalid();
        var result = payload.path("result");
        if (type.equals("JudgeCompleted")) validateResult(result);
        if (type.equals("JudgeFailed")) {
            if (!text(payload, "errorCode").matches(States.ERROR_CODE_PATTERN)) throw invalid();
            validateMessage(payload.path("message"));
        }
        Instant finished = type.equals("JudgeStarted") ? null : Instant.parse(text(payload, "finishedAt"));
        if (type.equals("JudgeStarted")) Instant.parse(text(payload, "startedAt"));
        transaction.executeWithoutResult(status -> {
            var row = store.lock(id);
            if (row == null) throw invalid();
            if (store.inbox(eventId) == 0 || row.status().equals("DONE")) return;
            if ((row.taskId() != null && !row.taskId().equals(task)) || row.attemptNo() > attempt) return;
            View before = json.readValue(row.readModel(), View.class);
            String verdict = null, message = null;
            Long cpu = null, memory = null;
            Integer passed = null, executed = null, total = null;
            if (type.equals("JudgeCompleted")) {
                verdict = text(result, "verdict");
                cpu = number(result, "cpuNs");
                memory = number(result, "memoryBytes");
                if (result.has("executedTestcaseCount")) {
                    executed = Math.toIntExact(number(result, "executedTestcaseCount"));
                    passed = Math.toIntExact(number(result, "passedTestcaseCount"));
                    total = Math.toIntExact(number(result, "testcaseCount"));
                }
                if ("CE".equals(verdict) && result.has("message"))
                    message = diagnostic(result.path("message").asString());
                if ("SE".equals(verdict)) message = "平台判题暂时失败，请稍后重新提交。";
            } else if (type.equals("JudgeFailed")) {
                verdict = "SE";
                message = "平台判题暂时失败，请稍后重新提交。";
            }
            String next = finished == null ? "JUDGING" : "DONE";
            var view = new View(
                    before.id(),
                    before.problemId(),
                    before.problemTitle(),
                    before.languageId(),
                    next,
                    before.createdAt(),
                    verdict,
                    cpu,
                    memory,
                    passed,
                    executed,
                    total,
                    message,
                    finished);
            if (store.update(id, next, json.writeValueAsString(view), task, attempt, row.rowVersion()) != 1)
                throw new IllegalStateException("submission state conflict");
        });
    }

    private static void validateResult(JsonNode result) {
        fields(
                result,
                Set.of(
                        "verdict",
                        "cpuNs",
                        "memoryBytes",
                        "passedTestcaseCount",
                        "executedTestcaseCount",
                        "testcaseCount",
                        "message"));
        if (!JudgeVerdict.isFormal(text(result, "verdict"))) throw invalid();
        for (String field : ListHolder.NUMBERS) if (result.has(field)) number(result, field);
        for (String field : Set.of("passedTestcaseCount", "executedTestcaseCount", "testcaseCount"))
            if (result.has(field) && number(result, field) > 1000) throw invalid();
        if (result.has("message")) validateMessage(result.path("message"));
        if (result.has("passedTestcaseCount") || result.has("executedTestcaseCount")) {
            Long passed = number(result, "passedTestcaseCount");
            Long executed = number(result, "executedTestcaseCount");
            Long total = number(result, "testcaseCount");
            if (passed == null || executed == null || total == null || passed > executed || executed > total)
                throw invalid();
            boolean consistent = switch (text(result, "verdict")) {
                case "AC" -> passed.equals(total) && total > 0;
                case "CE" -> executed == 0;
                case "SE" -> true;
                default -> passed < executed;
            };
            if (!consistent) throw invalid();
        }
        if (result.has("message") && (!"CE".equals(text(result, "verdict")) && !"SE".equals(text(result, "verdict"))))
            throw invalid();
    }

    private static class ListHolder {
        static final Set<String> NUMBERS =
                Set.of("cpuNs", "memoryBytes", "passedTestcaseCount", "executedTestcaseCount", "testcaseCount");
    }

    private static Long number(JsonNode node, String field) {
        var value = node.path(field);
        if (value.isMissingNode()) return null;
        if (!value.isIntegralNumber() || !value.canConvertToLong() || value.asLong() < 0) throw invalid();
        return value.asLong();
    }

    private static void fields(JsonNode node, Set<String> allowed) {
        if (!node.isObject()) throw invalid();
        for (var property : node.properties()) if (!allowed.contains(property.getKey())) throw invalid();
    }

    private static String text(JsonNode node, String field) {
        if (!node.path(field).isString() || node.path(field).asString().isBlank()) throw invalid();
        return node.path(field).asString();
    }

    private static void validateMessage(JsonNode message) {
        if (!message.isString()) throw invalid();
        String text = message.asString();
        if (!Utf8.fitsCodePoints(text, ExecutionLimits.MAX_MESSAGE_CODE_POINTS)) throw invalid();
    }

    public static String diagnostic(String raw) {
        String safe = raw.replaceAll("\\u001B\\[[;\\d]*[ -/]*[@-~]", "")
                .replaceAll("[\\p{Cntrl}&&[^\\n\\t]]", "")
                .replaceAll(
                        "(?<![\\w.])(?:[A-Za-z]:)?(?:\\.{1,2})?[/\\\\](?:[^\\s/\\\\:\"'()\\[\\]]+[/\\\\])*+(?=[^\\s/\\\\:\"'()\\[\\]])",
                        "");
        return safe.isBlank() ? null : safe;
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid lifecycle event");
    }
}
