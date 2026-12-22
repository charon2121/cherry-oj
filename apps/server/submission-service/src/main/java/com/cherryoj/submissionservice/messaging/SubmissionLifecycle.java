package com.cherryoj.submissionservice.messaging;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.States;
import com.cherryoj.http.Utf8;
import com.cherryoj.messaging.JudgeEvents;
import com.cherryoj.submissionservice.api.SubmissionDtos.View;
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
    private static final String FAILED_MESSAGE = "平台判题暂时失败，请稍后重新提交。";
    private final SubmissionMapper store;
    private final ObjectMapper json;
    private final TransactionTemplate transaction;

    public SubmissionLifecycle(SubmissionMapper store, ObjectMapper json, PlatformTransactionManager manager) {
        this.store = store;
        this.json = json;
        transaction = new TransactionTemplate(manager);
    }

    public void apply(String id, String raw) {
        var event = JudgeEvents.decode(json, id, raw);
        String eventId = text(event, "eventId"), type = text(event, "eventType");
        var payload = event.path("payload");
        String task = text(payload, "taskId");
        UUID.fromString(task);
        if (!payload.path("attemptNo").isIntegralNumber()
                || !payload.path("attemptNo").canConvertToInt()) throw invalid();
        int attempt = payload.path("attemptNo").asInt();
        if (attempt < 1) throw invalid();
        var result = switch (type) {
            case "JudgeStarted" -> {
                fields(payload, Set.of("submissionId", "taskId", "attemptNo", "startedAt"));
                Instant.parse(text(payload, "startedAt"));
                yield Result.STARTED;
            }
            case "JudgeFailed" -> {
                fields(payload, Set.of("submissionId", "taskId", "attemptNo", "finishedAt", "errorCode", "message"));
                if (!text(payload, "errorCode").matches(States.ERROR_CODE_PATTERN)) throw invalid();
                validateMessage(payload.path("message"));
                yield Result.FAILED;
            }
            case "JudgeCompleted" -> {
                fields(payload, Set.of("submissionId", "taskId", "attemptNo", "finishedAt", "result"));
                yield readResult(payload.path("result"));
            }
            default -> throw invalid();
        };
        Instant finished = type.equals("JudgeStarted") ? null : Instant.parse(text(payload, "finishedAt"));
        transaction.executeWithoutResult(status -> {
            var row = store.lock(id);
            if (row == null) throw invalid();
            if (store.inbox(eventId) == 0 || row.status().equals("DONE")) return;
            if ((row.taskId() != null && !row.taskId().equals(task)) || row.attemptNo() > attempt) return;
            View before = json.readValue(row.readModel(), View.class);
            String next = finished == null ? "JUDGING" : "DONE";
            var view = new View(
                    before.id(),
                    before.problemId(),
                    before.problemTitle(),
                    before.languageId(),
                    next,
                    before.createdAt(),
                    result.verdict(),
                    result.cpuNs(),
                    result.memoryBytes(),
                    result.passed(),
                    result.executed(),
                    result.total(),
                    result.message(),
                    finished);
            if (store.update(id, next, json.writeValueAsString(view), task, attempt, row.rowVersion()) != 1)
                throw new IllegalStateException("submission state conflict");
        });
    }

    private record Result(
            String verdict,
            Long cpuNs,
            Long memoryBytes,
            Integer passed,
            Integer executed,
            Integer total,
            String message) {
        static final Result STARTED = new Result(null, null, null, null, null, null, null);
        static final Result FAILED = new Result("SE", null, null, null, null, null, FAILED_MESSAGE);
    }

    // 在打开事务前读取并验证一次，拒绝无效事件，不向收件箱写入其编号。
    private static Result readResult(JsonNode result) {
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
        String verdict = text(result, "verdict");
        if (!JudgeVerdict.isFormal(verdict)) throw invalid();
        Integer passed = count(result, "passedTestcaseCount");
        Integer executed = count(result, "executedTestcaseCount");
        Integer total = count(result, "testcaseCount");
        if (passed != null || executed != null) {
            if (passed == null || executed == null || total == null || passed > executed || executed > total)
                throw invalid();
            boolean consistent = switch (verdict) {
                case "AC" -> passed.equals(total) && total > 0;
                case "CE" -> executed == 0;
                case "SE" -> true;
                default -> passed < executed;
            };
            if (!consistent) throw invalid();
        }
        String message = "SE".equals(verdict) ? FAILED_MESSAGE : null;
        if (result.has("message")) {
            if (!"CE".equals(verdict) && !"SE".equals(verdict)) throw invalid();
            validateMessage(result.get("message"));
            if ("CE".equals(verdict)) message = diagnostic(result.get("message").stringValue());
        }
        return new Result(
                verdict,
                number(result, "cpuNs"),
                number(result, "memoryBytes"),
                passed,
                executed,
                executed == null ? null : total,
                message);
    }

    private static Integer count(JsonNode result, String field) {
        Long value = number(result, field);
        if (value == null) return null;
        if (value > 1000) throw invalid();
        return value.intValue();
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
