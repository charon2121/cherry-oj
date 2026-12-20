package com.cherryoj.problemservice.application;

import static com.cherryoj.problemservice.application.AuthoringInput.*;

import com.cherryoj.persistence.UuidV7;
import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemStatus;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.api.TestDataDtos.TestData;
import com.cherryoj.problemservice.config.AuthoringProperties;
import com.cherryoj.problemservice.domain.Sha256;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problemservice.persistence.AuthoringMapper;
import com.cherryoj.problemservice.persistence.AuthoringMapper.Job;
import com.cherryoj.problemservice.persistence.AuthoringMapper.Summary;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.io.ByteArrayInputStream;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.StreamSupport;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
public class AuthoringService {
    public record JobSummary(
            String id,
            String kind,
            String status,
            String stage,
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
            String errorCode,
            boolean reportAvailable,
            @JsonInclude(JsonInclude.Include.NON_NULL) String appliedTestDataDigest) {}

    public record Candidate(String testDataDigest, List<String> names, int ordinal, String input, String output) {}

    private record Review(PackageComparison comparison, Candidate candidate) {}

    public enum ApplyMode {
        APPEND,
        REPLACE,
        UPDATE_OUTPUTS;

        static ApplyMode from(JsonNode body) {
            if (!body.has("mode")) return REPLACE;
            try {
                return valueOf(requiredText(body, "mode", 32));
            } catch (IllegalArgumentException error) {
                throw invalid("应用方式只能是 APPEND、REPLACE 或 UPDATE_OUTPUTS。");
            }
        }
    }

    record Outcome(String status, String stage, String data, String error, String report, byte[] archive) {
        static Outcome failure(String code) {
            return new Outcome("FAILED", null, null, code, null, null);
        }
    }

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
            PlatformTransactionManager manager) {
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
        return new JobList(
                jobs.list(problemId).stream().map(JobSummary::from).toList(),
                new Capabilities(settings.buildEnabled(), settings.modelEnabled()));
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
        String kind = requiredText(body, "kind", 8);
        long rowVersion = integer(body, "rowVersion", 0, Long.MAX_VALUE);
        return transactions.execute(tx -> {
            jobs.lockQueue();
            var draft = problem(problemId, true);
            requireDraft(draft, rowVersion);
            var snapshot = inputs.snapshot(draft);
            var request = switch (kind) {
                case "BUILD" -> inputs.build(body, snapshot);
                case "PROPOSAL" -> inputs.proposal(body, snapshot, id -> previousProposal(problemId, id));
                default -> throw invalid("任务类型无效。");
            };
            String requestDigest = Sha256.hex(request.kind() + "\n" + request.snapshotDigest() + "\n" + request.json());
            String existing = jobs.existing(problemId, requestDigest);
            if (existing != null) return get(problemId, existing);

            requireEnabled(kind);
            requireQueueCapacity();
            String id = ids.next().toString();
            jobs.insert(
                    id,
                    problemId,
                    requestDigest,
                    request.snapshotDigest(),
                    rowVersion,
                    kind,
                    request.json(),
                    DatabaseTime.utcMicros(clock));
            audit.append(problemId, actor, "AUTHORING_JOB_CREATED", Map.of("jobId", id, "kind", kind));
            return get(problemId, id);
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
            var materials = packages.buildMaterials(problemId);
            var runner = PackageBuildInput.runner(materials, inputs, json);
            if (json.writeValueAsBytes(runner).length > MAX_JOB_BYTES) throw tooLarge();
            requireEnabled("BUILD");
            requireQueueCapacity();
            var baseline = testData.baseline(draft, false);
            var frozen = json.createObjectNode();
            frozen.set("runner", runner);
            frozen.put("baselineDigest", baseline == null ? null : baseline.digest());
            String environment = PackageBuildEnvironment.fingerprint(settings, runner);
            if (environment == null) throw unavailable("无法读取构建器或所需语言的工具链清单。");
            frozen.put("environmentDigest", environment);
            String id = ids.next().toString();
            jobs.insert(
                    id,
                    problemId,
                    requestDigest,
                    packageSnapshot(draft, materials),
                    rowVersion,
                    "BUILD",
                    json.writeValueAsString(frozen),
                    DatabaseTime.utcMicros(clock));
            audit.append(
                    problemId,
                    actor,
                    "AUTHORING_JOB_CREATED",
                    Map.of("jobId", id, "kind", "BUILD", "source", "PACKAGE"));
            return get(problemId, id);
        });
    }

    public PackageComparison comparison(String problemId, String id) {
        return review(problemId, id, null, 0).comparison();
    }

    public Candidate candidate(String problemId, String id, String digest, int ordinal) {
        if (!digest.matches("[a-f0-9]{64}") || ordinal < 1 || ordinal > 64)
            throw new ProblemApiException(HttpStatus.BAD_REQUEST, "INVALID_QUERY", "候选指纹或测试点序号无效。");
        var candidate = review(problemId, id, digest, ordinal).candidate();
        if (candidate == null) throw inputChanged();
        return candidate;
    }

    // 比对与逐组查看共享快照和产物校验。未请求单组预览时无需读取文件原文。
    private Review review(String problemId, String id, String requestedDigest, int ordinal) {
        return transactions.execute(tx -> {
            var draft = problem(problemId, true);
            var job = require(jobs.lock(problemId, id));
            if (!"BUILD".equals(job.kind()) || !"SUCCEEDED".equals(job.status()) || job.resultJson() == null) {
                throw conflict("RESOURCE_STATE_CONFLICT", "成功完成的构建才能比对测试数据。");
            }
            String actual =
                    json.readTree(job.resultJson()).path("testDataDigest").asString();
            if (requestedDigest != null && !actual.equals(requestedDigest))
                throw conflict("AUTHORING_ARTIFACT_CHANGED", "产物与审核指纹不一致。");
            var frozen = json.readTree(job.inputJson());
            String expected = frozen.path("baselineDigest").stringValue(null);
            var stale = new Review(new PackageComparison("STALE", expected, actual, List.of()), null);
            if (draft.visibility() != Visibility.PRIVATE
                    || draft.status() != ProblemStatus.ACTIVE
                    || draft.rowVersion() != job.rowVersion()
                    || !materialsMatch(draft, job, frozen)) {
                return stale;
            }
            var baseline = testData.baseline(draft, true);
            if (frozen.has("runner") && !Objects.equals(expected, baseline == null ? null : baseline.digest())) {
                return stale;
            }
            var artifact = jobs.archive(problemId, id);
            if (artifact == null || artifact.archive() == null) {
                throw conflict("AUTHORING_COMPARISON_UNAVAILABLE", "当前任务的产物已不可读取，请重新构建。");
            }
            return testData.inspectArtifact(
                    problemId, new ByteArrayInputStream(artifact.archive()), order(frozen), actual, prepared -> {
                        if (!environmentMatches(frozen)) return stale;
                        var info = prepared.info();
                        var comparison = PackageComparison.between(baseline, info);
                        if (requestedDigest == null) return new Review(comparison, null);
                        if (ordinal > info.testcaseCount())
                            throw new ProblemApiException(HttpStatus.BAD_REQUEST, "INVALID_QUERY", "测试点序号超出候选范围。");
                        var names = info.testcases().stream()
                                .map(item -> item.name())
                                .toList();
                        String name = names.get(ordinal - 1);
                        return new Review(
                                comparison,
                                new Candidate(
                                        actual,
                                        names,
                                        ordinal,
                                        testData.readCandidateFile(prepared, name + ".in"),
                                        testData.readCandidateFile(prepared, name + ".out")));
                    });
        });
    }

    private String packageSnapshot(ProblemRow row, JsonNode materials) {
        return Sha256.hex(row.rowVersion() + "\n" + row.testDataLocation() + "\n" + digestJson(json, materials));
    }

    private static List<String> order(JsonNode frozen) {
        if (!frozen.has("runner")
                && !AuthoringInput.ANSWERS_ONLY.equals(frozen.path("mode").stringValue(null))) return null;
        var runner = frozen.has("runner") ? frozen.path("runner") : frozen;
        return StreamSupport.stream(runner.path("cases").spliterator(), false)
                .map(item -> item.path("name").asString())
                .toList();
    }

    public JobDetail retry(String problemId, String id, String actor) {
        return transactions.execute(tx -> {
            jobs.lockQueue();
            var draft = problem(problemId, true);
            var job = require(jobs.lock(problemId, id));
            requireSnapshot(draft, job);
            if (job.status().equals("QUEUED") || job.status().equals("RUNNING")) return detail(job);
            requireEnabled(job.kind());
            if (job.attempt() == 5
                    || !(job.status().equals("FAILED") || job.status().equals("CANCELLED"))) {
                throw conflict("RESOURCE_STATE_CONFLICT", "当前任务不可重试。");
            }
            requireQueueCapacity();
            if (jobs.retry(id, DatabaseTime.utcMicros(clock)) != 1)
                throw conflict("RESOURCE_STATE_CONFLICT", "任务状态已变化。");
            audit.append(problemId, actor, "AUTHORING_JOB_RETRIED", Map.of("jobId", id, "attempt", job.attempt() + 1));
            return get(problemId, id);
        });
    }

    public JobDetail cancel(String problemId, String id, String actor) {
        return transactions.execute(tx -> {
            // 与物理删除沿用同一锁序。
            problem(problemId, true);
            var job = require(jobs.lock(problemId, id));
            if (job.status().equals("CANCELLED")) return detail(job);
            if (jobs.cancel(id, DatabaseTime.utcMicros(clock)) != 1)
                throw conflict("RESOURCE_STATE_CONFLICT", "当前任务不可取消。");
            audit.append(problemId, actor, "AUTHORING_JOB_CANCELLED", Map.of("jobId", id, "attempt", job.attempt()));
            return get(problemId, id);
        });
    }

    public TestData apply(String problemId, String id, JsonNode body, String actor) {
        fields(body, "rowVersion", "testDataDigest", "mode");
        ApplyMode mode = ApplyMode.from(body);
        long rowVersion = integer(body, "rowVersion", 0, Long.MAX_VALUE);
        String digest = requiredText(body, "testDataDigest", 64);
        if (!digest.matches("[a-f0-9]{64}")) throw invalid("产物指纹格式无效。");
        var job = require(jobs.get(problemId, id));
        checkArtifact(job, digest, rowVersion);
        if (job.appliedJson() != null) return json.readValue(job.appliedJson(), TestData.class);
        if (mode == ApplyMode.UPDATE_OUTPUTS && !ANSWERS_ONLY.equals(job.jobMode())) {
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
                digest,
                order(json.readTree(job.inputJson())),
                mode,
                draft -> {
                    var current = require(jobs.lock(problemId, id));
                    checkArtifact(current, digest, rowVersion);
                    if (current.appliedJson() != null) return json.readValue(current.appliedJson(), TestData.class);
                    requireDraft(draft, current.rowVersion());
                    var frozen = json.readTree(current.inputJson());
                    if (!materialsMatch(draft, current, frozen)) throw inputChanged();
                    var baseline = testData.baseline(draft, true);
                    if (frozen.has("runner")
                            && !Objects.equals(
                                    frozen.path("baselineDigest").stringValue(null),
                                    baseline == null ? null : baseline.digest())) {
                        throw conflict("TEST_DATA_CHANGED", "审核时的测试数据已变化，请重新构建。");
                    }
                    if (!environmentMatches(frozen)) throw inputChanged();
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

    Job claim() {
        return transactions.execute(tx -> {
            var lease = jobs.lockQueue();
            var now = DatabaseTime.utcMicros(clock);
            if (lease.jobId() != null) {
                if (lease.leaseUntil().isAfter(now)) return null;
                jobs.finish(
                        lease.jobId(), lease.attempt(), "FAILED", null, null, "AUTHORING_INTERRUPTED", null, null, now);
                jobs.release(lease.jobId(), lease.attempt());
            }
            var job = jobs.next();
            if (job == null) return null;
            jobs.lease(job.id(), job.attempt(), now.plusMinutes(12));
            if (jobs.start(job.id(), job.attempt(), job.kind().equals("BUILD") ? "INPUT" : "MODEL", now) != 1) {
                throw new IllegalStateException("Authoring attempt could not start");
            }
            return job;
        });
    }

    boolean running(Job job) {
        return jobs.running(job.id(), job.attempt());
    }

    void progress(Job job, String stage) {
        jobs.progress(job.id(), job.attempt(), stage, DatabaseTime.utcMicros(clock));
    }

    void finish(Job job, Outcome outcome) {
        transactions.executeWithoutResult(tx -> {
            jobs.lockQueue();
            jobs.finish(
                    job.id(),
                    job.attempt(),
                    outcome.status(),
                    outcome.stage(),
                    outcome.data(),
                    outcome.error(),
                    outcome.report(),
                    outcome.archive(),
                    DatabaseTime.utcMicros(clock));
            jobs.release(job.id(), job.attempt());
        });
    }

    private void checkArtifact(Job job, String expectedDigest, long rowVersion) {
        if (!job.kind().equals("BUILD") || !job.status().equals("SUCCEEDED") || job.resultJson() == null) {
            throw conflict("RESOURCE_STATE_CONFLICT", "只有成功完成的构建可以应用。");
        }
        if (job.rowVersion() != rowVersion) throw conflict("ROW_VERSION_CONFLICT", "题目已更新，请重新验题。");
        if (!expectedDigest.equals(
                json.readTree(job.resultJson()).path("testDataDigest").asString())) {
            throw conflict("AUTHORING_ARTIFACT_CHANGED", "产物与审核指纹不一致。");
        }
    }

    private void requireSnapshot(ProblemRow draft, Job job) {
        requireDraft(draft, job.rowVersion());
        var frozen = json.readTree(job.inputJson());
        if (!materialsMatch(draft, job, frozen) || !environmentMatches(frozen)) throw inputChanged();
    }

    private static ProblemApiException inputChanged() {
        return conflict("AUTHORING_INPUT_CHANGED", "题目材料、当前数据或构建环境已变化，请重新构建。");
    }

    private boolean materialsMatch(ProblemRow draft, Job job, JsonNode frozen) {
        if (!frozen.has("runner")) return inputs.snapshot(draft).digest().equals(job.snapshotDigest());
        return packageSnapshot(draft, packages.buildMaterials(draft.id())).equals(job.snapshotDigest());
    }

    private boolean environmentMatches(JsonNode frozen) {
        return !frozen.has("runner")
                || Objects.equals(
                        frozen.path("environmentDigest").stringValue(null),
                        PackageBuildEnvironment.fingerprint(settings, frozen.path("runner")));
    }

    private static void requireDraft(ProblemRow draft, long rowVersion) {
        if (draft.status() != ProblemStatus.ACTIVE || draft.visibility() != Visibility.PRIVATE) {
            throw conflict("RESOURCE_STATE_CONFLICT", "只有在用的私有题目可以出题。");
        }
        if (draft.rowVersion() != rowVersion) throw conflict("ROW_VERSION_CONFLICT", "题目已更新，请刷新后重试。");
    }

    private JsonNode previousProposal(String problemId, String id) {
        var previous = require(jobs.get(problemId, id));
        if (!previous.kind().equals("PROPOSAL")
                || !previous.status().equals("SUCCEEDED")
                || previous.resultJson() == null) {
            throw conflict("RESOURCE_STATE_CONFLICT", "请选择同题已生成的 AI 提案。");
        }
        return json.readTree(previous.resultJson());
    }

    private void requireEnabled(String kind) {
        if (kind.equals("BUILD") ? !settings.buildEnabled() : !settings.modelEnabled()) {
            throw unavailable(kind.equals("BUILD") ? "当前部署尚未启用验题执行器。" : "当前部署尚未启用 AI 出题。");
        }
    }

    private void requireQueueCapacity() {
        if (jobs.queuedCount() >= 16) {
            throw new ProblemApiException(HttpStatus.TOO_MANY_REQUESTS, "AUTHORING_QUEUE_FULL", "待执行任务已满，请稍后再试。");
        }
    }

    private ProblemRow problem(String id, boolean lock) {
        var row = lock ? problems.findProblemForUpdate(id) : problems.findProblem(id);
        if (row == null) throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        return row;
    }

    private static Job require(Job job) {
        if (job == null) throw new ProblemApiException(HttpStatus.NOT_FOUND, "AUTHORING_JOB_NOT_FOUND", "找不到这道题的出题任务。");
        return job;
    }

    private JobDetail detail(Job job) {
        JsonNode result = job.resultJson() == null ? null : json.readTree(job.resultJson());
        boolean build = job.kind().equals("BUILD");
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
        return new ProblemApiException(HttpStatus.CONFLICT, code, detail);
    }

    private static ProblemApiException unavailable(String detail) {
        return new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "AUTHORING_UNAVAILABLE", detail);
    }
}
