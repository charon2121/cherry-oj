package com.cherryoj.submission.messaging;

import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.judging.FormalResult;
import com.cherryoj.submission.api.SubmissionDtos.View;
import com.cherryoj.submission.persistence.SubmissionRecords;
import java.time.Instant;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

public final class SubmissionResults {
    private static final String FAILED_MESSAGE = "平台判题暂时失败，请稍后重新提交。";
    private static final FormalResult FAILED = new FormalResult(JudgeVerdict.SE, null, null, null, null, null, null);
    private final SubmissionRecords store;
    private final ObjectMapper json;
    private final TransactionTemplate transaction;

    public SubmissionResults(SubmissionRecords store, ObjectMapper json, PlatformTransactionManager manager) {
        this.store = store;
        this.json = json;
        transaction = new TransactionTemplate(manager);
    }

    public void started(String id, String task, int attempt) {
        save(id, task, attempt, null, null);
    }

    public void finished(String id, String task, int attempt, Instant at, FormalResult result) {
        save(id, task, attempt, result == null ? FAILED : result, at);
    }

    private void save(String id, String task, int attempt, FormalResult result, Instant finished) {
        transaction.executeWithoutResult(status -> {
            var row = store.lock(id);
            if (row == null) throw invalid();
            if (row.status().equals("DONE")) return;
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
                    result == null ? null : result.verdict().name(),
                    result == null ? null : result.cpuNs(),
                    result == null ? null : result.memoryBytes(),
                    result == null ? null : result.passedTestcaseCount(),
                    result == null ? null : result.executedTestcaseCount(),
                    result == null ? null : result.testcaseCount(),
                    message(result),
                    finished);
            if (store.update(id, next, json.writeValueAsString(view), task, attempt, row.rowVersion()) != 1)
                throw new IllegalStateException("submission state conflict");
        });
    }

    private static String message(FormalResult result) {
        if (result == null) return null;
        if (result.verdict() == JudgeVerdict.SE) return FAILED_MESSAGE;
        return result.message() == null ? null : diagnostic(result.message());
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
        return new IllegalArgumentException("invalid submission result");
    }
}
