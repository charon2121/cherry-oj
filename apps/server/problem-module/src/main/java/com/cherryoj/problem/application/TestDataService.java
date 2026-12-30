package com.cherryoj.problem.application;

import com.cherryoj.contract.States.ApplyMode;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.contract.judging.JudgingDtos;
import com.cherryoj.contract.judging.ProblemTestData;
import com.cherryoj.error.FailureKind;
import com.cherryoj.id.UuidV7;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.api.TestDataDtos;
import com.cherryoj.problem.api.TestDataDtos.TestData;
import com.cherryoj.problem.config.TestDataStorageProperties;
import com.cherryoj.problem.integration.judging.JudgingClient;
import com.cherryoj.problem.persistence.AdminProblemMapper;
import com.cherryoj.problem.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.problem.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problem.persistence.AdminProblemRows.RetiredData;
import com.cherryoj.problem.storage.TestDataMetadata.TestcaseEntry;
import com.cherryoj.problem.storage.TestDataStore;
import com.cherryoj.problem.storage.TestDataStore.AssetException;
import com.cherryoj.problem.storage.TestDataStore.Info;
import com.cherryoj.problem.storage.TestDataStore.OpenFile;
import com.cherryoj.problem.storage.TestDataStore.Prepared;
import java.io.InputStream;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.InputStreamSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 题目的测试数据：上传 ZIP 或在线保存时按协议（docs/protocols/testdata.md）写成目录，数据库只记目录的地址。
 * 数据的指纹、测试点数和文件清单都从地址下的 testdata.json 读，不在数据库里再存一份。
 */
@Service
public class TestDataService {

    private static final Logger LOG = LoggerFactory.getLogger(TestDataService.class);

    /** 先校验大小、题目和数据基线，确认可写后再打开 ZIP。 */
    public record ZipUpload(long sizeBytes, InputStreamSource content) {}

    public sealed interface UploadConfirmation {
        String baseDigest();
    }

    /** null 基线对象表示由出题任务核对快照，digest 为 null 则必须仍未导入数据。 */
    private record Baseline(String digest, boolean replaceIdentical) {}

    /** 首次导入显式指定空基线，与未发送确认头区分。 */
    public record PrivateBaseline(String baseDigest) implements UploadConfirmation {}

    public record DraftCases(long rowVersion, String digest, List<String> names) {}

    public record ReuseLimits(String baseDigest, List<String> calibrationIds, String traceparent)
            implements UploadConfirmation {}

    private final JudgingClient judging;
    private final LimitWrites writes;
    private final AdminProblemMapper problems;
    private final TestDataStore store;
    private final UuidV7 ids;
    private final Clock clock;
    private final ProblemAuditWriter audit;
    private final TransactionTemplate transactions;
    private final TestDataStorageProperties storageProperties;

    public TestDataService(
            AdminProblemMapper problems,
            TestDataStore store,
            UuidV7 ids,
            Clock clock,
            ProblemAuditWriter audit,
            TestDataStorageProperties storageProperties,
            PlatformTransactionManager transactionManager,
            JudgingClient judging,
            LimitWrites writes) {
        this.judging = judging;
        this.writes = writes;
        this.problems = problems;
        this.store = store;
        this.ids = ids;
        this.clock = clock;
        this.audit = audit;
        this.storageProperties = storageProperties;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public TestData get(String problemId) {
        ProblemRow problem = requireProblem(problemId, false);
        return TestData.from(describe(problem), problem.testDataUpdatedAt());
    }

    public OpenFile getFile(String problemId, String fileName, String digest) {
        var problem = requireProblem(problemId, false);
        var current = describeIfPresent(problem);
        requireDigest(digest, current);
        return access(() -> store.openFile(problemId, problem.testDataLocation(), current, fileName));
    }

    public TestData edit(String problemId, TestDataDtos.EditTestDataRequest request, String actorUserId) {
        return edit(problemId, request, actorUserId, null);
    }

    public TestData edit(
            String problemId, TestDataDtos.EditTestDataRequest request, String actorUserId, ReuseLimits reuse) {
        var problem = requireProblem(problemId, false);
        requireActive(problem);
        return save(problem, prepareEdits(problem, request), actorUserId, reuse, request.baseDigest(), false);
    }

    /** 只从与本次决策匹配的清单读取有序名称，不打开输入、输出文件。 */
    public DraftCases draftCases(String problemId) {
        var problem = requireProblem(problemId, false);
        requireDraft(problem);
        var current = describeIfPresent(problem);
        if (current == null) return new DraftCases(problem.rowVersion(), null, List.of());
        return new DraftCases(
                problem.rowVersion(),
                current.digest(),
                current.testcases().stream().map(TestcaseEntry::name).toList());
    }

    /** 助手的授权同时绑定题面和数据。复制文件放在事务外，提交时在同一行锁内复核两者。 */
    public TestData editDraft(
            String problemId, long rowVersion, TestDataDtos.EditTestDataRequest request, String actorUserId) {
        return editDraft(problemId, rowVersion, request, actorUserId, () -> {});
    }

    public TestData editDraft(
            String problemId,
            long rowVersion,
            TestDataDtos.EditTestDataRequest request,
            String actorUserId,
            Runnable guard) {
        var problem = requireProblem(problemId, false);
        requireDraft(problem);
        if (problem.rowVersion() != rowVersion) throw changed();
        try (var prepared = prepareEdits(problem, request)) {
            return commitPrepared(
                    prepared,
                    actorUserId,
                    null,
                    new Baseline(request.baseDigest(), false),
                    locked -> {
                        guard.run();
                        requireDraft(locked);
                        if (locked.rowVersion() != rowVersion) throw changed();
                        return null;
                    },
                    result -> {});
        }
    }

    private static void requireDraft(ProblemRow problem) {
        requireActive(problem);
        if (problem.visibility() != Visibility.PRIVATE) throw state("只能维护在用私有题的测试数据。");
    }

    private Prepared prepareEdits(ProblemRow problem, TestDataDtos.EditTestDataRequest request) {
        var original = describeIfPresent(problem);
        requireDigest(request.baseDigest(), original);
        return access(
                () -> store.prepareEdits(problem.id(), problem.testDataLocation(), original, request.testcases()));
    }

    private Info describeIfPresent(ProblemRow problem) {
        if (problem.testDataLocation() == null) return null;
        return access(() -> store.describe(problem.id(), problem.testDataLocation()));
    }

    private static void requireDigest(String expected, Info current) {
        if (!Objects.equals(expected, current == null ? null : current.digest())) {
            throw new ProblemApiException(FailureKind.CONFLICT, "TEST_DATA_CHANGED", "测试数据已更新，请重新加载后再编辑。");
        }
    }

    /** ZIP 在事务外准备。题目行锁串行化目录交付与发布，提交事务才让新地址生效。 */
    public TestData upload(String problemId, ZipUpload file, String actorUserId, UploadConfirmation confirmation) {
        if (file == null || file.sizeBytes() <= 0) {
            throw new ProblemApiException(FailureKind.INVALID, "TEST_DATA_EMPTY", "测试数据 ZIP 不能为空。");
        }
        if (file.sizeBytes() > storageProperties.maxArchiveSize().toBytes()) {
            throw new ProblemApiException(
                    FailureKind.TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    "ZIP 超过 " + TestDataStorageProperties.readable(storageProperties.maxArchiveSize()) + " 的上传上限。");
        }
        var problem = requireProblem(problemId, false);
        requireActive(problem);

        boolean privateProblem = problem.visibility() == Visibility.PRIVATE;
        if (privateProblem && confirmation == null) {
            throw new ProblemApiException(
                    FailureKind.MALFORMED, "VALIDATION_FAILED", "私有题导入 ZIP 需要提供原测试数据指纹，首次导入请传 NONE。");
        }
        if (privateProblem != (confirmation instanceof PrivateBaseline)) throw changed();
        String baseDigest = confirmation == null ? null : confirmation.baseDigest();
        if (privateProblem) requireDigest(baseDigest, describeIfPresent(problem));
        try (InputStream source = file.content().getInputStream()) {
            return save(
                    problem,
                    access(() -> store.prepare(problemId, source)),
                    actorUserId,
                    confirmation instanceof ReuseLimits reuse ? reuse : null,
                    baseDigest,
                    true);
        } catch (java.io.IOException error) {
            throw new ProblemApiException(FailureKind.UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "测试数据暂时无法保存。");
        }
    }

    private TestData save(
            ProblemRow original, Prepared prepared, String actor, ReuseLimits reuse, String baseDigest, boolean zip) {
        try (prepared) {
            if (original.visibility() == Visibility.PRIVATE) {
                if (reuse != null) throw changed();
                return publishLocal(original, prepared, actor, new Baseline(baseDigest, zip));
            }
            String issue = prepared.info().executionProblem();
            if (issue != null) throw ProblemReadinessChecks.state(issue);
            Info current = describe(original);
            if (reuse != null) requireDigest(reuse.baseDigest(), current);
            if (prepared.info().digest().equals(current.digest())) {
                // ZIP 可能是在恢复丢失或损坏的原文件。逐字节校验放在行锁外。
                boolean repair = zip && needsRepair(original, current);
                return publishLocal(original, prepared, actor, new Baseline(current.digest(), repair));
            }
            if (reuse == null) throw changed();
            return publishWithLimits(original, prepared, actor, reuse);
        }
    }

    private TestData publishLocal(ProblemRow original, Prepared prepared, String actor, Baseline baseline) {
        return commitPrepared(
                prepared,
                actor,
                null,
                baseline,
                locked -> {
                    if (locked.visibility() != original.visibility()
                            || (original.visibility() == Visibility.PUBLIC && !locked.equals(original)))
                        throw changed();
                    return null;
                },
                result -> {});
    }

    // 新组只为候选指纹准备。限制准备完成前，题目行仍指向完整的旧数据与限制组。
    private TestData publishWithLimits(ProblemRow original, Prepared prepared, String actor, ReuseLimits reuse) {
        String id = original.id();
        try (var lease = writes.claim(id)) {
            if (!original.equals(requireProblem(id, false))) throw changed();
            var languages = problems.findLanguages(id);
            var next = prepared.info();
            String limitSetId = ids.next().toString();
            judging.prepareLimits(
                    new JudgingDtos.PrepareLimitsRequest(
                            id,
                            limitSetId,
                            original.limitSetId(),
                            reuse.baseDigest(),
                            next.digest(),
                            next.testcaseCount(),
                            next.maxTestcaseIoBytes(),
                            languages.stream().map(LanguageRow::languageId).toList(),
                            reuse.calibrationIds()),
                    actor,
                    reuse.traceparent());
            return commitPrepared(
                    prepared,
                    actor,
                    limitSetId,
                    new Baseline(reuse.baseDigest(), true),
                    locked -> {
                        lease.verify();
                        if (!locked.equals(original) || !languages.equals(problems.findLanguages(id))) throw changed();
                        return null;
                    },
                    result -> {});
        }
    }

    private static ProblemApiException changed() {
        return new ProblemApiException(FailureKind.CONFLICT, "TEST_DATA_CHANGED", "请刷新题目并核对当前测试数据和运行限制后重试。");
    }

    TestData applyAuthoring(
            String problemId,
            InputStream archive,
            String actorUserId,
            AuthoringArtifact artifact,
            ApplyMode mode,
            Function<ProblemRow, TestData> verify,
            Consumer<TestData> record) {
        var problem = mode == ApplyMode.REPLACE ? null : requireProblem(problemId, false);
        var original = problem == null ? null : describeIfPresent(problem);
        return inspectArtifact(problemId, archive, artifact, 0, (candidate, ignored) -> {
            if (mode == ApplyMode.REPLACE || (mode == ApplyMode.APPEND && original == null)) {
                return commitPrepared(candidate, actorUserId, null, null, verify, record);
            }
            // 合并可能需要复制大文件，在事务外完成。发布时再锁题目、核对任务快照和本次复制的基线。
            try (var combined = mode == ApplyMode.UPDATE_OUTPUTS
                    ? store.prepareOutputUpdate(problem.testDataLocation(), original, candidate)
                    : store.prepareAppend(problem.testDataLocation(), original, candidate)) {
                return commitPrepared(
                        combined, actorUserId, null, new Baseline(original.digest(), true), verify, record);
            } catch (AssetException error) {
                // 并发请求可能已应用同一候选，先查回执和快照，不能把重放误报为合并冲突。
                var replay = transactions.execute(tx -> verify.apply(requireProblem(problemId, true)));
                if (replay != null) return replay;
                throw TestDataProblems.from(error);
            }
        });
    }

    <T> T inspectArtifact(
            String problemId,
            InputStream archive,
            AuthoringArtifact artifact,
            int ordinal,
            BiFunction<Prepared, AuthoringArtifact.Preview, T> inspect) {
        try (var prepared = store.prepareArchive(problemId, archive, artifact.order())) {
            return inspect.apply(prepared, artifact.verify(store, prepared, ordinal));
        } catch (AssetException error) {
            if (error.kind() == TestDataStore.Kind.STORAGE_UNAVAILABLE) throw TestDataProblems.from(error);
            throw AuthoringArtifact.changed();
        }
    }

    /** 文件恢复、人工改动或损坏均不能只凭清单上的指纹判为已复现。 */
    Info baseline(ProblemRow row, boolean verifyBytes) {
        var info = describeIfPresent(row);
        if (info != null && verifyBytes) verifyFiles(row, info);
        return info;
    }

    private boolean needsRepair(ProblemRow row, Info current) {
        try {
            verifyFiles(row, current);
            return false;
        } catch (ProblemApiException error) {
            // 此时当前清单和 ZIP 各自已校验且指纹相同。即使原文件读不到，也只允许交付相同的一份。
            if (!"TEST_DATA_CHANGED".equals(error.code()) && !"TEST_DATA_STORAGE_UNAVAILABLE".equals(error.code()))
                throw error;
            LOG.warn("testdata.upload.repair_needed problemId={} code={}", row.id(), error.code());
            return true;
        }
    }

    private void verifyFiles(ProblemRow row, Info info) {
        try {
            store.verifyFiles(row.id(), row.testDataLocation(), info);
        } catch (AssetException error) {
            throw TestDataProblems.from(error);
        }
    }

    @FunctionalInterface
    private interface StoreCall<T> {
        T run() throws AssetException;
    }

    private static <T> T access(StoreCall<T> operation) {
        try {
            return operation.run();
        } catch (AssetException error) {
            throw TestDataProblems.from(error);
        }
    }

    private TestData commitPrepared(
            Prepared prepared,
            String actorUserId,
            String newLimitSetId,
            Baseline baseline,
            Function<ProblemRow, TestData> verify,
            Consumer<TestData> record) {
        String problemId = prepared.problemId();
        String auditId = ids.next().toString();
        try {
            return transactions.execute(status -> {
                var problem = requireProblem(problemId, true);
                var replay = verify.apply(problem);
                if (replay != null) return replay;
                // 核对基线与保留旧地址使用锁内同一份清单。先查重放回执，已应用的任务无需重新读取旧文件。
                var old = baseline != null || problem.publishedAt() != null ? describeIfPresent(problem) : null;
                boolean unchanged =
                        old != null && old.digest().equals(prepared.info().digest());
                if (baseline != null) {
                    requireDigest(baseline.digest(), old);
                    if (unchanged && !baseline.replaceIdentical())
                        return TestData.from(old, problem.testDataUpdatedAt());
                }
                requireActive(problem);
                // 曾公开的题目转私有后也可能仍有未完成的提交，保留旧指纹到目录的映射。
                if (problem.publishedAt() != null && old != null && !unchanged) {
                    problems.retainTestData(new RetiredData(
                            problem.id(), old.digest(), problem.testDataLocation(), problem.limitSetId()));
                }
                String location = access(() -> store.seal(prepared));
                LocalDateTime now = DatabaseTime.utcMicros(clock);
                String group = newLimitSetId == null ? problem.limitSetId() : newLimitSetId;
                if (problems.updateTestData(problemId, location, group, now) != 1) {
                    throw state("题目状态已改变。");
                }
                audit.append(
                        auditId,
                        problemId,
                        actorUserId,
                        "TEST_DATA_UPLOADED",
                        now,
                        Map.of(
                                "digest", prepared.info().digest(),
                                "testcaseCount", prepared.info().testcaseCount(),
                                "totalBytes", prepared.info().totalBytes()));
                var result = TestData.from(prepared.info(), now);
                record.accept(result);
                return result;
            });
        } catch (RuntimeException error) {
            if (error instanceof ProblemApiException problem) throw problem;
            // 连接在提交时断开，MySQL 可能已经完成事务。审计和当前地址同事务写入。
            var committedAt = committedUploadAt(auditId);
            if (committedAt != null) return TestData.from(prepared.info(), committedAt);
            throw new ProblemApiException(FailureKind.UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "测试数据暂时无法保存。");
        }
    }

    public ProblemTestData forJudging(String problemId) {
        return forJudging(problemId, null);
    }

    /** 新提交读取当前配对。已冻结指纹的判题与重试只接受对应目录，不回退到新数据。 */
    public ProblemTestData forJudging(String problemId, String digest) {
        ProblemRow row = requireProblem(problemId, false);
        // 相同内容可能再次发布；当前地址优先，不能返回第一次发布时的旧限制组。
        ProblemApiException unavailable;
        try {
            Info current = describe(row);
            if (digest == null || digest.equals(current.digest())) {
                return judgingData(row.testDataLocation(), current, row.limitSetId());
            }
            unavailable = missingData();
        } catch (ProblemApiException failure) {
            if (digest == null) throw failure;
            unavailable = failure;
        }
        RetiredData retired = problems.findRetiredTestData(problemId, digest);
        if (retired == null) throw unavailable;
        var info = access(() -> store.describe(row.id(), retired.location()));
        if (!digest.equals(info.digest())) throw missingData();
        return judgingData(retired.location(), info, retired.limitSetId());
    }

    private static ProblemApiException missingData() {
        return new ProblemApiException(FailureKind.NOT_FOUND, "TEST_DATA_NOT_FOUND", "找不到指定指纹的测试数据。");
    }

    private static ProblemTestData judgingData(String location, Info info, String limitSetId) {
        return new ProblemTestData(
                location,
                info.digest(),
                info.testcaseCount(),
                info.totalBytes(),
                info.maxTestcaseIoBytes(),
                limitSetId);
    }

    private Info describe(ProblemRow problem) {
        var info = describeIfPresent(problem);
        if (info == null) {
            throw new ProblemApiException(FailureKind.NOT_FOUND, "TEST_DATA_NOT_FOUND", "题目还没有测试数据。");
        }
        return info;
    }

    private ProblemRow requireProblem(String problemId, boolean forUpdate) {
        ProblemRow row = forUpdate ? problems.findProblemForUpdate(problemId) : problems.findProblem(problemId);
        if (row == null) throw new ProblemApiException(FailureKind.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        return row;
    }

    private static void requireActive(ProblemRow problem) {
        if (problem.status() != ProblemStatus.ACTIVE) throw state("归档题目不能修改测试数据。");
    }

    private LocalDateTime committedUploadAt(String auditId) {
        try {
            return problems.findTestDataUploadAt(auditId);
        } catch (RuntimeException error) {
            LOG.warn("testdata.upload.outcome_unknown auditId={}", auditId);
            return null;
        }
    }

    private static ProblemApiException state(String message) {
        return new ProblemApiException(FailureKind.CONFLICT, "RESOURCE_STATE_CONFLICT", message);
    }
}
