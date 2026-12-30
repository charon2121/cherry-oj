package com.cherryoj.problem.application;

import static com.cherryoj.problem.application.AuthoringInput.*;

import com.cherryoj.contract.States.*;
import com.cherryoj.contract.judging.VerificationCounts;
import com.cherryoj.contract.judging.VerificationTrial;
import com.cherryoj.contract.judging.VerificationTrial.Point;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.domain.Sha256;
import com.cherryoj.problem.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problem.persistence.AuthoringMapper;
import com.cherryoj.problem.persistence.VerificationMapper;
import com.cherryoj.problem.storage.TestDataMetadata;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 锁内冻结程序和数据选择。领取任务后才执行，不修改正式数据或限制。 */
@Service
public class VerificationService {
    public record Program(VerificationKind kind, int version, String source, Instant updatedAt) {}

    public record Run(
            String id,
            VerificationKind kind,
            Integer version,
            VerificationTarget target,
            String candidateJobId,
            String testDataDigest,
            JobStatus status,
            VerificationCounts counts,
            boolean stale,
            String reason,
            Instant createdAt) {}

    public record Overview(boolean enabled, List<Program> programs, List<Run> runs) {}

    public record Report(Run run, String source, List<Point> points) {}

    public record Review(
            VerificationKind kind,
            VerificationTarget target,
            Integer version,
            int total,
            String testDataDigest,
            long rowVersion,
            String fingerprint) {}

    record Binding(
            VerificationKind kind,
            Integer version,
            VerificationTarget target,
            String candidateJobId,
            String testDataDigest,
            int total,
            boolean bot) {}

    record Frozen(Binding binding, String source, List<String> names, List<VerificationTrial> examples) {}

    record Result(VerificationCounts counts, String reason, List<Point> points) {}

    /** 同一份概览可能包含同一候选的多次验证，只核对一次构建基线。 */
    private record CurrentData(String digest, Map<String, Boolean> candidates) {}

    private final AuthoringService authoring;
    private final AuthoringMapper jobs;
    private final VerificationMapper programs;
    private final ProblemAuditWriter audit;
    private final TestDataService data;
    private final ObjectMapper json;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final boolean sandbox;

    VerificationService(
            AuthoringService authoring,
            AuthoringMapper jobs,
            VerificationMapper programs,
            ProblemAuditWriter audit,
            TestDataService data,
            ObjectMapper json,
            PlatformTransactionManager manager,
            Clock clock,
            @Value("${cherry.agent.sandbox-enabled:false}") boolean sandbox) {
        this.authoring = authoring;
        this.jobs = jobs;
        this.programs = programs;
        this.audit = audit;
        this.data = data;
        this.json = json;
        this.tx = new TransactionTemplate(manager);
        this.clock = clock;
        this.sandbox = sandbox;
    }

    public boolean enabled() {
        return sandbox && authoring.queueEnabled();
    }

    public Program save(String id, VerificationKind kind, JsonNode body, String actor) {
        fields(body, "version", "source");
        int version = (int) integer(body, "version", 0, Integer.MAX_VALUE - 1);
        String source = VerificationRequest.source(body);
        return tx.execute(status -> {
            active(id, false);
            var current = catalog(id).get(kind);
            if (version != (current == null ? 0 : current.version())) throw changed();
            if (current != null && source.equals(current.source())) return current;
            var now = DatabaseTime.utcMicros(clock);
            programs.save(id, kind, version + 1, source, now);
            audit.append(id, actor, "VERIFICATION_PROGRAM_SAVED", Map.of("kind", kind, "version", version + 1));
            return new Program(kind, version + 1, source, now.toInstant(ZoneOffset.UTC));
        });
    }

    public Overview overview(String id) {
        return overview(id, 0, 50);
    }

    public List<Program> savedPrograms(String id) {
        return List.copyOf(catalog(id).values());
    }

    public Overview overview(String id, int offset, int limit) {
        if (offset < 0 || limit < 1 || limit > 50) throw new IllegalArgumentException("Invalid history range");
        return tx.execute(status -> {
            var row = authoring.problem(id, false);
            var catalog = catalog(id);
            var current = baseline(row);
            var runs = programs.recent(id, offset, limit).stream()
                    .map(r -> summary(
                            r.id(),
                            r.status(),
                            r.rowVersion(),
                            r.createdAt(),
                            json.readValue(r.binding(), Binding.class),
                            r.counts() == null ? null : json.readValue(r.counts(), VerificationCounts.class),
                            r.reason(),
                            row,
                            current,
                            catalog))
                    .toList();
            return new Overview(enabled(), List.copyOf(catalog.values()), runs);
        });
    }

    public Report report(String id, String runId) {
        return tx.execute(status -> {
            var job = jobs.get(id, runId);
            if (job == null || job.kind() != JobKind.VERIFY)
                throw new ProblemApiException(FailureKind.NOT_FOUND, "AUTHORING_JOB_NOT_FOUND", "找不到这次数据验证。");
            var row = authoring.problem(id, false);
            var input = json.readValue(job.inputJson(), Frozen.class);
            var result = job.resultJson() == null ? null : json.readValue(job.resultJson(), Result.class);
            var run = summary(
                    job.id(),
                    job.status(),
                    job.rowVersion(),
                    job.createdAt(),
                    input.binding(),
                    result == null ? null : result.counts(),
                    result == null ? null : result.reason(),
                    row,
                    baseline(row),
                    catalog(id));
            return new Report(run, input.source(), result == null ? List.of() : result.points());
        });
    }

    public Run start(String id, JsonNode body, String actor) {
        return enqueue(
                id,
                VerificationRequest.uuid(body, "clientRequestId"),
                VerificationRequest.parse(body, false),
                actor,
                null);
    }

    public Review reviewBot(String id, JsonNode body) {
        var request = VerificationRequest.parse(body, true);
        return tx.execute(status -> {
            var row = active(id, true);
            return review(row, freeze(row, request));
        });
    }

    public Run startBot(String id, String actionId, JsonNode body, String actor, String fingerprint) {
        return enqueue(id, actionId, VerificationRequest.parse(body, true), actor, Objects.requireNonNull(fingerprint));
    }

    private Review review(ProblemRow row, Frozen input) {
        var b = input.binding();
        String fingerprint = Sha256.hex(row.id() + "\n" + row.rowVersion() + "\n" + json.writeValueAsString(input));
        return new Review(
                b.kind(), b.target(), b.version(), b.total(), b.testDataDigest(), row.rowVersion(), fingerprint);
    }

    private Run enqueue(String id, String requestId, VerificationRequest request, String actor, String reviewed) {
        String key = Sha256.hex("VERIFY\n" + actor + "\n" + requestId);
        String snapshot = Sha256.hex(json.writeValueAsString(request) + "\n" + reviewed);
        return tx.execute(status -> {
            jobs.lockQueue();
            var row = active(id, request.bot());
            var previous = jobs.existing(id, key);
            if (previous != null) {
                if (!snapshot.equals(jobs.get(id, previous).snapshotDigest())) throw changed();
                return report(id, previous).run();
            }
            var input = freeze(row, request);
            if (reviewed != null && !reviewed.equals(review(row, input).fingerprint())) throw changed();
            var jobId = authoring.enqueueVerification(row, actor, key, snapshot, json.writeValueAsString(input));
            return report(id, jobId).run();
        });
    }

    private Frozen freeze(ProblemRow row, VerificationRequest request) {
        if (!enabled())
            throw new ProblemApiException(FailureKind.UNAVAILABLE, "AUTHORING_UNAVAILABLE", "数据验证需要受信的隔离沙箱和任务队列。");
        String source = request.source();
        if (request.version() != null) {
            var program = catalog(row.id()).get(request.kind());
            if (program == null || program.version() != request.version()) throw changed();
            source = program.source();
        }
        String digest;
        VerificationTarget target;
        List<String> all;
        if (!request.examples().isEmpty()) {
            target = VerificationTarget.EXAMPLES;
            digest = Sha256.hex(json.writeValueAsString(request.examples()));
            all = request.examples().stream().map(VerificationTrial::name).toList();
        } else if (request.candidateJobId() != null) {
            var job = jobs.get(row.id(), request.candidateJobId());
            if (job == null || !job.hasResult(JobKind.BUILD) || job.appliedAt() != null) throw changed();
            target = VerificationTarget.CANDIDATE;
            digest = json.readTree(job.resultJson()).path("testDataDigest").stringValue("");
            all = authoring.verificationCandidate(row.id(), job.id(), digest, prepared -> {});
        } else {
            target = VerificationTarget.CURRENT;
            var info = data.baseline(row, false);
            if (info == null) throw changed();
            digest = info.digest();
            all = info.testcases().stream()
                    .map(TestDataMetadata.TestcaseEntry::name)
                    .toList();
        }
        if (request.testDataDigest() != null && !digest.equals(request.testDataDigest())) throw changed();
        Set<String> wanted = Set.copyOf(request.names());
        List<String> names =
                wanted.isEmpty() ? all : all.stream().filter(wanted::contains).toList();
        if (names.isEmpty() || !wanted.isEmpty() && names.size() != wanted.size()) throw changed();
        return new Frozen(
                new Binding(
                        request.kind(),
                        request.version(),
                        target,
                        request.candidateJobId(),
                        digest,
                        names.size(),
                        request.bot()),
                source,
                names,
                request.examples());
    }

    private Run summary(
            String id,
            JobStatus status,
            long version,
            LocalDateTime created,
            Binding b,
            VerificationCounts counts,
            String reason,
            ProblemRow row,
            CurrentData current,
            Map<VerificationKind, Program> catalog) {
        var program = catalog.get(b.kind());
        boolean stale = row.status() != ProblemStatus.ACTIVE
                || b.version() != null && (program == null || program.version() != b.version())
                || switch (b.target()) {
                    case CURRENT -> current == null || !b.testDataDigest().equals(current.digest());
                    case EXAMPLES -> false;
                    case CANDIDATE ->
                        current == null
                                || row.visibility() != Visibility.PRIVATE
                                || row.rowVersion() != version
                                || !current.candidates()
                                        .computeIfAbsent(
                                                b.candidateJobId(),
                                                job -> authoring.candidateCurrent(row, job, current.digest()));
                };
        if (counts == null) {
            boolean terminal = status != JobStatus.QUEUED && status != JobStatus.RUNNING;
            counts = new VerificationCounts(b.total(), 0, 0, terminal ? b.total() : 0, 0);
            if (terminal) reason = "验证中断，未取得完整回执。";
        }
        return new Run(
                id,
                b.kind(),
                b.version(),
                b.target(),
                b.candidateJobId(),
                b.testDataDigest(),
                status,
                counts,
                stale,
                reason,
                created.toInstant(ZoneOffset.UTC));
    }

    private Map<VerificationKind, Program> catalog(String id) {
        var catalog = new EnumMap<VerificationKind, Program>(VerificationKind.class);
        for (var p : programs.programs(id))
            catalog.put(
                    p.kind(),
                    new Program(p.kind(), p.version(), p.source(), p.updatedAt().toInstant(ZoneOffset.UTC)));
        return catalog;
    }

    private CurrentData baseline(ProblemRow row) {
        try {
            var info = data.baseline(row, false);
            return new CurrentData(info == null ? null : info.digest(), new HashMap<>());
        } catch (ProblemApiException failure) {
            // 历史报告不依赖当前目录可用。无法读取清单时不能沿用当时结论，亦不能当作尚未上传。
            return switch (failure.code()) {
                case "TEST_DATA_NOT_FOUND",
                        "TEST_DATA_FILE_NOT_FOUND",
                        "TEST_DATA_CHANGED",
                        "TEST_DATA_STORAGE_UNAVAILABLE" -> null;
                default -> throw failure;
            };
        }
    }

    private ProblemRow active(String id, boolean bot) {
        var row = authoring.problem(id, true);
        if (row.status() != ProblemStatus.ACTIVE || bot && row.visibility() != Visibility.PRIVATE)
            throw new ProblemApiException(
                    FailureKind.CONFLICT, "RESOURCE_STATE_CONFLICT", bot ? "只能验证在用的私有题。" : "请先恢复已归档题目。");
        return row;
    }

    static ProblemApiException changed() {
        return new ProblemApiException(FailureKind.CONFLICT, "AUTHORING_INPUT_CHANGED", "验证程序、题目或数据已变化，请刷新后重试。");
    }
}
