package com.cherryoj.problem.application;

import static com.cherryoj.contract.AuthoringLimits.*;
import static com.cherryoj.problem.application.AuthoringInput.*;

import com.cherryoj.contract.States.ApplyMode;
import com.cherryoj.contract.States.BuildMode;
import com.cherryoj.contract.States.ComparisonStatus;
import com.cherryoj.contract.States.JobError;
import com.cherryoj.contract.States.JobKind;
import com.cherryoj.contract.States.JobStage;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.error.FailureKind;
import com.cherryoj.id.UuidV7;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.TestDataDtos.TestData;
import com.cherryoj.problem.config.AuthoringProperties;
import com.cherryoj.problem.domain.Sha256;
import com.cherryoj.problem.persistence.AdminProblemMapper;
import com.cherryoj.problem.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problem.persistence.AuthoringMapper;
import com.cherryoj.problem.persistence.AuthoringMapper.Job;
import com.cherryoj.problem.persistence.AuthoringMapper.Summary;
import com.cherryoj.problem.storage.TestDataMetadata;
import com.cherryoj.problem.storage.TestDataStore.Info;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.io.ByteArrayInputStream;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
public class AuthoringService {
    public record JobSummary(
            String id,
            JobKind kind,
            JobStatus status,
            JobStage stage,
            long rowVersion,
            int attempt,
            Instant createdAt,
            Instant updatedAt,
            Instant appliedAt,
            @JsonInclude(JsonInclude.Include.NON_NULL) String mode) {
        static JobSummary from(Summary summary) {
            return new JobSummary(
                    summary.id(),
                    summary.kind(),
                    summary.status(),
                    summary.stage(),
                    summary.rowVersion(),
                    summary.attempt(),
                    utc(summary.createdAt()),
                    utc(summary.updatedAt()),
                    utc(summary.appliedAt()),
                    summary.jobMode());
        }

        private static Instant utc(LocalDateTime date) {
            return date == null ? null : date.toInstant(ZoneOffset.UTC);
        }
    }

    public record Capabilities(boolean build, boolean ai) {}

    public record JobList(List<JobSummary> items, Capabilities capabilities) {}

    public record JobDetail(
            JobSummary job,
            JsonNode buildResult,
            JsonNode proposal,
            JobError errorCode,
            boolean reportAvailable,
            @JsonInclude(JsonInclude.Include.NON_NULL) String appliedTestDataDigest) {}

    public record Candidate(String testDataDigest, List<String> names, int ordinal, String input, String output) {}

    private record Review(PackageComparison comparison, Candidate candidate) {}

    private static ApplyMode applyMode(JsonNode body) {
        if (!body.has("mode")) return ApplyMode.REPLACE;
        return parseEnum(ApplyMode.class, requiredText(body, "mode", 32), "应用方式只能是 APPEND、REPLACE 或 UPDATE_OUTPUTS。");
    }

    public interface Notifications {
        void queued(String job, int attempt, LocalDateTime due);

        void settled(String job, int attempt);
    }

    private final java.util.Optional<Notifications> notifications;
    private final AuthoringMapper jobs;
    private final AdminProblemMapper problems;
    private final AuthoringInput inputs;
    private final AuthoringProperties settings;
    private final ProblemPackageService packages;
    private final ProblemAuditWriter audit;
    private final TestDataService testData;
    private final ObjectMapper json;
    private final UuidV7 ids;
    private final Clock clock;
    private final TransactionTemplate transactions;

    AuthoringService(
            AuthoringMapper jobs,
            AdminProblemMapper problems,
            AuthoringInput inputs,
            AuthoringProperties settings,
            ProblemPackageService packages,
            ProblemAuditWriter audit,
            TestDataService testData,
            ObjectMapper json,
            UuidV7 ids,
            Clock clock,
            PlatformTransactionManager manager,
            java.util.Optional<Notifications> notifications) {
        this.notifications = notifications;
        this.jobs = jobs;
        this.problems = problems;
        this.inputs = inputs;
        this.settings = settings;
        this.packages = packages;
        this.audit = audit;
        this.testData = testData;
        this.json = json;
        this.ids = ids;
        this.clock = clock;
        transactions = new TransactionTemplate(manager);
    }

    public JobList list(String problemId) {
        problem(problemId, false);
        return new JobList(jobs.list(problemId).stream().map(JobSummary::from).toList(), capabilities());
    }

    public List<JobSummary> builds(String problemId, int offset, int limit) {
        if (offset < 0 || limit < 1 || limit > 50) throw new IllegalArgumentException("Invalid build range");
        return jobs.builds(problemId, offset, limit).stream()
                .map(JobSummary::from)
                .toList();
    }

    public long draftVersion(String id) {
        var row = problem(id, false);
        requireDraft(row, row.rowVersion());
        return row.rowVersion();
    }

    public Capabilities capabilities() {
        return new Capabilities(settings.buildEnabled(), settings.modelEnabled());
    }

    public record Backlog(JobKind kind, JobStatus status, JobStage stage, long total, Instant oldestCreatedAt) {}

    public List<Backlog> backlog() {
        return jobs.pendingCounts().stream()
                .map(row -> new Backlog(
                        row.kind(),
                        row.status(),
                        row.stage(),
                        row.total(),
                        row.oldest().toInstant(ZoneOffset.UTC)))
                .toList();
    }

    public Map<JobStatus, Long> pendingCounts() {
        var counts = new java.util.EnumMap<JobStatus, Long>(JobStatus.class);
        for (var row : jobs.pendingCounts()) counts.merge(row.status(), row.total(), Long::sum);
        return counts;
    }

    /** 等待条件只需要状态，不加载源码、报告和验证快照。 */
    public JobStatus conditionStatus(String problemId, String id, JobKind kind) {
        return jobs.conditionStatus(problemId, id, kind);
    }

    public JobDetail get(String problemId, String id) {
        return detail(require(jobs.get(problemId, id)));
    }

    public String report(String problemId, String id) {
        require(jobs.get(problemId, id));
        String report = jobs.report(problemId, id);
        if (report == null) throw unavailable("当前尝试的报告暂不可用。");
        return report;
    }

    public JobDetail create(String problemId, JsonNode body, String actor) {
        return create(problemId, body, actor, null);
    }

    /** 提前校验并绑定构建参数、语言驱动、前缀与数据版本。这里只返回摘要，不入队。 */
    public String reviewBuild(String problemId, JsonNode body) {
        return transactions.execute(tx -> {
            var draft = problem(problemId, true);
            requireDraft(draft, integer(body, "rowVersion", 0, Long.MAX_VALUE));
            requireEnabled(JobKind.BUILD);
            return inputs.build(body, inputs.snapshot(draft)).requestDigest();
        });
    }

    public JobDetail create(String problemId, JsonNode body, String actor, String reviewedBuild) {
        String kindText = requiredText(body, "kind", 8);
        long rowVersion = integer(body, "rowVersion", 0, Long.MAX_VALUE);
        return transactions.execute(tx -> {
            jobs.lockQueue();
            var draft = problem(problemId, true);
            requireDraft(draft, rowVersion);
            var snapshot = inputs.snapshot(draft);
            var kind = parseEnum(JobKind.class, kindText, "任务类型无效。");
            var request = switch (kind) {
                case BUILD -> inputs.build(body, snapshot);
                case VERIFY -> throw invalid("请从测试数据验证入口创建任务。");
                case PROPOSAL -> inputs.proposal(body, snapshot, id -> previousProposal(problemId, id));
            };
            String requestDigest = request.requestDigest();
            if (reviewedBuild != null && (kind != JobKind.BUILD || !reviewedBuild.equals(requestDigest)))
                throw inputChanged();
            String existing = jobs.existing(problemId, requestDigest);
            if (existing != null) return get(problemId, existing);
            requireEnabled(kind);
            requireQueueCapacity();
            return enqueue(draft, actor, request, requestDigest, false);
        });
    }

    public JobDetail rebuild(String problemId, long rowVersion, String idempotencyKey, String actor) {
        String requestDigest = Sha256.hex("PACKAGE_REBUILD\n" + actor + "\n" + identifier(idempotencyKey));
        return transactions.execute(tx -> {
            jobs.lockQueue();
            var draft = problem(problemId, true);
            String existing = jobs.existing(problemId, requestDigest);
            if (existing != null) {
                var job = require(jobs.get(problemId, existing));
                if (job.rowVersion() != rowVersion) throw conflict("IDEMPOTENCY_CONFLICT", "此重试标识用于另一行版本。");
                return detail(job);
            }
            requireDraft(draft, rowVersion);
            var materials = packages.buildMaterials(draft);
            var runner = PackageBuildInput.runner(materials, inputs, json);
            if (json.writeValueAsBytes(runner).length > MAX_JOB_BYTES) throw tooLarge();
            requireEnabled(JobKind.BUILD);
            requireQueueCapacity();
            var baseline = testData.baseline(draft, false);
            var frozen = json.createObjectNode();
            frozen.set("runner", runner);
            frozen.put("baselineDigest", baseline == null ? null : baseline.digest());
            String environment = PackageBuildEnvironment.fingerprint(settings, runner);
            if (environment == null) throw unavailable("无法读取构建器或所需语言的工具链清单。");
            frozen.put("environmentDigest", environment);
            var request = new Frozen(JobKind.BUILD, packageSnapshot(draft, materials), json.writeValueAsString(frozen));
            return enqueue(draft, actor, request, requestDigest, true);
        });
    }

    private JobDetail enqueue(
            ProblemRow draft, String actor, Frozen request, String requestDigest, boolean fromPackage) {
        return get(draft.id(), register(draft, actor, request, requestDigest, fromPackage));
    }

    boolean queueEnabled() {
        return notifications.isPresent();
    }

    String enqueueVerification(ProblemRow problem, String actor, String requestId, String snapshot, String payload) {
        requireQueueCapacity();
        return register(problem, actor, new Frozen(JobKind.VERIFY, snapshot, payload), requestId, false);
    }

    private String register(ProblemRow draft, String actor, Frozen request, String requestDigest, boolean fromPackage) {
        String id = ids.next().toString();
        jobs.insert(
                id,
                draft.id(),
                requestDigest,
                request.snapshotDigest(),
                draft.rowVersion(),
                request.kind(),
                request.json(),
                DatabaseTime.utcMicros(clock));
        notifications.ifPresent(n -> n.queued(id, 1, DatabaseTime.utcMicros(clock)));
        String kind = request.kind().name();
        audit.append(
                draft.id(),
                actor,
                "AUTHORING_JOB_CREATED",
                fromPackage
                        ? Map.of("jobId", id, "kind", kind, "source", "PACKAGE")
                        : Map.of("jobId", id, "kind", kind));
        return id;
    }

    public PackageComparison comparison(String problemId, String id) {
        return review(problemId, id, null, 0).comparison();
    }

    public Candidate candidate(String problemId, String id, String digest, int ordinal) {
        if (!TestDataMetadata.validDigest(digest) || ordinal < 1 || ordinal > MAX_BUILD_CASES)
            throw new ProblemApiException(FailureKind.MALFORMED, "INVALID_QUERY", "候选指纹或测试点序号无效。");
        var candidate = review(problemId, id, digest, ordinal).candidate();
        if (candidate == null) throw inputChanged();
        return candidate;
    }

    // 成功入库、比对、逐组查看和应用共用同一组冻结任务与归档检查。
    private Review review(String problemId, String id, String requestedDigest, int ordinal) {
        return review(problemId, id, requestedDigest, ordinal, null);
    }

    List<String> verificationCandidate(
            String problemId,
            String id,
            String digest,
            java.util.function.Consumer<com.cherryoj.problem.storage.TestDataStore.Prepared> reader) {
        var result = review(problemId, id, digest, 0, reader);
        if (result.comparison().status() == ComparisonStatus.STALE) throw inputChanged();
        return result.candidate().names();
    }

    private Review review(
            String problemId,
            String id,
            String requestedDigest,
            int ordinal,
            java.util.function.Consumer<com.cherryoj.problem.storage.TestDataStore.Prepared> reader) {
        return transactions.execute(tx -> {
            var draft = problem(problemId, true);
            var job = require(jobs.lock(problemId, id));
            if (!job.hasResult(JobKind.BUILD)) {
                throw conflict("RESOURCE_STATE_CONFLICT", "成功完成的构建才能比对测试数据。");
            }
            var frozen = json.readTree(job.inputJson());
            var expectedArtifact = AuthoringArtifact.from(frozen, json.readTree(job.resultJson()));
            String actual = expectedArtifact.digest();
            if (requestedDigest != null && !actual.equals(requestedDigest))
                throw conflict("AUTHORING_ARTIFACT_CHANGED", "产物与审核指纹不一致。");
            String expected = frozen.path("baselineDigest").stringValue(null);
            var stale = new Review(new PackageComparison(ComparisonStatus.STALE, expected, actual, List.of()), null);
            if (draft.visibility() != Visibility.PRIVATE
                    || draft.status() != ProblemStatus.ACTIVE
                    || draft.rowVersion() != job.rowVersion()
                    || !materialsMatch(draft, job, frozen)) {
                return stale;
            }
            var baseline = testData.baseline(draft, true);
            if (!baselineMatches(frozen, baseline)) return stale;
            var artifact = jobs.archive(problemId, id);
            if (artifact == null || artifact.archive() == null) {
                throw conflict("AUTHORING_COMPARISON_UNAVAILABLE", "当前任务的产物已不可读取，请重新构建。");
            }
            return testData.inspectArtifact(
                    problemId,
                    new ByteArrayInputStream(artifact.archive()),
                    expectedArtifact,
                    ordinal,
                    (prepared, preview) -> {
                        if (!PackageBuildEnvironment.matches(settings, frozen)) return stale;
                        var comparison = PackageComparison.between(baseline, prepared.info());
                        if (reader != null) {
                            reader.accept(prepared);
                            return new Review(
                                    comparison, new Candidate(actual, expectedArtifact.order(), 0, null, null));
                        }
                        if (requestedDigest == null) return new Review(comparison, null);
                        if (preview == null)
                            throw new ProblemApiException(FailureKind.MALFORMED, "INVALID_QUERY", "测试点序号超出候选范围。");
                        return new Review(
                                comparison,
                                new Candidate(
                                        actual, expectedArtifact.order(), ordinal, preview.input(), preview.output()));
                    });
        });
    }

    private static boolean baselineMatches(JsonNode frozen, Info baseline) {
        return !frozen.has("runner")
                || Objects.equals(
                        frozen.path("baselineDigest").stringValue(null), baseline == null ? null : baseline.digest());
    }

    private String packageSnapshot(ProblemRow row, JsonNode materials) {
        return Sha256.hex(row.rowVersion() + "\n" + row.testDataLocation() + "\n" + digestJson(json, materials));
    }

    public JobDetail retry(String problemId, String id, String actor) {
        return transactions.execute(tx -> {
            jobs.lockQueue();
            var draft = problem(problemId, true);
            var job = require(jobs.lock(problemId, id));
            requireSnapshot(draft, job);
            if (job.status() == JobStatus.QUEUED || job.status() == JobStatus.RUNNING) return detail(job);
            requireEnabled(job.kind());
            if (job.attempt() >= 5 || (job.status() != JobStatus.FAILED && job.status() != JobStatus.CANCELLED)) {
                throw conflict("RESOURCE_STATE_CONFLICT", "当前任务不可重试。");
            }
            requireQueueCapacity();
            if (jobs.retry(id, DatabaseTime.utcMicros(clock)) != 1)
                throw conflict("RESOURCE_STATE_CONFLICT", "任务状态已变化。");
            notifications.ifPresent(n -> n.queued(id, job.attempt() + 1, DatabaseTime.utcMicros(clock)));
            audit.append(problemId, actor, "AUTHORING_JOB_RETRIED", Map.of("jobId", id, "attempt", job.attempt() + 1));
            return get(problemId, id);
        });
    }

    public JobDetail cancel(String problemId, String id, String actor) {
        return transactions.execute(tx -> {
            if (notifications.isPresent()) jobs.lockQueue();
            // 与物理删除沿用同一锁序。
            problem(problemId, true);
            var job = require(jobs.lock(problemId, id));
            if (job.status() == JobStatus.CANCELLED) return detail(job);
            if (jobs.cancel(id, DatabaseTime.utcMicros(clock)) != 1)
                throw conflict("RESOURCE_STATE_CONFLICT", "当前任务不可取消。");
            notifications.ifPresent(n -> {
                jobs.release(id, job.attempt());
                n.settled(id, job.attempt());
            });
            audit.append(problemId, actor, "AUTHORING_JOB_CANCELLED", Map.of("jobId", id, "attempt", job.attempt()));
            return get(problemId, id);
        });
    }

    public TestData apply(String problemId, String id, JsonNode body, String actor) {
        return apply(problemId, id, body, actor, () -> {});
    }

    public TestData apply(String problemId, String id, JsonNode body, String actor, Runnable guard) {
        fields(body, "rowVersion", "testDataDigest", "mode");
        ApplyMode mode = applyMode(body);
        long rowVersion = integer(body, "rowVersion", 0, Long.MAX_VALUE);
        String digest = requiredText(body, "testDataDigest", 64);
        if (!TestDataMetadata.validDigest(digest)) throw invalid("产物指纹格式无效。");
        var job = require(jobs.get(problemId, id));
        var expectedArtifact = checkArtifact(job, digest, rowVersion);
        if (job.appliedJson() != null) return json.readValue(job.appliedJson(), TestData.class);
        if (mode == ApplyMode.UPDATE_OUTPUTS && !BuildMode.ANSWERS_ONLY.name().equals(job.jobMode())) {
            throw invalid("只有用标程生成答案的任务可以仅更新输出。");
        }
        var artifact = jobs.archive(problemId, id);
        byte[] archive = artifact == null ? null : artifact.archive();
        if (archive == null) {
            var current = require(jobs.get(problemId, id));
            if (current.appliedJson() != null) return json.readValue(current.appliedJson(), TestData.class);
            throw unavailable("验题产物暂不可用。");
        }
        return testData.applyAuthoring(
                problemId,
                new ByteArrayInputStream(archive),
                actor,
                expectedArtifact,
                mode,
                draft -> {
                    guard.run();
                    var current = require(jobs.lock(problemId, id));
                    if (!expectedArtifact.equals(checkArtifact(current, digest, rowVersion)))
                        throw AuthoringArtifact.changed();
                    if (current.appliedJson() != null) return json.readValue(current.appliedJson(), TestData.class);
                    requireDraft(draft, current.rowVersion());
                    var frozen = json.readTree(current.inputJson());
                    if (!materialsMatch(draft, current, frozen)) throw inputChanged();
                    var baseline = testData.baseline(draft, true);
                    if (!baselineMatches(frozen, baseline)) {
                        throw conflict("TEST_DATA_CHANGED", "审核时的测试数据已变化，请重新构建。");
                    }
                    if (!PackageBuildEnvironment.matches(settings, frozen)) throw inputChanged();
                    return null;
                },
                result -> {
                    if (jobs.applied(id, json.writeValueAsString(result), DatabaseTime.utcMicros(clock)) != 1) {
                        throw conflict("RESOURCE_STATE_CONFLICT", "任务应用状态已变化。");
                    }
                    audit.append(
                            problemId,
                            actor,
                            "AUTHORING_ARTIFACT_APPLIED",
                            Map.of(
                                    "jobId",
                                    id,
                                    "mode",
                                    mode.name(),
                                    "digest",
                                    digest,
                                    "appliedDigest",
                                    result.digest()));
                });
    }

    private AuthoringArtifact checkArtifact(Job job, String expectedDigest, long rowVersion) {
        if (!job.hasResult(JobKind.BUILD)) {
            throw conflict("RESOURCE_STATE_CONFLICT", "只有成功完成的构建可以应用。");
        }
        if (job.rowVersion() != rowVersion) throw conflict("ROW_VERSION_CONFLICT", "题目已更新，请重新验题。");
        var artifact = AuthoringArtifact.from(json.readTree(job.inputJson()), json.readTree(job.resultJson()));
        if (!expectedDigest.equals(artifact.digest())) throw AuthoringArtifact.changed();
        return artifact;
    }

    private void requireSnapshot(ProblemRow draft, Job job) {
        requireDraft(draft, job.rowVersion());
        var frozen = json.readTree(job.inputJson());
        if (!materialsMatch(draft, job, frozen) || !PackageBuildEnvironment.matches(settings, frozen))
            throw inputChanged();
    }

    private static ProblemApiException inputChanged() {
        return conflict("AUTHORING_INPUT_CHANGED", "题目材料、当前数据或构建环境已变化，请重新构建。");
    }

    private boolean materialsMatch(ProblemRow draft, Job job, JsonNode frozen) {
        if (!frozen.has("runner")) return inputs.snapshot(draft).digest().equals(job.snapshotDigest());
        return packageSnapshot(draft, packages.buildMaterials(draft)).equals(job.snapshotDigest());
    }

    private static void requireDraft(ProblemRow draft, long rowVersion) {
        if (draft.status() != ProblemStatus.ACTIVE || draft.visibility() != Visibility.PRIVATE) {
            throw conflict("RESOURCE_STATE_CONFLICT", "只有在用的私有题目可以出题。");
        }
        if (draft.rowVersion() != rowVersion) throw conflict("ROW_VERSION_CONFLICT", "题目已更新，请刷新后重试。");
    }

    private JsonNode previousProposal(String problemId, String id) {
        var previous = require(jobs.get(problemId, id));
        if (!previous.hasResult(JobKind.PROPOSAL)) {
            throw conflict("RESOURCE_STATE_CONFLICT", "请选择同题已生成的 AI 提案。");
        }
        return json.readTree(previous.resultJson());
    }

    private void requireEnabled(JobKind kind) {
        if (kind == JobKind.BUILD && !settings.buildEnabled()) throw unavailable("当前部署尚未启用验题执行器。");
        if (kind == JobKind.PROPOSAL && !settings.modelEnabled()) throw unavailable("当前部署尚未启用 AI 出题。");
    }

    private void requireQueueCapacity() {
        if (jobs.queuedCount() >= 16) {
            throw new ProblemApiException(FailureKind.BUSY, "AUTHORING_QUEUE_FULL", "待执行任务已满，请稍后再试。");
        }
    }

    boolean candidateCurrent(ProblemRow row, String jobId, String digest) {
        var job = jobs.get(row.id(), jobId);
        if (job == null
                || !job.hasResult(JobKind.BUILD)
                || job.appliedAt() != null
                || job.rowVersion() != row.rowVersion()) return false;
        var input = json.readTree(job.inputJson());
        return (!input.has("runner")
                        || Objects.equals(input.path("baselineDigest").stringValue(null), digest))
                && materialsMatch(row, job, input)
                && PackageBuildEnvironment.matches(settings, input);
    }

    ProblemRow problem(String id, boolean lock) {
        var row = lock ? problems.findProblemForUpdate(id) : problems.findProblem(id);
        if (row == null) throw new ProblemApiException(FailureKind.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        return row;
    }

    private static Job require(Job job) {
        if (job == null || job.kind() == JobKind.VERIFY)
            throw new ProblemApiException(FailureKind.NOT_FOUND, "AUTHORING_JOB_NOT_FOUND", "找不到这道题的出题任务。");
        return job;
    }

    private JobDetail detail(Job job) {
        JsonNode result = job.resultJson() == null ? null : json.readTree(job.resultJson());
        boolean build = job.kind() == JobKind.BUILD;
        return new JobDetail(
                JobSummary.from(job.summary()),
                build ? result : null,
                build ? null : result,
                job.errorCode(),
                job.reportAvailable(),
                job.appliedJson() == null
                        ? null
                        : json.readValue(job.appliedJson(), TestData.class).digest());
    }

    private static ProblemApiException conflict(String code, String detail) {
        return new ProblemApiException(FailureKind.CONFLICT, code, detail);
    }

    private static ProblemApiException unavailable(String detail) {
        return new ProblemApiException(FailureKind.UNAVAILABLE, "AUTHORING_UNAVAILABLE", detail);
    }
}
