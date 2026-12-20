package com.cherryoj.problemservice.application;

import com.cherryoj.identity.token.CallUser;
import com.cherryoj.problemservice.api.AdminProblemDtos.ProblemStatus;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.api.TestDataDtos;
import com.cherryoj.problemservice.application.AuthoringService.ApplyMode;
import com.cherryoj.problemservice.config.TestDataStorageProperties;
import com.cherryoj.problemservice.domain.UuidV7;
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
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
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
import tools.jackson.databind.ObjectMapper;

/**
 * 题目的测试数据：上传 ZIP 或在线保存时按协议（docs/protocols/testdata.md）写成目录，数据库只记目录的地址。
 * 数据的指纹、测试点数和文件清单都从地址下的 testdata.json 读，不在数据库里再存一份。
 */
@Service
public class TestDataService {

    private static final Logger LOG = LoggerFactory.getLogger(TestDataService.class);

    public record ReuseLimits(String baseDigest, List<String> calibrationIds, CallUser admin, String traceparent) {}

    private final JudgingClient judging;
    private final LimitWrites writes;
    private final AdminProblemMapper problems;
    private final TestDataStore store;
    private final UuidV7 ids;
    private final Clock clock;
    private final ObjectMapper json;
    private final TransactionTemplate transactions;
    private final TestDataStorageProperties storageProperties;

    public TestDataService(
            AdminProblemMapper problems,
            TestDataStore store,
            UuidV7 ids,
            Clock clock,
            ObjectMapper json,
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
        this.json = json;
        this.storageProperties = storageProperties;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public TestDataDtos.TestData get(String problemId) {
        ProblemRow problem = requireProblem(problemId, false);
        return TestDataDtos.TestData.from(describe(problem), problem.testDataUpdatedAt());
    }

    public OpenFile getFile(String problemId, String fileName, String digest) {
        var problem = requireProblem(problemId, false);
        var current = describeEditable(problem);
        requireDigest(digest, current);
        try {
            return store.openFile(problemId, problem.testDataLocation(), current, fileName);
        } catch (AssetException error) {
            throw assetProblem(error);
        }
    }

    public TestDataDtos.TestData edit(String problemId, TestDataDtos.EditTestDataRequest request, String actorUserId) {
        return edit(problemId, request, actorUserId, null);
    }

    public TestDataDtos.TestData edit(
            String problemId, TestDataDtos.EditTestDataRequest request, String actorUserId, ReuseLimits reuse) {
        var problem = requireProblem(problemId, false);
        requireActive(problem);
        var original = describeEditable(problem);
        requireDigest(request.baseDigest(), original);
        Prepared prepared;
        try {
            prepared = store.prepareEdits(problemId, problem.testDataLocation(), original, request.testcases());
        } catch (AssetException error) {
            throw assetProblem(error);
        }
        return save(problem, prepared, actorUserId, reuse, request);
    }

    private Info describeEditable(ProblemRow problem) {
        if (problem.testDataLocation() == null) return null;
        try {
            return store.describeEditable(problem.id(), problem.testDataLocation());
        } catch (AssetException error) {
            throw assetProblem(error);
        }
    }

    private static void requireDigest(String expected, Info current) {
        if (!Objects.equals(expected, current == null ? null : current.digest())) {
            throw new ProblemApiException(HttpStatus.CONFLICT, "TEST_DATA_CHANGED", "测试数据已更新，请重新加载后再编辑。");
        }
    }

    /** ZIP 在事务外准备。题目行锁串行化目录交付与发布，提交事务才让新地址生效。 */
    public TestDataDtos.TestData upload(String problemId, MultipartFile file, String actorUserId) {
        return upload(problemId, file, actorUserId, null);
    }

    public TestDataDtos.TestData upload(String problemId, MultipartFile file, String actorUserId, ReuseLimits reuse) {
        if (file == null || file.isEmpty()) {
            throw new ProblemApiException(HttpStatus.UNPROCESSABLE_ENTITY, "TEST_DATA_EMPTY", "测试数据 ZIP 不能为空。");
        }
        if (file.getSize() > storageProperties.maxArchiveSize().toBytes()) {
            throw new ProblemApiException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    "ZIP 超过 " + TestDataStorageProperties.readable(storageProperties.maxArchiveSize()) + " 的上传上限。");
        }
        var problem = requireProblem(problemId, false);
        requireActive(problem);

        try (InputStream source = file.getInputStream()) {
            return save(problem, prepare(problemId, source), actorUserId, reuse, null);
        } catch (java.io.IOException error) {
            throw new ProblemApiException(
                    HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "测试数据暂时无法保存。");
        }
    }

    private TestDataDtos.TestData save(
            ProblemRow original,
            Prepared prepared,
            String actor,
            ReuseLimits reuse,
            TestDataDtos.EditTestDataRequest edit) {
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
                            if (edit == null) return null;
                            var current = describeEditable(locked);
                            requireDigest(edit.baseDigest(), current);
                            return current != null && prepared.info().digest().equals(current.digest())
                                    ? TestDataDtos.TestData.from(current, locked.testDataUpdatedAt())
                                    : null;
                        },
                        result -> {});
            }

            Info current = describe(original);
            if (reuse != null) requireDigest(reuse.baseDigest(), current);
            if (prepared.info().digest().equals(current.digest())) {
                // ZIP 是整套独立文件，清单相同也可能是在恢复丢失或损坏的原文件。逐字节校验放在行锁外。
                boolean repair = edit == null && needsRepair(original, current);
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
            String expectedDigest,
            List<String> order,
            ApplyMode mode,
            Function<ProblemRow, TestDataDtos.TestData> verify,
            Consumer<TestDataDtos.TestData> record) {
        var problem = mode == ApplyMode.REPLACE ? null : requireProblem(problemId, false);
        var original = problem == null ? null : describeEditable(problem);
        Prepared candidate = prepareArtifact(problemId, archive, order, expectedDigest);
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
            throw assetProblem(error);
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
                    requireDigest(original.digest(), describeEditable(locked));
                    return null;
                },
                record);
    }

    <T> T inspectArtifact(
            String problemId,
            InputStream archive,
            List<String> order,
            String expectedDigest,
            Function<Prepared, T> inspect) {
        Prepared prepared = prepareArtifact(problemId, archive, order, expectedDigest);
        try {
            return inspect.apply(prepared);
        } finally {
            store.discard(prepared);
        }
    }

    String readCandidateFile(Prepared prepared, String fileName) {
        try {
            return store.readCandidateFile(prepared, fileName, 64 << 10);
        } catch (AssetException error) {
            throw assetProblem(error);
        }
    }

    private Prepared prepareArtifact(String problemId, InputStream archive, List<String> order, String expectedDigest) {
        Prepared prepared;
        try {
            prepared =
                    order == null ? store.prepare(problemId, archive) : store.prepareArchive(problemId, archive, order);
        } catch (AssetException error) {
            throw assetProblem(error);
        }
        if (!prepared.info().digest().equals(expectedDigest)) {
            store.discard(prepared);
            throw new ProblemApiException(HttpStatus.CONFLICT, "AUTHORING_ARTIFACT_CHANGED", "产物与审核指纹不一致。");
        }
        return prepared;
    }

    /** 文件恢复、人工改动或损坏均不能只凭清单上的指纹判为已复现。 */
    Info baseline(ProblemRow row, boolean verifyBytes) {
        var info = describeEditable(row);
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
        for (var item : info.testcases()) {
            verifyFile(row, info, item.name() + ".in", item.input().sha256());
            verifyFile(row, info, item.name() + ".out", item.output().sha256());
        }
    }

    private void verifyFile(ProblemRow row, Info info, String name, String expectedHash) {
        try (var file = store.openFile(row.id(), row.testDataLocation(), info, name)) {
            var hash = MessageDigest.getInstance("SHA-256");
            var bytes = new DigestInputStream(file.content(), hash).transferTo(OutputStream.nullOutputStream());
            if (bytes != file.sizeBytes()
                    || !HexFormat.of().formatHex(hash.digest()).equals(expectedHash)) {
                throw new ProblemApiException(
                        HttpStatus.CONFLICT, "TEST_DATA_CHANGED", "测试数据文件「" + name + "」与清单不一致，请核对并重新保存。");
            }
        } catch (IOException e) {
            throw new ProblemApiException(
                    HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "无法核对测试数据文件。");
        } catch (AssetException e) {
            throw assetProblem(e);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private Prepared prepare(String problemId, InputStream source) {
        try {
            return store.prepare(problemId, source);
        } catch (AssetException error) {
            throw assetProblem(error);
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
                String location;
                try {
                    location = store.seal(prepared);
                } catch (AssetException error) {
                    throw new AssetRuntimeException(error);
                }
                LocalDateTime now = now();
                String group = newLimitSetId == null ? problem.limitSetId() : newLimitSetId;
                if (problems.updateTestData(problemId, location, group, now) != 1) {
                    throw state("题目状态已改变。");
                }
                audit(
                        auditId,
                        problemId,
                        actorUserId,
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
            if (error instanceof AssetRuntimeException asset) throw assetProblem(asset.cause());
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
        try {
            var info = store.describe(retired.location());
            if (!digest.equals(info.digest())) throw missingData();
            return judgingData(retired.location(), info, retired.limitSetId());
        } catch (AssetException error) {
            throw assetProblem(error);
        }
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
        if (problem.testDataLocation() == null) {
            throw new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_NOT_FOUND", "题目还没有测试数据。");
        }
        try {
            return store.describe(problem.testDataLocation());
        } catch (AssetException error) {
            throw assetProblem(error);
        }
    }

    private ProblemRow requireProblem(String problemId, boolean forUpdate) {
        ProblemRow row = forUpdate ? problems.findProblemForUpdate(problemId) : problems.findProblem(problemId);
        if (row == null) throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        return row;
    }

    private static void requireActive(ProblemRow problem) {
        if (problem.status() != ProblemStatus.ACTIVE) throw state("归档题目不能修改测试数据。");
    }

    private void audit(
            String auditId,
            String problemId,
            String actorUserId,
            LocalDateTime uploadedAt,
            Map<String, Object> detail) {
        try {
            problems.insertAudit(
                    auditId,
                    problemId,
                    actorUserId,
                    "TEST_DATA_UPLOADED",
                    null,
                    json.writeValueAsString(detail),
                    uploadedAt);
        } catch (RuntimeException error) {
            throw new IllegalStateException("Could not write test data audit", error);
        }
    }

    private LocalDateTime committedUploadAt(String auditId) {
        try {
            return problems.findTestDataUploadAt(auditId);
        } catch (RuntimeException error) {
            LOG.warn("testdata.upload.outcome_unknown auditId={}", auditId);
            return null;
        }
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }

    private static ProblemApiException assetProblem(AssetException error) {
        return switch (error.kind()) {
            case PAYLOAD_TOO_LARGE ->
                new ProblemApiException(HttpStatus.PAYLOAD_TOO_LARGE, "PAYLOAD_TOO_LARGE", tooLargeDetail(error));
            case INVALID_ARCHIVE ->
                new ProblemApiException(
                        HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_TEST_DATA_ARCHIVE", invalidArchiveDetail(error));
            case INVALID_EDIT ->
                new ProblemApiException(HttpStatus.UNPROCESSABLE_ENTITY, "VALIDATION_FAILED", invalidEditDetail(error));
            case NOT_FOUND ->
                new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_NOT_FOUND", "题目的测试数据读取不到，请重新上传。");
            case FILE_NOT_FOUND ->
                new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_FILE_NOT_FOUND", "当前测试数据中没有这个文件。");
            case STORAGE_UNAVAILABLE ->
                new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "TEST_DATA_STORAGE_UNAVAILABLE", "测试数据暂时不可用。");
        };
    }

    private static String invalidEditDetail(AssetException error) {
        return switch (error.getMessage()) {
            case "TEST_DATA_DUPLICATE_CASES" -> "测试点名称「" + error.entry() + "」重复，请更换名称。";
            case "TEST_DATA_DUPLICATE_SOURCES" -> "同一旧测试点只能引用一次。";
            case "TEST_DATA_SOURCE_CASE_NOT_FOUND" -> "原测试点「" + error.entry() + "」不存在。";
            case "TEST_DATA_INPUT_MISMATCH" -> "测试点「" + error.entry() + "」的输入不一致，无法仅更新输出。";
            case "TEST_DATA_EDIT_PAIR_REQUIRED" -> "新测试点「" + error.entry() + "」需要同时提供输入和输出。";
            case "TEST_DATA_EDIT_NOT_UTF8" -> "「" + error.entry() + "」不能编码为 UTF-8 文本。";
            case "TEST_DATA_TOO_MANY_FILES" -> "测试数据的文件数量超过上限。";
            default -> "测试点清单无效。";
        };
    }

    // 每条都说清是哪一个文件、哪一条规则或哪一个上限，以及怎么改；原因代码见 TestDataArchiveReader。
    private static String invalidArchiveDetail(AssetException error) {
        String entry = error.entry();
        String limit = error.limit();
        return switch (error.getMessage()) {
            case "TEST_DATA_INVALID_ZIP" -> "无法读取该 ZIP，请确认文件没有损坏后重试。";
            case "TEST_DATA_UNSAFE_ENTRY_PATH" -> "ZIP 里有不安全的路径（绝对路径、上级目录 ..、反斜杠或超长名字），请重新打包。";
            case "TEST_DATA_DUPLICATE_ENTRY" -> "「" + entry + "」在 ZIP 里出现了不止一次，请只保留一份。";
            case "TEST_DATA_ENTRY_NOT_REGULAR_FILE" ->
                "「" + entry + "」不是可读取的普通文件：可能是符号链接、加密条目，或打包工具没有把它标记为普通文件。" + "请用系统自带的压缩功能或 zip 命令重新打包。";
            case "TEST_DATA_UNEXPECTED_ENTRY" ->
                "「" + entry + "」不是测试数据文件。只接受「名字.in」「名字.out」，名字由英文字母、数字、点、下划线或连字符组成，" + "放在根目录或一个外层文件夹里。";
            case "TEST_DATA_MIXED_ROOTS" -> "测试数据要么都在根目录，要么都在同一个外层文件夹里；「" + entry + "」和其他文件不在同一处。";
            case "TEST_DATA_NO_TESTCASES" -> "ZIP 里没有找到 .in/.out 文件。";
            case "TEST_DATA_CASE_PAIR_REQUIRED" -> "缺少「" + entry + "」：每个测试点都必须同时有同名的 .in 和 .out 文件。";
            case "TEST_DATA_FILE_NOT_UTF8" -> "「" + entry + "」不是 UTF-8 文本，请转换编码后重新打包。";
            case "TEST_DATA_TOO_MANY_FILES" -> "ZIP 里的文件超过 " + limit + " 个的上限。";
            case "TEST_DATA_TOO_MANY_CASES" -> "测试点超过 " + limit + " 个的上限。";
            default -> "测试数据 ZIP 格式无效。";
        };
    }

    private static String tooLargeDetail(AssetException error) {
        String entry = error.entry();
        String limit = error.limit();
        return switch (error.getMessage()) {
            case "TEST_DATA_ARCHIVE_TOO_LARGE" -> "ZIP 超过 " + limit + " 的上传上限。";
            case "TEST_DATA_ENTRY_TOO_LARGE" -> "「" + entry + "」解压后超过单个文件 " + limit + " 的上限。";
            case "TEST_DATA_EXPANDED_SIZE_EXCEEDED" -> "解压后的总大小超过 " + limit + " 的上限。";
            case "TEST_DATA_COMPRESSION_RATIO_EXCEEDED" ->
                "「" + entry + "」的压缩比超过 " + limit + " 倍的上限：内容重复度太高，会被当作压缩炸弹拦下。请让这组数据不那么重复后重试。";
            case "TEST_DATA_EDIT_ENTRY_TOO_LARGE" -> "「" + entry + "」超过单个在线编辑文件 " + limit + " 的上限。";
            case "TEST_DATA_EDIT_SIZE_EXCEEDED" -> "测试数据总大小超过 " + limit + " 的上限。";
            default -> "测试数据 ZIP 超过安全限额。";
        };
    }

    private static ProblemApiException state(String message) {
        return new ProblemApiException(HttpStatus.CONFLICT, "RESOURCE_STATE_CONFLICT", message);
    }

    /** 事务回调里不能抛受检异常，包一层带出去。 */
    private static final class AssetRuntimeException extends RuntimeException {
        private final AssetException cause;

        AssetRuntimeException(AssetException cause) {
            super(cause);
            this.cause = cause;
        }

        AssetException cause() {
            return cause;
        }
    }
}
