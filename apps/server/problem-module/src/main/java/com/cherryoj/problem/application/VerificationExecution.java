package com.cherryoj.problem.application;

import static com.cherryoj.contract.States.VerificationVerdict.*;
import static com.cherryoj.problem.application.VerificationService.*;

import com.cherryoj.contract.AuthoringLimits;
import com.cherryoj.contract.States.*;
import com.cherryoj.contract.judging.VerificationCounts;
import com.cherryoj.contract.judging.VerificationTrial;
import com.cherryoj.contract.judging.VerificationTrial.Point;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.domain.Sha256;
import com.cherryoj.problem.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problem.persistence.AuthoringMapper.Job;
import com.cherryoj.problem.storage.TestDataMetadata.FileEntry;
import com.cherryoj.problem.storage.TestDataStore;
import com.cherryoj.text.Utf8;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
record VerificationExecution(
        VerificationService verification,
        AuthoringService authoring,
        TestDataService data,
        TestDataStore store,
        Optional<VerificationRunner> runner,
        ObjectMapper json) {
    // 一次最多 16 组。通常按 2 MiB 原文切批，给 JSON 转义留余量。大文件单独交由网关核对编码后长度。
    private static final int BATCH_BYTES = 2 << 20;
    private static final Duration DEADLINE = Duration.ofMinutes(10);

    AuthoringExecutor.Outcome execute(Job job, BooleanSupplier running) {
        var input = json.readValue(job.inputJson(), Frozen.class);
        var points = new ArrayList<Point>();
        long deadline = System.nanoTime() + DEADLINE.toNanos();
        String reason = null;
        try {
            if (!verification.enabled() || runner.isEmpty()) {
                reason = "未启用受信隔离执行器。";
            } else if (verification.report(job.problemId(), job.id()).run().stale()
                    || input.binding().bot()
                            && authoring.problem(job.problemId(), false).visibility() != Visibility.PRIVATE) {
                reason = "程序或数据已变化，请重新验证。";
            } else {
                var load = loader(job.problemId(), input);
                var batch = new ArrayList<VerificationTrial>();
                long size = 0;
                for (var name : input.names()) {
                    var test = load.apply(name);
                    long bytes = test == null ? 0 : Utf8.length(test.input()) + Utf8.length(test.expected());
                    if (!batch.isEmpty() && (test == null || batch.size() >= 16 || size + bytes > BATCH_BYTES)) {
                        reason = dispatch(job, input, running, deadline, batch, points);
                        if (reason != null) break;
                        batch.clear();
                        size = 0;
                    }
                    if (test == null) {
                        points.add(Point.skipped(name, "超出单次验证的执行容量。"));
                    } else {
                        batch.add(test);
                        size += bytes;
                    }
                }
                if (reason == null && !batch.isEmpty()) reason = dispatch(job, input, running, deadline, batch, points);
            }
        } catch (ProblemApiException failure) {
            reason = "数据发生变化或文件无法读取，请核对后重新运行。";
        }
        while (points.size() < input.names().size())
            points.add(Point.skipped(input.names().get(points.size()), reason));
        var result = summarize(points, reason);
        String payload = json.writeValueAsString(result);
        return result.counts().successful()
                ? AuthoringExecutor.Outcome.success(payload, null, null)
                : new AuthoringExecutor.Outcome(JobStatus.FAILED, JobStage.VALIDATOR, payload, null, null, null);
    }

    private String dispatch(
            Job job,
            Frozen input,
            BooleanSupplier running,
            long deadline,
            List<VerificationTrial> batch,
            List<Point> points) {
        var remaining = Duration.ofNanos(deadline - System.nanoTime());
        if (remaining.isNegative() || !running.getAsBoolean()) return "运行窗口已结束。";
        var result = runner.orElseThrow()
                .run(job.problemId(), input.binding().kind(), input.source(), List.copyOf(batch), remaining);
        points.addAll(result.points());
        return result.stopReason();
    }

    static Result summarize(List<Point> points, String reason) {
        int passed = 0;
        int skipped = 0;
        int unknown = 0;
        for (var point : points) {
            switch (point.verdict()) {
                case PASSED -> passed++;
                case SKIPPED, COMPILE_ERROR -> skipped++;
                case NODE_ERROR -> unknown++;
                default -> {}
            }
        }
        int total = points.size();
        var counts = new VerificationCounts(total, total - skipped - unknown, passed, unknown, skipped);
        return new Result(counts, reason, List.copyOf(points));
    }

    private Function<String, VerificationTrial> loader(String id, Frozen frozen) {
        var binding = frozen.binding();
        return switch (binding.target()) {
            case EXAMPLES ->
                frozen.examples().stream().collect(Collectors.toMap(VerificationTrial::name, Function.identity()))::get;
            case CANDIDATE -> {
                // 只在候选暂存目录有效时读取，释放题目锁和暂存目录后再调用隔离节点。
                var cases = new HashMap<String, VerificationTrial>();
                authoring.verificationCandidate(id, binding.candidateJobId(), binding.testDataDigest(), prepared -> {
                    for (var name : frozen.names()) {
                        try {
                            cases.put(
                                    name,
                                    new VerificationTrial(
                                            name,
                                            store.readCandidateFile(
                                                    prepared, name + ".in", AuthoringLimits.MAX_TRIAL_BYTES),
                                            store.readCandidateFile(
                                                    prepared, name + ".out", AuthoringLimits.MAX_TRIAL_BYTES)));
                        } catch (TestDataStore.AssetException failure) {
                            throw AuthoringArtifact.changed();
                        }
                    }
                });
                yield cases::get;
            }
            case CURRENT -> {
                var row = authoring.problem(id, false);
                var info = data.baseline(row, false);
                if (info == null || !info.digest().equals(binding.testDataDigest())) throw changed();
                var byName =
                        info.testcases().stream().collect(Collectors.toMap(entry -> entry.name(), Function.identity()));
                yield name -> {
                    var entry = byName.get(name);
                    if (entry == null) throw changed();
                    boolean needsOutput = binding.kind() != VerificationKind.INPUT;
                    if (entry.input().sizeBytes()
                                            + (needsOutput ? entry.output().sizeBytes() : 0)
                                    > VerificationTrial.MAX_REQUEST_BYTES
                            || binding.kind() == VerificationKind.ORACLE
                                    && entry.output().sizeBytes() > TestDataStore.MAX_ANSWER_BYTES) return null;
                    return new VerificationTrial(
                            name,
                            read(row, info, name + ".in", entry.input()),
                            needsOutput ? read(row, info, name + ".out", entry.output()) : "");
                };
            }
        };
    }

    // 固定到同一份清单和不可变目录。逐文件核对大小和校验值，避免每组重新读库和解析整份清单。
    private String read(ProblemRow row, TestDataStore.Info info, String file, FileEntry entry) {
        try (var opened = store.openFile(row.id(), row.testDataLocation(), info, file)) {
            byte[] bytes = opened.content().readNBytes((int) entry.sizeBytes() + 1);
            if (bytes.length != entry.sizeBytes() || !entry.sha256().equals(Sha256.hex(bytes))) throw changed();
            return new String(bytes, StandardCharsets.UTF_8);
        } catch (IOException | TestDataStore.AssetException e) {
            throw changed();
        }
    }
}
