package com.cherryoj.problemservice.application;

import static com.cherryoj.contract.AuthoringLimits.*;

import com.cherryoj.contract.States.ApplyMode;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.identity.token.CallUser;
import com.cherryoj.persistence.UuidV7;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.api.TestDataDtos;
import com.cherryoj.problemservice.config.TestDataStorageProperties;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.ProblemRow;
import com.cherryoj.problemservice.persistence.AdminProblemRows.RetiredData;
import com.cherryoj.problemservice.storage.TestDataStore;
import com.cherryoj.problemservice.storage.TestDataStore.AssetException;
import com.cherryoj.problemservice.storage.TestDataStore.Info;
import com.cherryoj.problemservice.storage.TestDataStore.OpenFile;
import com.cherryoj.problemservice.storage.TestDataStore.Prepared;
import java.io.InputStream;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * 题目的测试数据：上传 ZIP 或在线保存时按协议（docs/protocols/testdata.md）写成目录，数据库只记目录的地址。
 * 数据的指纹、测试点数和文件清单都从地址下的 testdata.json 读，不在数据库里再存一份。
 */
@Service
public class TestDataService {

    private static final Logger LOG = LoggerFactory.getLogger(TestDataService.class);

    public sealed interface UploadConfirmation {}

    /** 首次导入显式指定空基线，与未发送确认头区分。 */
    public record PrivateBaseline(String baseDigest) implements UploadConfirmation {}

    public record ReuseLimits(String baseDigest, List<String> calibrationIds, CallUser admin, String traceparent)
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

    public TestDataDtos.TestData get(String problemId) {
        ProblemRow problem = requireProblem(problemId, false);
        return TestDataDtos.TestData.from(describe(problem), problem.testDataUpdatedAt());
    }

    public OpenFile getFile(String problemId, String fileName, String digest) {
        var problem = requireProblem(problemId, false);
        var current = describeIfPresent(problem);
        requireDigest(digest, current);
        return access(() -> store.openFile(problemId, problem.testDataLocation(), current, fileName));
    }

    public TestDataDtos.TestData edit(String problemId, TestDataDtos.EditTestDataRequest request, String actorUserId) {
        return edit(problemId, request, actorUserId, null);
    }

    public TestDataDtos.TestData edit(
            String problemId, TestDataDtos.EditTestDataRequest request, String actorUserId, ReuseLimits reuse) {
        var problem = requireProblem(problemId, false);
        requireActive(problem);
        var original = describeIfPresent(problem);
        requireDigest(request.baseDigest(), original);
        var prepared =
                access(() -> store.prepareEdits(problemId, problem.testDataLocation(), original, request.testcases()));
        return save(problem, prepared, actorUserId, reuse, request.baseDigest(), false);
    }

    private Info describeIfPresent(ProblemRow problem) {
        if (problem.testDataLocation() == null) return null;
        return access(() -> store.describe(problem.id(), problem.testDataLocation()));
    }

    private static void requireDigest(String expected, Info current) {
        if (!Objects.equals(expected, current == null ? null : current.digest())) {
            throw new ProblemApiException(HttpStatus.CONFLICT, "TEST_DATA_CHANGED", "测试数据已更新，请重新加载后再编辑。");
        }
    }

    /** ZIP 在事务外准备。题目行锁串行化目录交付与发布，提交事务才让新地址生效。 */
    public TestDataDtos.TestData upload(
            String problemId, MultipartFile file, String actorUserId, UploadConfirmation confirmation) {
        if (file == null || file.isEmpty()) {
            throw new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "TEST_DATA_EMPTY", "测试数据 ZIP 不能为空。");
        }
        if (file.getSize() > storageProperties.maxArchiveSize().toBytes()) {
            throw new ProblemApiException(
                    HttpStatus.CONTENT_TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    "ZIP 超过 " + TestDataStorageProperties.readable(storageProperties.maxArchiveSize()) + " 的上传上限。");
        }
        var problem = requireProblem(problemId, false);
        requireActive(problem);

        boolean privateProblem = problem.visibility() == Visibility.PRIVATE;
        if (privateProblem && confirmation == null) {
            throw new ProblemApiException(
                    HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "私有题导入 ZIP 需要提供原测试数据指纹，首次导入请传 NONE。");
        }
        if (privateProblem != (confirmation instanceof PrivateBaseline)) throw changed();
        String baseDigest = confirmation instanceof PrivateBaseline baseline ? baseline.baseDigest() : null;
        if (privateProblem) requireDigest(baseDigest, describeIfPresent(problem));
        try (InputStream source = file.getInputStream()) {
            return save(
                    problem,
                    access(() -> store.prepare(problemId, source)),
                    actorUserId,
                    confirmation instanceof ReuseLimits reuse ? reuse : null,
                    baseDigest,
                    true);
        } catch (java.io.IOException error) {
            throw new ProblemApiException(
                    HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "测试数据暂时无法保存。");
        }
    }

    private TestDataDtos.TestData save(
            ProblemRow original, Prepared prepared, String actor, ReuseLimits reuse, String baseDigest, boolean zip) {
        String id = original.id();
        try {
            if (original.visibility() == Visibility.PRIVATE) {
                if (reuse != null) throw changed();
                return commitPrepared(
                        id,
                        prepared,
                        actor,
                        null,
                        locked -> {
                            if (locked.visibility() != Visibility.PRIVATE) throw changed();
                            var current = describeIfPresent(locked);
                            requireDigest(baseDigest, current);
                            return !zip
                                            && current != null
                                            && prepared.info().digest().equals(current.digest())
                                    ? TestDataDtos.TestData.from(current, locked.testDataUpdatedAt())
                                    : null;
                        },
                        result -> {});
            }

            String issue = prepared.info().executionProblem();
            if (issue != null) throw ProblemReadinessChecks.state(issue);
            Info current = describe(original);
            if (reuse != null) requireDigest(reuse.baseDigest(), current);
            if (prepared.info().digest().equals(current.digest())) {
                // ZIP 是整套独立文件，清单相同也可能是在恢复丢失或损坏的原文件。逐字节校验放在行锁外。
                boolean repair = zip && needsRepair(original, current);
                return commitPrepared(
                        id,
                        prepared,
                        actor,
                        null,
                        locked -> {
                            if (!locked.equals(original)) throw changed();
                            requireDigest(current.digest(), describe(locked));
                            return repair ? null : TestDataDtos.TestData.from(current, locked.testDataUpdatedAt());
                        },
                        result -> {});
            }
            if (reuse == null) throw changed();

            // 新组只为候选指纹准备。远端完成前，题目行仍指向完整的旧数据与限制组。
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
                                current.digest(),
                                next.digest(),
                                next.testcaseCount(),
                                next.maxTestcaseIoBytes(),
                                languages.stream().map(LanguageRow::languageId).toList(),
                                reuse.calibrationIds()),
                        reuse.admin(),
                        reuse.traceparent());
                return commitPrepared(
                        id,
                        prepared,
                        actor,
                        limitSetId,
                        locked -> {
                            lease.verify();
                            if (!locked.equals(original) || !languages.equals(problems.findLanguages(id)))
                                throw changed();
                            requireDigest(current.digest(), describe(locked));
                            return null;
                        },
                        result -> {});
            }
        } finally {
            store.discard(prepared);
        }
    }

    private static ProblemApiException changed() {
        return new ProblemApiException(HttpStatus.CONFLICT, "TEST_DATA_CHANGED", "请刷新题目并核对当前测试数据和运行限制后重试。");
    }

    TestDataDtos.TestData applyAuthoring(
            String problemId,
            InputStream archive,
            String actorUserId,
            AuthoringArtifact artifact,
            ApplyMode mode,
            Function<ProblemRow, TestDataDtos.TestData> verify,
            Consumer<TestDataDtos.TestData> record) {
        var problem = mode == ApplyMode.REPLACE ? null : requireProblem(problemId, false);
        var original = problem == null ? null : describeIfPresent(problem);
        Prepared candidate = prepareArtifact(problemId, archive, artifact);
        if (mode == ApplyMode.REPLACE || (mode == ApplyMode.APPEND && original == null)) {
            return publishPrepared(problemId, candidate, actorUserId, verify, record);
        }

        // 合并可能需要复制大文件，在事务外完成。发布时再锁题目、核对任务快照和本次复制的基线。
        Prepared combined;
        try {
            combined = mode == ApplyMode.UPDATE_OUTPUTS
                    ? store.prepareOutputUpdate(problem.testDataLocation(), original, candidate)
                    : store.prepareAppend(problem.testDataLocation(), original, candidate);
        } catch (AssetException error) {
            // 并发请求可能已经应用了这份候选。先查回执和快照，不能把重放误报为合并冲突。
            var replay = transactions.execute(tx -> verify.apply(requireProblem(problemId, true)));
            if (replay != null) return replay;
            throw TestDataProblems.from(error);
        } finally {
            store.discard(candidate);
        }
        return publishPrepared(
                problemId,
                combined,
                actorUserId,
                locked -> {
                    var replay = verify.apply(locked);
                    if (replay != null) return replay;
                    requireDigest(original.digest(), describeIfPresent(locked));
                    return null;
                },
                record);
    }

    <T> T inspectArtifact(
            String problemId, InputStream archive, AuthoringArtifact artifact, Function<Prepared, T> inspect) {
        Prepared prepared = prepareArtifact(problemId, archive, artifact);
        try {
            return inspect.apply(prepared);
        } finally {
            store.discard(prepared);
        }
    }

    String readCandidateFile(Prepared prepared, String fileName) {
        return access(() -> store.readCandidateFile(prepared, fileName, MAX_TRIAL_BYTES));
    }

    private Prepared prepareArtifact(String problemId, InputStream archive, AuthoringArtifact artifact) {
        Prepared prepared = null;
        try {
            prepared = store.prepareArchive(problemId, archive, artifact.order());
            artifact.verify(store, prepared);
            return prepared;
        } catch (AssetException error) {
            if (prepared != null) store.discard(prepared);
            if (error.kind() == TestDataStore.Kind.STORAGE_UNAVAILABLE) throw TestDataProblems.from(error);
            throw AuthoringArtifact.changed();
        } catch (RuntimeException error) {
            if (prepared != null) store.discard(prepared);
            throw error;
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

    private TestDataDtos.TestData publishPrepared(
            String problemId,
            Prepared prepared,
            String actorUserId,
            Function<ProblemRow, TestDataDtos.TestData> verify,
            Consumer<TestDataDtos.TestData> record) {
        try {
            return commitPrepared(problemId, prepared, actorUserId, null, verify, record);
        } finally {
            store.discard(prepared);
        }
    }

    private TestDataDtos.TestData commitPrepared(
            String problemId,
            Prepared prepared,
            String actorUserId,
            String newLimitSetId,
            Function<ProblemRow, TestDataDtos.TestData> verify,
            Consumer<TestDataDtos.TestData> record) {
        String auditId = ids.next().toString();
        try {
            return transactions.execute(status -> {
                var problem = requireProblem(problemId, true);
                var replay = verify.apply(problem);
                if (replay != null) return replay;
                requireActive(problem);
                // 曾公开的题目转私有后也可能仍有未完成的提交，保留旧指纹到目录的映射。
                if (problem.publishedAt() != null && problem.testDataLocation() != null) {
                    var old = describe(problem);
                    if (!old.digest().equals(prepared.info().digest())) {
                        problems.retainTestData(new RetiredData(
                                problem.id(), old.digest(), problem.testDataLocation(), problem.limitSetId()));
                    }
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
                var result = TestDataDtos.TestData.from(prepared.info(), now);
                record.accept(result);
                return result;
            });
        } catch (RuntimeException error) {
            if (error instanceof ProblemApiException problem) throw problem;
            // 连接在提交时断开，MySQL 可能已经完成事务。审计和当前地址同事务写入。
            var committedAt = committedUploadAt(auditId);
            if (committedAt != null) return TestDataDtos.TestData.from(prepared.info(), committedAt);
            throw new ProblemApiException(
                    HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "测试数据暂时无法保存。");
        }
    }

    public TestDataDtos.ProblemTestData forJudging(String problemId) {
        return forJudging(problemId, null);
    }

    /** 新提交读取当前配对。已冻结指纹的判题与重试只接受对应目录，不回退到新数据。 */
    public TestDataDtos.ProblemTestData forJudging(String problemId, String digest) {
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
        return new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_NOT_FOUND", "找不到指定指纹的测试数据。");
    }

    private static TestDataDtos.ProblemTestData judgingData(String location, Info info, String limitSetId) {
        return new TestDataDtos.ProblemTestData(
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
            throw new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_NOT_FOUND", "题目还没有测试数据。");
        }
        return info;
    }

    private ProblemRow requireProblem(String problemId, boolean forUpdate) {
        ProblemRow row = forUpdate ? problems.findProblemForUpdate(problemId) : problems.findProblem(problemId);
        if (row == null) throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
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
        return new ProblemApiException(HttpStatus.CONFLICT, "RESOURCE_STATE_CONFLICT", message);
    }
}
