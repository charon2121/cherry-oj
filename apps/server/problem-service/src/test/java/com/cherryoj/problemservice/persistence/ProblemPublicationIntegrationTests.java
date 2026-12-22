package com.cherryoj.problemservice.persistence;

import static com.cherryoj.problemservice.persistence.ProblemFixtures.ACTOR;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.contract.States.CalibrationStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Difficulty;
import com.cherryoj.contract.States.PublishCheckCode;
import com.cherryoj.contract.States.ReadinessCode;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.identity.token.CallUser;
import com.cherryoj.identity.token.testing.TestCallTokens;
import com.cherryoj.problemservice.api.AdminProblemDtos;
import com.cherryoj.problemservice.api.AdminProblemDtos.CreateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.SampleInput;
import com.cherryoj.problemservice.api.AdminProblemDtos.UpdateProblemRequest;
import com.cherryoj.problemservice.api.LimitRequests;
import com.cherryoj.problemservice.api.LimitRequests.CalibrateProblemRequest;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.api.PublicProblemDtos;
import com.cherryoj.problemservice.api.TestDataDtos.EditTestDataRequest;
import com.cherryoj.problemservice.application.AdminProblemService;
import com.cherryoj.problemservice.application.ProblemCalibrationService;
import com.cherryoj.problemservice.application.ProblemJudgeSnapshotService;
import com.cherryoj.problemservice.application.ProblemPublicationService;
import com.cherryoj.problemservice.application.TestDataService;
import com.cherryoj.problemservice.application.TestDataService.PrivateBaseline;
import com.cherryoj.problemservice.bootstrap.TestDataRecovery;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import com.cherryoj.problemservice.storage.TestDataStore.EditedCase;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry;
import org.apache.commons.compress.archivers.zip.ZipArchiveOutputStream;
import org.apache.ibatis.session.SqlSession;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.json.JsonMapper;

@org.springframework.test.context.ActiveProfiles("test")
@SpringBootTest
@Import(ProblemPublicationIntegrationTests.FakeConfig.class)
@Testcontainers(disabledWithoutDocker = true)
class ProblemPublicationIntegrationTests {
    private static final Path STORAGE_ROOT = temporaryRoot();

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4")
            .withDatabaseName("cherry_oj_problem_publication")
            .withUsername("cherry")
            .withPassword("test-password");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
        registry.add("cherry.problem.test-data.root", () -> STORAGE_ROOT.toString());
        registry.add("cherry.problem.test-data.recovery-enabled", () -> "true");
    }

    @Autowired
    AdminProblemService admin;

    @Autowired
    TestDataService testData;

    @Autowired
    ProblemPublicationService publication;

    @Autowired
    ProblemCalibrationService calibration;

    @Autowired
    FakeJudgingClient judging;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestDataRecovery recovery;

    @Autowired
    AdminProblemMapper mapper;

    @Autowired
    SqlSession sqlSession;

    @Autowired
    ProblemJudgeSnapshotService snapshots;

    @Autowired
    com.cherryoj.problemservice.application.ProblemLanguagesService languageAvailability;

    @BeforeEach
    void resetFake() {
        judging.reset();
    }

    @Test
    void calibrationSendsTheCurrentAddressAndDigestOutsideTransactionsAndLeavesTheProblemAlone() throws Exception {
        Fixture fixture = fixture("calibrate");
        String sourceCanary = "source-canary-" + UUID.randomUUID();

        var result = calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("cpp", 1_000_000L, 64_000_000L, null, sourceCanary),
                TestCallTokens.ADMIN,
                "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01",
                ACTOR);

        assertThat(result.status()).isEqualTo(CalibrationStatus.VALID);
        assertThat(result.problemId()).isEqualTo(fixture.problemId());
        assertThat(result.testDataDigest()).isEqualTo(fixture.digest());
        // 标定用的是题目当前的地址与指纹，judging-service 据此跑参考解并核对判题结果里的指纹
        assertThat(judging.calibration.testDataLocation()).isEqualTo(fixture.location());
        assertThat(judging.calibration.testDataDigest()).isEqualTo(fixture.digest());
        assertThat(judging.calibration.testcaseCount()).isOne();
        assertThat(judging.calibration.referenceSource()).isEqualTo(sourceCanary);
        assertThat(judging.admin).isEqualTo(TestCallTokens.ADMIN);
        assertThat(judging.traceparent).startsWith("00-");
        assertThat(judging.transactionObserved.get()).isFalse();
        // 标定不改题目：没有草稿、验证中这些状态
        var reloaded = admin.getProblem(fixture.problemId());
        assertThat(reloaded.rowVersion()).isEqualTo(fixture.rowVersion());
        assertThat(reloaded.visibility()).isEqualTo(Visibility.PRIVATE);
        // 本次标定的临时源码既不自动归入题目的私有标程，也不进入审计。
        String audit = jdbc.queryForObject("""
                SELECT CAST(JSON_ARRAYAGG(detail_json) AS CHAR) FROM problem_audit_event
                WHERE problem_id = UUID_TO_BIN(?)
                """, String.class, fixture.problemId());
        assertThat(audit).doesNotContain(sourceCanary).contains(fixture.digest());
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM information_schema.columns
                WHERE table_schema = DATABASE() AND column_name = 'reference_source'
                  AND table_name <> 'problem_package_language'
                """, Integer.class)).isZero();
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM problem_package_language
                WHERE problem_id = UUID_TO_BIN(?) AND reference_source IS NOT NULL
                """, Integer.class, fixture.problemId())).isZero();
    }

    @Test
    void manualLimitsWorkOnAnIncompleteDraftAndAnAcmProblemCanPublishWithoutCode() throws Exception {
        var draft = admin.create(
                new CreateProblemRequest(
                        "basic-" + UUID.randomUUID().toString().substring(0, 8),
                        "A + B",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        "cpp"),
                ACTOR);
        String id = draft.id();
        var file = new MockMultipartFile(
                "file", "cases.zip", "application/zip", zip(Map.of("1.in", bytes("1 2\n"), "1.out", bytes("3\n"))));
        assertThatThrownBy(() -> calibration.setLimits(
                        id,
                        new LimitRequests.SetProblemLimitsRequest("cpp", "BASE", 1, 2, null, "a".repeat(64), null),
                        TestCallTokens.ADMIN,
                        null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.status().value()).isEqualTo(409));
        assertThat(judging.savedLimits).isNull();
        String digest =
                testData.upload(id, file, ACTOR, new PrivateBaseline(null)).digest();
        String trace = "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01";
        judging.ready = false;
        calibration.setLimits(
                id,
                new LimitRequests.SetProblemLimitsRequest("cpp", "BASE", 1_000_000, 64_000_000, null, digest, null),
                TestCallTokens.ADMIN,
                trace);

        assertThat(judging.savedLimits)
                .isEqualTo(new JudgingDtos.SetProblemLimitsRequest(
                        id, "cpp", "BASE", 1_000_000, 64_000_000, null, digest, 1, 6L, null));
        assertThat(judging.traceparent).isEqualTo(trace);
        assertThat(judging.admin).isEqualTo(TestCallTokens.ADMIN);
        assertThat(judging.transactionObserved.get()).isFalse();
        assertThat(judging.readinessCalls.get()).isZero();
        assertThat(judging.calibrateCalls.get()).isZero();
        assertThat(calibration
                        .limits(id, TestCallTokens.ADMIN, null)
                        .languages()
                        .getFirst()
                        .method())
                .isEqualTo("MANUAL");
        assertThat(count(id, "PROBLEM_CALIBRATED")).isZero();
        assertThat(jdbc.queryForObject("""
                SELECT CAST(detail_json AS CHAR) FROM problem_audit_event
                WHERE problem_id = UUID_TO_BIN(?) AND action = 'PROBLEM_LIMITS_SET'
                  AND actor_user_id = UUID_TO_BIN(?)
                """, String.class, id, TestCallTokens.ADMIN.id()))
                .contains("MANUAL", "BASE", "cpp", digest, "1000000", "64000000")
                .doesNotContain("referenceSource", "benchmark", "testDataLocation");

        var complete = admin.update(
                id,
                new UpdateProblemRequest(
                        draft.slug(),
                        draft.title(),
                        "求 A + B。",
                        "整数 A、B",
                        "两数之和",
                        null,
                        null,
                        Difficulty.EASY,
                        List.of(),
                        List.of(new SampleInput(1, "1 2\n", "3\n", null)),
                        "",
                        null,
                        draft.rowVersion()),
                ACTOR);
        assertThat(publication.publishCheck(id, TestCallTokens.ADMIN, null).ready())
                .isFalse();
        judging.ready = true;
        var published = publication.publish(id, complete.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(published.visibility()).isEqualTo(Visibility.PUBLIC);
        assertThat(published.allowedLanguages().getFirst().starterCode()).isEmpty();
        assertThat(published.allowedLanguages().getFirst().judgeTemplate()).isNull();
        assertThat(judging.calibrateCalls.get()).isZero();
    }

    @Test
    void manualLimitsRejectStalePreconditionsAndOnlyAuditSuccessfulChanges() throws Exception {
        Fixture fixture = fixture("manual");
        String id = fixture.problemId();
        String expected = UUID.randomUUID().toString();
        for (var stale : List.of(
                new LimitRequests.SetProblemLimitsRequest("c", "OVERRIDE", 1, 2, 3L, fixture.digest(), expected),
                new LimitRequests.SetProblemLimitsRequest("cpp", "OVERRIDE", 1, 2, 3L, "a".repeat(64), expected))) {
            assertThatThrownBy(() -> calibration.setLimits(id, stale, TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.status().value()).isEqualTo(409));
        }
        assertThat(judging.savedLimits).isNull();
        var target = new LimitRequests.SetProblemLimitsRequest("cpp", "OVERRIDE", 1, 2, 3L, fixture.digest(), expected);
        judging.calibrationFailure = new ProblemApiException(HttpStatus.CONFLICT, "JUDGING_STATE_CONFLICT", "运行限制已变化。");
        assertThatThrownBy(() -> calibration.setLimits(id, target, TestCallTokens.ADMIN, null))
                .isSameAs(judging.calibrationFailure);
        assertThat(count(id, "PROBLEM_LIMITS_SET")).isZero();
        judging.calibrationFailure = null;
        calibration.setLimits(id, target, TestCallTokens.ADMIN, null);
        assertThat(judging.savedLimits)
                .isEqualTo(new JudgingDtos.SetProblemLimitsRequest(
                        id, "cpp", "OVERRIDE", 1, 2, 3L, fixture.digest(), 1, 6L, expected));
        assertThat(count(id, "PROBLEM_LIMITS_SET")).isOne();
        judging.reset();
        admin.archive(id, fixture.rowVersion(), ACTOR);
        assertThatThrownBy(() -> calibration.setLimits(id, target, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.status().value()).isEqualTo(409));
        assertThat(judging.savedLimits).isNull();
    }

    private static TestDataService.ReuseLimits reuse(String digest) {
        return new TestDataService.ReuseLimits(
                digest,
                List.of("019c8e42-7f70-7000-8000-000000000010"),
                TestCallTokens.ADMIN,
                "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01");
    }

    @Test
    void publicDataAndLimitsSwitchTogetherAndFrozenInputsSurviveUnpublishAndRecovery() throws Exception {
        var before = fixture("switch");
        var id = before.problemId();
        var published = publication.publish(id, before.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        var original = testData.forJudging(id);
        var edit = new EditTestDataRequest(before.digest(), List.of(new EditedCase("1", null, "8 9", "17")));
        assertThatThrownBy(() -> testData.edit(id, edit, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("TEST_DATA_CHANGED"));
        assertThatThrownBy(() -> testData.edit(id, edit, ACTOR, reuse("b".repeat(64))))
                .isInstanceOf(ProblemApiException.class);
        assertThat(judging.prepared).isNull();

        judging.onPrepare = () -> {
            assertThat(testData.forJudging(id)).isEqualTo(original);
            var request = new LimitRequests.SetProblemLimitsRequest("cpp", "BASE", 1, 2, null, before.digest(), null);
            assertThatThrownBy(() -> calibration.setLimits(id, request, TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_STATE_CONFLICT"));
            assertThatThrownBy(() -> calibration.revokeOverride(
                            new JudgingDtos.OverrideRemoval(id, "cpp", ACTOR, before.digest()),
                            TestCallTokens.ADMIN,
                            null))
                    .isInstanceOf(ProblemApiException.class);
            assertThatThrownBy(() -> calibration.calibrate(
                            id,
                            new CalibrateProblemRequest("cpp", 1, 2, null, "source"),
                            TestCallTokens.ADMIN,
                            null,
                            ACTOR))
                    .isInstanceOf(ProblemApiException.class);
            assertThat(judging.savedLimits).isNull();
            assertThat(judging.revoked).isNull();
            assertThat(judging.calibration).isNull();
        };
        var saved = testData.edit(id, edit, ACTOR, reuse(before.digest()));
        var active = testData.forJudging(id);
        assertThat(active.limitSetId()).matches(AdminProblemDtos.UUID_PATTERN);
        assertThat(active.digest()).isEqualTo(saved.digest());
        assertThat(judging.prepared)
                .isEqualTo(new JudgingDtos.PrepareLimitsRequest(
                        id,
                        active.limitSetId(),
                        null,
                        before.digest(),
                        saved.digest(),
                        1,
                        5,
                        List.of("cpp"),
                        reuse(before.digest()).calibrationIds()));
        assertThat(judging.admin).isEqualTo(TestCallTokens.ADMIN);
        assertThat(judging.traceparent).startsWith("00-");
        assertThat(testData.forJudging(id, before.digest())).isEqualTo(original);
        assertThatThrownBy(() -> testData.forJudging(id, "a".repeat(64)))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.status()).isEqualTo(HttpStatus.NOT_FOUND));
        calibration.limits(id, TestCallTokens.ADMIN, null);
        assertThat(judging.lastLimitSetId).isEqualTo(active.limitSetId());
        judging.lastLimitSetId = null;
        languageAvailability.ready(published.slug(), null);
        assertThat(judging.lastLimitSetId).isEqualTo(active.limitSetId());
        judging.lastLimitSetId = null;
        publication.publishCheck(id, TestCallTokens.ADMIN, null);
        assertThat(judging.lastLimitSetId).isEqualTo(active.limitSetId());
        judging.lastLimitSetId = null;
        calibration.setLimits(
                id,
                new LimitRequests.SetProblemLimitsRequest("cpp", "BASE", 1, 2, null, saved.digest(), null),
                TestCallTokens.ADMIN,
                null);
        assertThat(judging.lastLimitSetId).isEqualTo(active.limitSetId());

        var zip = new MockMultipartFile(
                "file", "cases.zip", "application/zip", zip(Map.of("1.in", bytes("2 4"), "1.out", bytes("6"))));
        judging.onPrepare = null;
        var replaced = testData.upload(id, zip, ACTOR, reuse(saved.digest()));
        assertThat(judging.prepared.previousLimitSetId()).isEqualTo(active.limitSetId());
        assertThat(testData.forJudging(id).limitSetId()).isNotEqualTo(active.limitSetId());
        var prepared = judging.prepared;
        assertThatThrownBy(() -> testData.upload(id, zip, ACTOR, new PrivateBaseline(replaced.digest())))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("TEST_DATA_CHANGED"));
        testData.upload(id, zip, ACTOR, null);
        assertThat(judging.prepared).isSameAs(prepared);
        assertThat(testData.forJudging(id, saved.digest())).isEqualTo(active);
        publication.unpublish(id, published.rowVersion(), ACTOR);
        assertThatThrownBy(() -> testData.upload(id, zip, ACTOR, reuse(replaced.digest())))
                .isInstanceOf(ProblemApiException.class);

        // 转私有后再次保存，之前已受理的提交仍能读到转私有前的那一份。
        var lastPublic = testData.forJudging(id);
        var restored = testData.edit(
                id,
                new EditTestDataRequest(replaced.digest(), List.of(new EditedCase("1", null, "1 2\n", "3\n"))),
                ACTOR);
        assertThat(restored.digest()).isEqualTo(before.digest());
        assertThat(testData.forJudging(id, replaced.digest())).isEqualTo(lastPublic);
        assertThat(testData.forJudging(id, restored.digest())).isEqualTo(testData.forJudging(id));
        assertThat(testData.forJudging(id).limitSetId()).isEqualTo(lastPublic.limitSetId());

        jdbc.update(
                "UPDATE problem_retired_test_data SET retired_at = UTC_TIMESTAMP(6) - INTERVAL 2 DAY WHERE problem_id = UUID_TO_BIN(?)",
                id);
        judging.usageFailure = new IllegalStateException("downstream unavailable");
        recovery.recover();
        assertThat(testData.forJudging(id, saved.digest())).isEqualTo(active);
        judging.usageFailure = null;
        judging.inUse = true;
        recovery.recover();
        assertThat(testData.forJudging(id, saved.digest())).isEqualTo(active);
        judging.inUse = false;
        recovery.recover();
        assertThatThrownBy(() -> testData.forJudging(id, saved.digest())).isInstanceOf(ProblemApiException.class);
        assertThat(Path.of(active.location())).isDirectory();
    }

    @Test
    void oversizedExpectedOutputCanBeFixedInPrivateButNeverReplacesPublicData() throws Exception {
        var fixture = fixture("answer-limit");
        String id = fixture.problemId();
        byte[] oversized = new byte[(1 << 20) + 1];
        new java.util.Random(123).nextBytes(oversized);
        for (int index = 0; index < oversized.length; index++) {
            oversized[index] = (byte) ('a' + (oversized[index] & 15));
        }
        var large = new MockMultipartFile(
                "file", "cases.zip", "application/zip", zip(Map.of("case.in", bytes("2 3\n"), "case.out", oversized)));
        var stored = testData.upload(id, large, ACTOR, new PrivateBaseline(fixture.digest()));
        var check = publication.publishCheck(id, TestCallTokens.ADMIN, null);
        assertThat(check.ready()).isFalse();
        assertThat(check.checks())
                .anyMatch(item -> item.code() == PublishCheckCode.TEST_DATA
                        && !item.passed()
                        && item.message().contains("case.out")
                        && item.message().contains("1 MiB"));
        assertThatThrownBy(() -> publication.publish(id, fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("case.out");
        assertThat(judging.readinessCalls.get()).isZero();
        // 在线编辑输入仍会复用过大的原输出，不能丢掉阻断原因。
        var edited = testData.edit(
                id,
                new EditTestDataRequest(stored.digest(), List.of(new EditedCase("case", "case", "3 2\n", null))),
                ACTOR);
        assertThat(publication.publishCheck(id, TestCallTokens.ADMIN, null).ready())
                .isFalse();
        var exact = new MockMultipartFile(
                "file",
                "cases.zip",
                "application/zip",
                zip(Map.of("case.in", bytes("2 3\n"), "case.out", java.util.Arrays.copyOf(oversized, 1 << 20))));
        var fixed = testData.upload(id, exact, ACTOR, new PrivateBaseline(edited.digest()));
        publication.publish(id, fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThatThrownBy(() -> testData.upload(id, large, ACTOR, reuse(fixed.digest())))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("case.out");
        assertThat(testData.get(id).digest()).isEqualTo(fixed.digest());
        assertThat(judging.prepared).isNull();
    }

    @Test
    void sameDigestZipRepairsDamagedFilesWithoutRewritingTheCurrentLimitSet() throws Exception {
        var original = fixture("replace-corrupt");
        String id = original.problemId();
        publication.publish(id, original.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        var file = new MockMultipartFile(
                "file", "cases.zip", "application/zip", zip(Map.of("1.in", bytes("2 4\n"), "1.out", bytes("6\n"))));
        testData.upload(id, file, ACTOR, reuse(original.digest()));
        var active = testData.forJudging(id);
        var old = Path.of(active.location());
        assertThat(active.limitSetId()).isNotNull();
        judging.prepared = null;

        // 同一大小的错误内容不会被纯清单或长度检查发现。
        Files.writeString(old.resolve("1.out"), "9\n");
        testData.upload(id, file, ACTOR, null);
        var repaired = testData.forJudging(id, active.digest());
        assertThat(repaired.location()).isNotEqualTo(active.location());
        assertThat(repaired.limitSetId()).isEqualTo(active.limitSetId());
        assertThat(Files.readString(Path.of(repaired.location()).resolve("1.out")))
                .isEqualTo("6\n");
        assertThat(Files.readString(old.resolve("1.out"))).isEqualTo("9\n");

        Files.delete(Path.of(repaired.location()).resolve("1.in"));
        testData.upload(id, file, ACTOR, null);
        var complete = testData.forJudging(id);
        assertThat(complete.limitSetId()).isEqualTo(active.limitSetId());
        assertThat(Files.readString(Path.of(complete.location()).resolve("1.in")))
                .isEqualTo("2 4\n");
        testData.upload(id, file, ACTOR, null);
        assertThat(testData.forJudging(id)).isEqualTo(complete);
        assertThat(judging.prepared).isNull();
        assertThat(count(id, "TEST_DATA_UPLOADED")).isEqualTo(4);
    }

    @Test
    void invalidMetadataCannotAuthorizePublicReplacementOrLoseAPreviouslyPublishedDirectory() throws Exception {
        var original = fixture("invalid-manifest");
        String id = original.problemId();
        var published = publication.publish(id, original.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        var file = new MockMultipartFile(
                "file", "cases.zip", "application/zip", zip(Map.of("1.in", bytes("2 4\n"), "1.out", bytes("6\n"))));
        Path manifest = Path.of(original.location()).resolve("testdata.json");
        var intact = Files.readString(manifest);
        Files.writeString(manifest, intact.replace(original.digest(), "a".repeat(64)));
        assertThatThrownBy(() -> testData.upload(id, file, ACTOR, reuse("a".repeat(64))))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("TEST_DATA_STORAGE_UNAVAILABLE"));
        assertThat(judging.prepared).isNull();
        Files.writeString(manifest, intact);
        publication.unpublish(id, published.rowVersion(), ACTOR);

        Files.writeString(manifest, "null");
        assertThatThrownBy(() -> testData.upload(id, file, ACTOR, new PrivateBaseline(original.digest())))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("TEST_DATA_STORAGE_UNAVAILABLE"));
        recovery.recover();
        assertThat(mapper.findProblem(id).testDataLocation()).isEqualTo(original.location());
        assertThat(manifest).exists();
        assertThat(count(id, "TEST_DATA_UPLOADED")).isOne();
        Files.writeString(manifest, intact);
        testData.upload(id, file, ACTOR, new PrivateBaseline(original.digest()));
        assertThat(testData.forJudging(id, original.digest()).location()).isEqualTo(original.location());
    }

    @Test
    void expiredPreparationCannotCommitOrReleaseItsSuccessorsLease() throws Exception {
        var original = fixture("prepare-expired");
        String id = original.problemId();
        publication.publish(id, original.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        var before = testData.forJudging(id);
        var edit = new EditTestDataRequest(before.digest(), List.of(new EditedCase("1", null, "9 9", "18")));
        var successor = UUID.randomUUID().toString();
        judging.onPrepare = () -> {
            jdbc.update(
                    "UPDATE problem SET limit_write_until = UTC_TIMESTAMP(6) - INTERVAL 1 SECOND WHERE id = UUID_TO_BIN(?)",
                    id);
            assertThat(mapper.claimLimitWrite(id, successor, 180)).isOne();
        };
        assertThatThrownBy(() -> testData.edit(id, edit, ACTOR, reuse(before.digest())))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("JUDGING_STATE_CONFLICT"));
        assertThat(testData.forJudging(id)).isEqualTo(before);
        assertThat(mapper.ownsLimitWrite(id, successor)).isTrue();
        assertThat(mapper.releaseLimitWrite(id, successor)).isOne();
    }

    @Test
    void failedOrStalePreparationLeavesTheOldDataAndLimitsTogether() throws Exception {
        var original = fixture("prepare-failed");
        String id = original.problemId();
        var published = publication.publish(id, original.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        var before = testData.forJudging(id);
        var zip = new MockMultipartFile(
                "file", "data.zip", "application/zip", zip(Map.of("2.in", bytes("12"), "2.out", bytes("34"))));
        assertThatThrownBy(() -> testData.upload(id, zip, ACTOR, null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("TEST_DATA_CHANGED"));
        judging.onPrepare = () -> {
            throw new ProblemApiException(HttpStatus.CONFLICT, "JUDGING_STATE_CONFLICT", "限制已变化");
        };
        assertThatThrownBy(() -> testData.upload(id, zip, ACTOR, reuse(before.digest())))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("JUDGING_STATE_CONFLICT"));
        assertThat(testData.forJudging(id)).isEqualTo(before);
        judging.onPrepare = () -> admin.replaceLanguages(
                id,
                new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                        published.rowVersion(), List.of(new AdminProblemDtos.ProblemLanguageInput("c", "", null))),
                ACTOR);
        assertThatThrownBy(() -> testData.upload(id, zip, ACTOR, reuse(before.digest())))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("TEST_DATA_CHANGED"));
        assertThat(testData.forJudging(id)).isEqualTo(before);
        assertThat(count(id, "TEST_DATA_UPLOADED")).isOne();
    }

    @Test
    void replacingDataDuringAManualSaveDoesNotConfirmTheOldLimits() throws Exception {
        Fixture fixture = fixture("limit-race");
        var replacement = new MockMultipartFile(
                "file", "cases.zip", "application/zip", zip(Map.of("1.in", bytes("3 4\n"), "1.out", bytes("7\n"))));
        judging.afterSetLimits =
                () -> testData.upload(fixture.problemId(), replacement, ACTOR, new PrivateBaseline(fixture.digest()));
        assertRecordedDespiteConflict(fixture, "TEST_DATA_CHANGED", "不适用于新数据");
    }

    @Test
    void removingTheBaseLanguageDuringAManualSaveKeepsTheLimitAudit() throws Exception {
        Fixture fixture = fixture("limit-language");
        judging.afterSetLimits = () -> admin.replaceLanguages(
                fixture.problemId(),
                new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                        fixture.rowVersion(), List.of(new AdminProblemDtos.ProblemLanguageInput("c", "", null))),
                ACTOR);
        assertRecordedDespiteConflict(fixture, "RESOURCE_STATE_CONFLICT", "语言已从本题移除");
    }

    @Test
    void archivingDuringAManualSaveKeepsTheLimitAudit() throws Exception {
        Fixture fixture = fixture("limit-archive");
        judging.afterSetLimits = () -> admin.archive(fixture.problemId(), fixture.rowVersion(), ACTOR);
        assertRecordedDespiteConflict(fixture, "RESOURCE_STATE_CONFLICT", "已归档");
    }

    private void assertRecordedDespiteConflict(Fixture fixture, String code, String reason) {
        var target = new LimitRequests.SetProblemLimitsRequest("cpp", "BASE", 1, 2, null, fixture.digest(), null);
        assertThatThrownBy(() -> calibration.setLimits(fixture.problemId(), target, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo(code);
                    assertThat(error.getMessage()).contains("已记录", reason, "刷新");
                });
        assertThat(judging.transactionObserved.get()).isFalse();
        assertThat(judging.savedLimits.testDataDigest()).isEqualTo(fixture.digest());
        assertThat(jdbc.queryForObject("""
                SELECT CAST(detail_json AS CHAR) FROM problem_audit_event
                WHERE problem_id = UUID_TO_BIN(?) AND action = 'PROBLEM_LIMITS_SET'
                  AND actor_user_id = UUID_TO_BIN(?)
                """, String.class, fixture.problemId(), TestCallTokens.ADMIN.id()))
                .contains("MANUAL", "BASE", "cpp", fixture.digest(), "recheckCode", code);
    }

    @Test
    void removingAnOverrideChecksTheProblemSnapshotAndAuditsOnlyAfterSuccess() throws Exception {
        Fixture fixture = fixture("revoke");
        String problemId = fixture.problemId();
        String id = UUID.randomUUID().toString();
        var target = new JudgingDtos.OverrideRemoval(problemId, "cpp", id, fixture.digest());
        for (var stale : List.of(
                new JudgingDtos.OverrideRemoval(problemId, "c", id, fixture.digest()),
                new JudgingDtos.OverrideRemoval(problemId, "cpp", id, "a".repeat(64)))) {
            assertThatThrownBy(() -> calibration.revokeOverride(stale, TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.status().value()).isEqualTo(409));
        }
        assertThat(judging.revoked).isNull();
        judging.calibrationFailure = new ProblemApiException(HttpStatus.CONFLICT, "JUDGING_STATE_CONFLICT", "标定已更新。");
        assertThatThrownBy(() -> calibration.revokeOverride(target, TestCallTokens.ADMIN, null))
                .isSameAs(judging.calibrationFailure);
        judging.calibrationFailure = null;
        calibration.revokeOverride(target, TestCallTokens.ADMIN, null);
        assertThat(judging.revoked).isEqualTo(target);
        assertThat(judging.admin).isEqualTo(TestCallTokens.ADMIN);
        assertThat(judging.transactionObserved.get()).isFalse();
        assertThat(jdbc.queryForObject("""
                SELECT CAST(detail_json AS CHAR) FROM problem_audit_event
                WHERE problem_id = UUID_TO_BIN(?) AND action = 'PROBLEM_CALIBRATION_OVERRIDE_REVOKED'
                  AND actor_user_id = UUID_TO_BIN(?)
                """, String.class, problemId, TestCallTokens.ADMIN.id()))
                .contains(id, fixture.digest(), "cpp");
        judging.reset();
        admin.archive(problemId, fixture.rowVersion(), ACTOR);
        assertThatThrownBy(() -> calibration.revokeOverride(target, TestCallTokens.ADMIN, null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.status().value()).isEqualTo(409));
        assertThat(judging.revoked).isNull();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"WA", "PE", "OLE"})
    void aRejectedReferenceIsReportedAndAudited(String verdict) throws Exception {
        Fixture fixture = fixture("failed-" + verdict.toLowerCase(java.util.Locale.ROOT));
        judging.calibrationStatus = "FAILED";
        judging.failedVerdict = verdict;

        var result = calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("cpp", 1, 1, null, "reference"),
                TestCallTokens.ADMIN,
                null,
                ACTOR);

        assertThat(result.status()).isEqualTo(CalibrationStatus.FAILED);
        assertThat(result.benchmarkSummary().verdict().name()).isEqualTo(verdict);
        assertThat(jdbc.queryForList("""
                SELECT action FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?) AND action LIKE 'PROBLEM_CALIBRAT%'
                """, String.class, fixture.problemId()))
                .containsExactly("PROBLEM_CALIBRATION_FAILED");
    }

    @Test
    void anAmbiguousRemoteTimeoutLeavesTheProblemUntouched() throws Exception {
        Fixture fixture = fixture("timeout");
        judging.calibrationFailure =
                new ProblemApiException(HttpStatus.GATEWAY_TIMEOUT, "JUDGING_TIMEOUT", "判题服务请求超时，请读取状态后重试。");

        assertThatThrownBy(() -> calibration.calibrate(
                        fixture.problemId(),
                        new CalibrateProblemRequest("cpp", 1, 1, null, "temporary-reference"),
                        TestCallTokens.ADMIN,
                        null,
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("JUDGING_TIMEOUT"));

        assertThat(admin.getProblem(fixture.problemId()).rowVersion()).isEqualTo(fixture.rowVersion());
    }

    @Test
    void calibrationNeedsTheProblemToBeLocallyReadyAndNeverCallsJudgingOtherwise() throws Exception {
        var empty = admin.create(
                new CreateProblemRequest(
                        "empty-" + UUID.randomUUID().toString().substring(0, 8),
                        "Empty",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        "cpp"),
                ACTOR);

        assertThatThrownBy(() -> calibration.calibrate(
                        empty.id(),
                        new CalibrateProblemRequest("cpp", 1, 1, null, "reference"),
                        TestCallTokens.ADMIN,
                        null,
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT"));
        assertThat(judging.calibrateCalls.get()).isZero();
    }

    @Test
    void publishCheckIsReadOnlyAndPublishAndUnpublishAreAtomicIdempotentAndReversible() throws Exception {
        Fixture fixture = fixture("publish");

        judging.ready = false;
        var missing = publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null);
        assertThat(missing.checks())
                .extracting(value -> value.code().name())
                .containsExactly("CONTENT", "SAMPLES", "LANGUAGE", "TEST_DATA", "ONLINE_JUDGE_NODE", "CALIBRATION");
        assertThat(missing.ready()).isFalse();
        // 判题服务收到的是题目当前测试数据的指纹，用它判断标定是否过期
        assertThat(judging.readinessDigest).isEqualTo(fixture.digest());
        assertThat(admin.getProblem(fixture.problemId()).visibility()).isEqualTo(Visibility.PRIVATE);
        assertThat(count(fixture.problemId(), "PROBLEM_PUBLISH_CHECKED")).isZero();
        assertThatThrownBy(() -> publication.publish(
                        fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT");
                    assertThat(error.getMessage()).contains("运行限制").doesNotContain("Calibration missing.");
                });
        assertThat(admin.getProblem(fixture.problemId()).rowVersion()).isEqualTo(fixture.rowVersion());
        assertThat(count(fixture.problemId(), "PROBLEM_PUBLISHED")).isZero();
        var detail = jdbc.queryForObject("""
                SELECT CAST(detail_json AS CHAR) FROM problem_audit_event
                WHERE problem_id = UUID_TO_BIN(?) AND actor_user_id = UUID_TO_BIN(?) AND action = 'PROBLEM_PUBLISH_CHECKED'
                """, String.class, fixture.problemId(), ACTOR);
        var mapper = JsonMapper.builder().build();
        assertThat(mapper.readTree(detail))
                .isEqualTo(mapper.readTree("{\"ready\":false,\"failedCheck\":\"CALIBRATION\"}"));

        judging.ready = true;
        var published =
                publication.publish(fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(published.visibility()).isEqualTo(Visibility.PUBLIC);
        assertThat(published.publishedAt()).isNotNull();
        // 重复发布是幂等的：不改首次公开时间
        assertThat(publication
                        .publish(fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR)
                        .publishedAt())
                .isEqualTo(published.publishedAt());
        assertThat(count(fixture.problemId(), "PROBLEM_PUBLISHED")).isEqualTo(1);
        assertThat(count(fixture.problemId(), "PROBLEM_PUBLISH_CHECKED")).isEqualTo(2);

        var hidden = publication.unpublish(fixture.problemId(), published.rowVersion(), ACTOR);
        assertThat(hidden.visibility()).isEqualTo(Visibility.PRIVATE);
        assertThat(hidden.publishedAt()).isEqualTo(published.publishedAt());
        var again = publication.publish(fixture.problemId(), hidden.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(again.visibility()).isEqualTo(Visibility.PUBLIC);
        assertThat(again.publishedAt()).isEqualTo(published.publishedAt());
        assertThat(count(fixture.problemId(), "PROBLEM_UNPUBLISHED")).isEqualTo(1);
    }

    @Test
    void onlyPrivateDraftsCanSaveSamplesWithBothSidesEmpty() throws Exception {
        Fixture fixture = fixture("publish-samples");
        var emptyInput = new SampleInput(1, "", "answer\n", null);
        var whitespaceInput = new SampleInput(3, " \t\n", "\n ", null);
        var draft = saveSamples(
                fixture.problemId(), List.of(emptyInput, new SampleInput(2, "", "", null), whitespaceInput));
        assertThat(admin.getProblem(fixture.problemId()).samples()).isEqualTo(draft.samples());

        var check = publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null);
        assertThat(check.ready()).isFalse();
        assertThat(check.checks())
                .filteredOn(item -> !item.passed())
                .singleElement()
                .satisfies(item -> {
                    assertThat(item.code()).isEqualTo(PublishCheckCode.SAMPLES);
                    assertThat(item.message()).contains("样例 2").doesNotContain("1、", "、3");
                });
        assertThatThrownBy(() ->
                        publication.publish(fixture.problemId(), draft.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT");
                    assertThat(error.getMessage()).contains("公开检查未通过", "样例 2", "输入和输出均为空");
                });
        assertThat(admin.getProblem(fixture.problemId()).visibility()).isEqualTo(Visibility.PRIVATE);

        saveSamples(fixture.problemId(), List.of(emptyInput, new SampleInput(2, "7", "", null), whitespaceInput));
        var corrected = admin.getProblem(fixture.problemId());
        assertThat(corrected.samples())
                .containsExactly(
                        new AdminProblemDtos.AdminProblemSample(1, "", "answer\n", null),
                        new AdminProblemDtos.AdminProblemSample(2, "7", "", null),
                        new AdminProblemDtos.AdminProblemSample(3, " \t\n", "\n ", null));
        assertThat(JsonMapper.builder().build().writeValueAsString(admin.preview(fixture.problemId())))
                .doesNotContain("intentionallyEmpty");
        assertThat(publication
                        .publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null)
                        .ready())
                .isTrue();
        assertThat(publication
                        .publish(fixture.problemId(), corrected.rowVersion(), TestCallTokens.ADMIN, null, ACTOR)
                        .visibility())
                .isEqualTo(Visibility.PUBLIC);
        var live = admin.getProblem(fixture.problemId());
        assertThatThrownBy(() -> saveSamples(fixture.problemId(), List.of(new SampleInput(1, "", "", null))))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("样例 1");
        assertThat(admin.getProblem(fixture.problemId())).isEqualTo(live);
    }

    private AdminProblemDtos.Problem saveSamples(String problemId, List<SampleInput> samples) {
        var current = admin.getProblem(problemId);
        return admin.update(
                problemId,
                new UpdateProblemRequest(
                        current.slug(),
                        current.title(),
                        current.statementMarkdown(),
                        current.inputDescriptionMarkdown(),
                        current.outputDescriptionMarkdown(),
                        current.constraintsMarkdown(),
                        current.hintMarkdown(),
                        current.difficulty(),
                        current.tags(),
                        samples,
                        current.allowedLanguages().getFirst().starterCode(),
                        null,
                        current.rowVersion()),
                ACTOR);
    }

    @Test
    void withoutTestDataThereIsNothingToAskJudgingAbout() throws Exception {
        var problem = admin.create(
                new CreateProblemRequest(
                        "nodata-" + UUID.randomUUID().toString().substring(0, 8),
                        "No data",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        "cpp"),
                ACTOR);

        var check = publication.publishCheck(problem.id(), TestCallTokens.ADMIN, null);

        assertThat(check.ready()).isFalse();
        assertThat(check.checks())
                .filteredOn(item -> item.code().name().equals("TEST_DATA"))
                .singleElement()
                .satisfies(item -> assertThat(item.message()).contains("没有测试数据"));
        assertThatThrownBy(() ->
                        publication.publish(problem.id(), problem.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("请填写题目正文、输入说明、输出说明");
        assertThat(judging.readinessCalls.get()).isZero();
    }

    @Test
    void publicationChecksTheActualFilesAgainAfterRemoteReadiness() throws Exception {
        var fixture = fixture("data-integrity");
        var id = fixture.problemId();
        var output = Path.of(fixture.location()).resolve("1.out");
        assertThat(publication.publishCheck(id, TestCallTokens.ADMIN, null).ready())
                .isTrue();
        judging.afterReadiness = () -> {
            try {
                Files.writeString(output, "9\n");
            } catch (java.io.IOException error) {
                throw new java.io.UncheckedIOException(error);
            }
        };
        assertThatThrownBy(() -> publication.publish(id, fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOf(ProblemApiException.class)
                .hasMessageContaining("已损坏");
        Files.delete(output);
        var check = publication.publishCheck(id, TestCallTokens.ADMIN, null);
        assertThat(check.ready()).isFalse();
        assertThat(check.checks()).anyMatch(item -> item.code() == PublishCheckCode.TEST_DATA && !item.passed());
        assertThat(admin.getProblem(id).visibility()).isEqualTo(Visibility.PRIVATE);
        assertThat(count(id, "PROBLEM_PUBLISHED")).isZero();
    }

    @Test
    void concurrentPublishHasOneWriterAndOneConflict() throws Exception {
        Fixture fixture = fixture("publish-race");
        judging.readinessBarrier = new CyclicBarrier(2);
        CountDownLatch start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> publishAfter(start, fixture));
            var second = executor.submit(() -> publishAfter(start, fixture));
            start.countDown();
            assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder("PUBLIC", "ROW_VERSION_CONFLICT");
        }
        assertThat(count(fixture.problemId(), "PROBLEM_PUBLISHED")).isEqualTo(1);
    }

    /** 公开检查通过之后、真正公开之前数据被换掉：检查的是旧数据，不能据此公开。 */
    @Test
    void publishRefusesWhenTheDataChangedAfterTheCheck() throws Exception {
        Fixture fixture = fixture("data-race");
        judging.afterReadiness = () -> {
            try {
                testData.upload(
                        fixture.problemId(),
                        new MockMultipartFile(
                                "file",
                                "cases.zip",
                                "application/zip",
                                zip(Map.of("1.in", bytes("9 9\n"), "1.out", bytes("18\n")))),
                        ACTOR,
                        new PrivateBaseline(fixture.digest()));
            } catch (Exception error) {
                throw new IllegalStateException(error);
            }
        };

        assertThatThrownBy(() -> publication.publish(
                        fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT");
                    assertThat(error.getMessage()).contains("测试数据已改变");
                });
        assertThat(admin.getProblem(fixture.problemId()).visibility()).isEqualTo(Visibility.PRIVATE);
    }

    private String publishAfter(CountDownLatch start, Fixture fixture) throws Exception {
        start.await();
        try {
            return publication
                    .publish(fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR)
                    .visibility()
                    .name();
        } catch (ProblemApiException error) {
            return error.code();
        }
    }

    private int count(String problemId, String action) {
        return jdbc.queryForObject("""
                SELECT COUNT(*) FROM problem_audit_event WHERE problem_id = UUID_TO_BIN(?) AND action = ?
                """, Integer.class, problemId, action);
    }

    @Test
    void coreCalibrationSendsTheDriverAndTheReferenceWithTheLanguagePrefix() throws Exception {
        Fixture fixture = coreFixture("core-calibrate", DRIVER);

        calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("cpp", 1_000_000L, 64_000_000L, null, "class Solution {};\n"),
                TestCallTokens.ADMIN,
                null,
                ACTOR);

        // 驱动文件原样作为 referenceSource，参考核心代码前面加上 C++ 前缀，前缀行数随请求带过去用于换算报错行号
        assertThat(judging.calibration.referenceSource()).isEqualTo(DRIVER);
        assertThat(judging.calibration.testcaseCount()).isOne();
        assertThat(judging.calibration.referenceSolutionSource()).isEqualTo(CPP_PREFIX + "class Solution {};\n");
        assertThat(judging.calibration.solutionPrefixLineCount()).isEqualTo(2);
    }

    @Test
    void acmCalibrationSendsNoSolutionFile() throws Exception {
        Fixture fixture = fixture("acm-calibrate");

        calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("cpp", 1, 1, null, "int main() {}"),
                TestCallTokens.ADMIN,
                null,
                ACTOR);

        assertThat(judging.calibration.referenceSolutionSource()).isNull();
        assertThat(judging.calibration.solutionPrefixLineCount()).isNull();
    }

    @Test
    void cAcmCalibrationCanPublishAndStillRejectsAnUnconfiguredLanguage() throws Exception {
        Fixture fixture = fixture("c-calibrate", "c");
        String reference =
                "#include <stdio.h>\nint main(void) { int a,b; scanf(\"%d%d\", &a, &b); printf(\"%d\", a+b); }\n";

        var result = calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("c", 1_000_000L, 64_000_000L, null, reference),
                TestCallTokens.ADMIN,
                null,
                ACTOR);

        assertThat(result.languageId()).isEqualTo("c");
        assertThat(judging.calibration.kind()).isEqualTo("BASE");
        assertThat(judging.calibration.referenceSource()).isEqualTo(reference);
        assertThat(judging.calibration.referenceSolutionSource()).isNull();
        assertThatThrownBy(() -> calibration.calibrate(
                        fixture.problemId(),
                        new CalibrateProblemRequest("cpp", 1_000_000L, 64_000_000L, null, reference),
                        TestCallTokens.ADMIN,
                        null,
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("UNSUPPORTED_LANGUAGE"));
        assertThat(judging.calibrateCalls.get()).isEqualTo(1);
        assertThat(publication
                        .publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null)
                        .checks())
                .noneMatch(check -> check.message().contains("C++"));
        assertThat(publication
                        .publish(fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR)
                        .visibility())
                .isEqualTo(Visibility.PUBLIC);
    }

    @Test
    void cCoreCalibrationUsesTheCDriverAndPrefix() throws Exception {
        String driver = "#include \"solution.c\"\nint main(void) { printf(\"%d\", add(1, 2)); }\n";
        String reference = "int add(int a, int b) { return a + b; }\n";
        Fixture fixture = coreFixture("core-c-calibrate", driver, "c", reference);
        String prefix =
                jdbc.queryForObject("SELECT solution_prefix FROM language WHERE language_id = 'c'", String.class);

        calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("c", 1_000_000L, 64_000_000L, null, reference),
                TestCallTokens.ADMIN,
                null,
                ACTOR);

        assertThat(judging.calibration.languageId()).isEqualTo("c");
        assertThat(judging.calibration.referenceSource()).isEqualTo(driver);
        assertThat(judging.calibration.referenceSolutionSource()).isEqualTo(prefix + reference);
        assertThat(judging.calibration.referenceSolutionSource()).doesNotContain("bits/stdc++.h", "namespace std");
        assertThat(judging.calibration.solutionPrefixLineCount()).isEqualTo((int)
                prefix.chars().filter(character -> character == '\n').count());
    }

    @Test
    @Transactional
    void thirtyTwoCoreLanguagesHaveFixedQueryCountsAndNoFollowUpTemplateWrites() throws Exception {
        var fixture = coreFixture("many-languages", DRIVER);
        var inputs = new ArrayList<AdminProblemDtos.ProblemLanguageInput>();
        for (int i = 31; i >= 0; i--) {
            var id = "test-" + i;
            jdbc.update("""
                    INSERT INTO language (language_id, display_name, solution_prefix, updated_at)
                    VALUES (?, ?, ?, UTC_TIMESTAMP(6))
                    """, id, "Language " + i, "prefix " + i + "\n");
            inputs.add(new AdminProblemDtos.ProblemLanguageInput(id, "starter " + i, i == 0 ? null : "driver " + i));
        }
        var updates = sessionCount("Com_update");
        var saved = admin.replaceLanguages(
                fixture.problemId(),
                new AdminProblemDtos.ReplaceProblemLanguagesRequest(fixture.rowVersion(), inputs),
                ACTOR);
        assertThat(sessionCount("Com_update") - updates).as("只提升题目版本").isOne();

        sqlSession.clearCache();
        var selects = sessionCount("Com_select");
        var detail = admin.getProblem(saved.id());
        assertThat(sessionCount("Com_select") - selects).as("题面、样例、语言、前缀各一次").isEqualTo(4);
        assertThat(detail.allowedLanguages()).hasSize(32);
        assertThat(mapper.findJudgeTarget(saved.id(), "test-31")).isNull();
        assertThat(detail.allowedLanguages().getFirst())
                .isEqualTo(new AdminProblemDtos.Language(
                        "test-31", "Language 31", "starter 31", "driver 31", "prefix 31\n"));
        assertThatThrownBy(() -> languageAvailability.ready(saved.slug(), null))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("PROBLEM_NOT_FOUND"));

        publication.publish(saved.id(), saved.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(judging.readinessCalls.get()).isOne();
        sqlSession.clearCache();
        selects = sessionCount("Com_select");
        var ready = languageAvailability.ready(saved.slug(), null).items();
        assertThat(sessionCount("Com_select") - selects).as("公开作答语言").isOne();
        assertThat(judging.readinessCalls.get()).isEqualTo(2);
        assertThat(ready).hasSize(31);
        assertThat(ready.getFirst())
                .isEqualTo(new PublicProblemDtos.ProblemLanguage("test-31", "Language 31", "starter 31"));
        assertThat(ready.getLast().id()).isEqualTo("test-1");

        selects = sessionCount("Com_select");
        var target = snapshots.resolve(saved.id(), "test-30");
        assertThat(sessionCount("Com_select") - selects).as("提交快照").isOne();
        assertThat(target.judgeTemplate()).isEqualTo("driver 30");
        assertThat(target.solutionPrefix()).isEqualTo("prefix 30\n");
        assertThatThrownBy(() -> snapshots.resolve(saved.id(), "cpp"))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("UNSUPPORTED_LANGUAGE"));
        assertThatThrownBy(() -> snapshots.resolve(saved.id(), "test-0"))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("PROBLEM_NOT_AVAILABLE"));
    }

    // 测试事务固定 MySQL 连接，统计真实语句次数，无需修改生产环境的日志或驱动。
    private long sessionCount(String counter) {
        return jdbc.queryForObject("SHOW SESSION STATUS LIKE ?", (rs, row) -> rs.getLong(2), counter);
    }

    @Test
    void oneReadyLanguagePublishesAndThePublicSelectorExcludesTheOtherLanguage() throws Exception {
        Fixture fixture = fixture("multi-ready");
        var saved = admin.replaceLanguages(
                fixture.problemId(),
                new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                        fixture.rowVersion(),
                        List.of(
                                new AdminProblemDtos.ProblemLanguageInput("cpp", "cpp starter", null),
                                new AdminProblemDtos.ProblemLanguageInput("c", "c starter", null))),
                ACTOR);
        judging.perLanguage.put("cpp", readiness(false, false, true));
        judging.perLanguage.put("c", readiness(true, true, false));
        assertThat(publication
                        .publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null)
                        .ready())
                .isFalse();
        assertThat(judging.readinessCalls.get()).isOne();
        assertThat(judging.admin).isEqualTo(TestCallTokens.ADMIN);
        assertThat(judging.transactionObserved.get()).isFalse();
        judging.perLanguage.put("c", readiness(true, true, true));
        var check = publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null);
        assertThat(check.ready()).isTrue();
        assertThat(check.languages())
                .extracting(AdminProblemDtos.PublishLanguageCheck::ready)
                .containsExactly(false, true);
        publication.publish(fixture.problemId(), saved.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(judging.readinessCalls.get()).isEqualTo(3);
        assertThat(languageAvailability.ready(saved.slug(), null).items())
                .extracting(com.cherryoj.problemservice.api.PublicProblemDtos.ProblemLanguage::id)
                .containsExactly("c");
        assertThat(judging.readinessCalls.get()).isEqualTo(4);
        var override = calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("c", 1_000_000L, 64_000_000L, null, "reference", "OVERRIDE"),
                TestCallTokens.ADMIN,
                null,
                ACTOR);
        assertThat(override.kind()).isEqualTo("OVERRIDE");
        assertThat(judging.calibration.kind()).isEqualTo("OVERRIDE");
        judging.perLanguage.put("c", readiness(false, false, true));
        assertThat(languageAvailability.ready(saved.slug(), null).items()).isEmpty();
        assertThat(admin.getProblem(fixture.problemId()).visibility()).isEqualTo(Visibility.PUBLIC);
    }

    @Test
    void afterEditingDataLimitsAndBothReadinessQueriesUseTheSameCaseCountAndDigest() throws Exception {
        Fixture fixture = fixture("budget");
        String id = fixture.problemId();
        var current = testData.edit(
                id,
                new EditTestDataRequest(
                        fixture.digest(),
                        List.of(new EditedCase("1", null, "1 2", "3"), new EditedCase("2", null, "21 22", "43"))),
                ACTOR);
        calibration.setLimits(
                id,
                new LimitRequests.SetProblemLimitsRequest("cpp", "BASE", 1, 2, null, current.digest(), null),
                TestCallTokens.ADMIN,
                null);
        assertThat(judging.savedLimits.testDataDigest()).isEqualTo(current.digest());
        assertThat(judging.savedLimits.testcaseCount()).isEqualTo(2);
        assertThat(judging.savedLimits.maxTestcaseIoBytes()).isEqualTo(7);
        calibration.calibrate(
                id, new CalibrateProblemRequest("cpp", 1, 2, null, "reference"), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(judging.calibration.testcaseCount()).isEqualTo(2);
        assertThat(judging.calibration.testDataDigest()).isEqualTo(current.digest());

        var expected = new JudgingDtos.ProblemReadinessRequest(id, current.digest(), 2, 7, List.of("cpp"));
        var checks = new ArrayList<>(readiness(true, true, true).checks());
        var reason = "整题执行预算超限，请减少测试点或调低单点时间。";
        checks.removeIf(check -> check.code() == ReadinessCode.EXECUTION_BUDGET);
        checks.addFirst(new JudgingDtos.ReadinessCheck(ReadinessCode.EXECUTION_BUDGET, false, reason));
        var overBudget = new JudgingDtos.Readiness(false, checks, null);
        judging.perLanguage.put("cpp", overBudget);
        var check = publication.publishCheck(id, TestCallTokens.ADMIN, null);
        assertThat(judging.readinessRequest).isEqualTo(expected);
        assertThat(check.ready()).isFalse();
        assertThat(check.checks())
                .hasSize(6)
                .contains(new AdminProblemDtos.PublishCheckItem(PublishCheckCode.CALIBRATION, false, reason));
        assertThat(check.languages().getFirst().checks())
                .hasSize(3)
                .contains(new AdminProblemDtos.PublishCheckItem(PublishCheckCode.CALIBRATION, false, reason));
        var draft = admin.getProblem(id);
        assertThatThrownBy(() -> publication.publish(id, draft.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.getMessage()).contains("整题执行预算");
                });

        judging.perLanguage.clear();
        var published = publication.publish(id, draft.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        judging.readinessRequest = null;
        judging.perLanguage.put("cpp", overBudget);
        assertThat(languageAvailability.ready(published.slug(), null).items()).isEmpty();
        assertThat(judging.readinessRequest).isEqualTo(expected);
    }

    @Test
    void bothReadinessConsumersRejectMissingDuplicateAndContradictoryBudgetChecks() throws Exception {
        Fixture fixture = fixture("budget-shape");
        var published =
                publication.publish(fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        var valid = readiness(true, true, true);
        var missing = valid.checks().stream()
                .filter(check -> check.code() != ReadinessCode.EXECUTION_BUDGET)
                .toList();
        var duplicate = new ArrayList<>(missing);
        duplicate.add(missing.getFirst());
        var contradictory = new ArrayList<>(missing);
        contradictory.add(new JudgingDtos.ReadinessCheck(ReadinessCode.EXECUTION_BUDGET, false, "over budget"));
        for (var malformed : List.of(
                new JudgingDtos.Readiness(true, missing, valid.executionProfile()),
                new JudgingDtos.Readiness(true, duplicate, valid.executionProfile()),
                new JudgingDtos.Readiness(true, contradictory, valid.executionProfile()),
                new JudgingDtos.Readiness(false, valid.checks(), null))) {
            judging.perLanguage.put("cpp", malformed);
            assertThatThrownBy(() -> publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
            assertThatThrownBy(() -> languageAvailability.ready(published.slug(), null))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
        }
    }

    @Test
    void missingOrReorderedBatchRowsCannotPublishEvenWhenEveryReturnedLanguageIsReady() throws Exception {
        var fixture = fixture("invalid-batch");
        var saved = admin.replaceLanguages(
                fixture.problemId(),
                new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                        fixture.rowVersion(),
                        List.of(
                                new AdminProblemDtos.ProblemLanguageInput("cpp", "cpp starter", null),
                                new AdminProblemDtos.ProblemLanguageInput("c", "c starter", null))),
                ACTOR);
        var cpp = new JudgingDtos.AdminLanguageReadiness("cpp", readiness(true, true, true));
        var c = new JudgingDtos.AdminLanguageReadiness("c", readiness(true, true, true));
        var conflicts = new java.util.ArrayList<>(cpp.readiness().checks());
        conflicts.add(new JudgingDtos.ReadinessCheck(ReadinessCode.CALIBRATION, false, "expired"));
        var inconsistent =
                new JudgingDtos.AdminLanguageReadiness("cpp", new JudgingDtos.Readiness(false, conflicts, null));
        for (var rows : List.of(
                List.of(inconsistent, c),
                List.of(cpp),
                List.of(c, cpp),
                List.of(cpp, cpp),
                List.of(cpp, new JudgingDtos.AdminLanguageReadiness("c", null)))) {
            judging.invalidBatch = new JudgingDtos.AdminReadinessBatch(rows);
            assertThatThrownBy(() -> publication.publish(
                            fixture.problemId(), saved.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            error -> assertThat(error.code()).isEqualTo("JUDGING_INVALID_RESPONSE"));
        }
        assertThat(admin.getProblem(fixture.problemId()).visibility()).isEqualTo(Visibility.PRIVATE);
    }

    @Test
    void languageReplacementIsAtomicAndRejectsDuplicatesUnknownIdsAndStaleVersions() throws Exception {
        Fixture fixture = coreFixture("multi-config", DRIVER);
        var initial = admin.getProblem(fixture.problemId());
        LocalDateTime templateAt = jdbc.queryForObject(
                "SELECT judge_template_updated_at FROM problem_language WHERE problem_id=UUID_TO_BIN(?) AND language_id='cpp'",
                LocalDateTime.class,
                fixture.problemId());
        var input = new AdminProblemDtos.ProblemLanguageInput("cpp", "starter", DRIVER);
        assertThatThrownBy(() -> admin.replaceLanguages(
                        fixture.problemId(),
                        new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                                initial.rowVersion(), List.of(input, input)),
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("DUPLICATE_LANGUAGE"));
        assertThat(admin.getProblem(fixture.problemId()).rowVersion()).isEqualTo(initial.rowVersion());
        assertThatThrownBy(() -> admin.replaceLanguages(
                        fixture.problemId(),
                        new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                                initial.rowVersion(),
                                List.of(new AdminProblemDtos.ProblemLanguageInput("unknown", "", null))),
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("UNSUPPORTED_LANGUAGE"));
        var changed = admin.replaceLanguages(
                fixture.problemId(),
                new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                        initial.rowVersion(),
                        List.of(input, new AdminProblemDtos.ProblemLanguageInput("c", "int add(int a,int b);", null))),
                ACTOR);
        assertThat(changed.allowedLanguages())
                .extracting(AdminProblemDtos.Language::id)
                .containsExactly("cpp", "c");
        assertThat(jdbc.queryForObject(
                        "SELECT judge_template_updated_at FROM problem_language WHERE problem_id=UUID_TO_BIN(?) AND language_id='cpp'",
                        LocalDateTime.class,
                        fixture.problemId()))
                .isEqualTo(templateAt);
        assertThat(publication
                        .publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null)
                        .ready())
                .isTrue();
        assertThatThrownBy(() -> admin.replaceLanguages(
                        fixture.problemId(),
                        new AdminProblemDtos.ReplaceProblemLanguagesRequest(initial.rowVersion(), List.of(input)),
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("ROW_VERSION_CONFLICT"));
        assertThatThrownBy(() -> calibration.calibrate(
                        fixture.problemId(),
                        new CalibrateProblemRequest("c", 1, 1, null, "reference", "OVERRIDE"),
                        TestCallTokens.ADMIN,
                        null,
                        ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT"));
    }

    private static JudgingDtos.Readiness readiness(boolean online, boolean supported, boolean calibrated) {
        return new JudgingDtos.Readiness(
                online && supported && calibrated,
                List.of(
                        new JudgingDtos.ReadinessCheck(ReadinessCode.ONLINE_JUDGE_NODE, online, "node"),
                        new JudgingDtos.ReadinessCheck(ReadinessCode.LANGUAGE, supported, "language"),
                        new JudgingDtos.ReadinessCheck(ReadinessCode.CALIBRATION, calibrated, "calibration"),
                        new JudgingDtos.ReadinessCheck(ReadinessCode.LIMIT_MODEL, true, "model"),
                        new JudgingDtos.ReadinessCheck(ReadinessCode.EXECUTION_BUDGET, calibrated, "budget")),
                online && supported && calibrated
                        ? new JudgingDtos.ResolvedLanguageLimits(
                                UUID.randomUUID().toString(), 1, 1, null, "BASE", null, null)
                        : null);
    }

    @Test
    void aCoreProblemNeedsADriverBeforeItCanBePublished() throws Exception {
        Fixture fixture = coreFixture("core-no-driver", null);

        var check = publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null);

        assertThat(check.ready()).isFalse();
        assertThat(check.checks())
                .filteredOn(item -> item.code() == PublishCheckCode.LANGUAGE)
                .singleElement()
                .satisfies(item -> {
                    assertThat(item.passed()).isFalse();
                    assertThat(item.message()).contains("驱动代码");
                });
        assertThatThrownBy(() -> calibration.calibrate(
                        fixture.problemId(),
                        new CalibrateProblemRequest("cpp", 1, 1, null, "class Solution {};"),
                        TestCallTokens.ADMIN,
                        null,
                        ACTOR))
                .isInstanceOf(ProblemApiException.class);
        assertThat(judging.calibrateCalls.get()).isZero();
    }

    @Test
    void publishCheckSuggestsRecalibrationOnlyWhenTheDriverOrPrefixChangedAfterTheCalibration() throws Exception {
        Fixture fixture = coreFixture("core-hint", DRIVER);
        LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);

        judging.calibratedAt = now.plusHours(1);
        assertThat(calibrationItem(fixture).message()).doesNotContain("建议重新检查");

        judging.calibratedAt = now.minusHours(1);
        var stale = calibrationItem(fixture);
        // 只是提示：标定仍然有效，检查照常通过
        assertThat(stale.passed()).isTrue();
        assertThat(stale.message()).contains("驱动代码在上次设置运行限制后修改过，建议重新检查");

        jdbc.update(
                "UPDATE problem_language SET judge_template_updated_at = ? WHERE problem_id = UUID_TO_BIN(?)",
                now.minusDays(2),
                fixture.problemId());
        LocalDateTime prefixUpdatedAt =
                jdbc.queryForObject("SELECT updated_at FROM language WHERE language_id = 'cpp'", LocalDateTime.class);
        try {
            jdbc.update("UPDATE language SET updated_at = ? WHERE language_id = 'cpp'", now);
            assertThat(calibrationItem(fixture).message()).contains("前缀代码在上次设置运行限制后修改过");
        } finally {
            jdbc.update("UPDATE language SET updated_at = ? WHERE language_id = 'cpp'", prefixUpdatedAt);
        }
    }

    @Test
    void anAcmProblemNeverGetsTheRecalibrationHint() throws Exception {
        Fixture fixture = fixture("acm-hint");
        judging.calibratedAt = LocalDateTime.now(ZoneOffset.UTC).minusYears(1);

        assertThat(calibrationItem(fixture).message()).doesNotContain("建议重新检查");
    }

    private AdminProblemDtos.PublishCheckItem calibrationItem(Fixture fixture) {
        return publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null).checks().stream()
                .filter(item -> item.code() == PublishCheckCode.CALIBRATION)
                .findFirst()
                .orElseThrow();
    }

    private static final String CPP_PREFIX = "#include <bits/stdc++.h>\nusing namespace std;\n";
    private static final String DRIVER = "#include \"solution.cpp\"\nint main() { cout << Solution().add(1, 2); }\n";

    /** driver 为 null 时只建题不写驱动代码。 */
    private Fixture coreFixture(String prefix, String driver) throws Exception {
        return coreFixture(prefix, driver, "cpp", "class Solution {};");
    }

    private Fixture coreFixture(String prefix, String driver, String languageId, String starterCode) throws Exception {
        var problem = admin.create(
                new CreateProblemRequest(
                        prefix + "-" + UUID.randomUUID().toString().substring(0, 8),
                        "Core problem",
                        Difficulty.EASY,
                        CodeMode.CORE,
                        languageId),
                ACTOR);
        var saved = admin.update(
                problem.id(),
                new UpdateProblemRequest(
                        problem.slug(),
                        "Core problem",
                        "statement",
                        "input",
                        "output",
                        null,
                        null,
                        Difficulty.EASY,
                        List.of(),
                        List.of(new SampleInput(1, "1 2\n", "3\n", null)),
                        starterCode,
                        driver,
                        0),
                ACTOR);
        var uploaded = testData.upload(
                problem.id(),
                new MockMultipartFile(
                        "file",
                        "cases.zip",
                        "application/zip",
                        zip(Map.of("1.in", bytes("1 2\n"), "1.out", bytes("3\n")))),
                ACTOR,
                new PrivateBaseline(null));
        return new Fixture(
                problem.id(),
                uploaded.digest(),
                testData.forJudging(problem.id()).location(),
                saved.rowVersion());
    }

    private Fixture fixture(String prefix) throws Exception {
        return fixture(prefix, "cpp");
    }

    private Fixture fixture(String prefix, String languageId) throws Exception {
        var problem = admin.create(
                new CreateProblemRequest(
                        prefix + "-" + UUID.randomUUID().toString().substring(0, 8),
                        "Complete problem",
                        Difficulty.EASY,
                        CodeMode.ACM,
                        languageId),
                ACTOR);
        var saved = admin.update(
                problem.id(),
                new UpdateProblemRequest(
                        problem.slug(),
                        "Complete problem",
                        "statement",
                        "input",
                        "output",
                        "constraints",
                        null,
                        Difficulty.EASY,
                        List.of("math"),
                        List.of(new SampleInput(1, "1 2\n", "3\n", null)),
                        "int main() {}",
                        null,
                        0),
                ACTOR);
        var uploaded = testData.upload(
                problem.id(),
                new MockMultipartFile(
                        "file",
                        "cases.zip",
                        "application/zip",
                        zip(Map.of("1.in", bytes("1 2\n"), "1.out", bytes("3\n")))),
                ACTOR,
                new PrivateBaseline(null));
        String location = testData.forJudging(problem.id()).location();
        return new Fixture(problem.id(), uploaded.digest(), location, saved.rowVersion());
    }

    private static byte[] zip(Map<String, byte[]> entries) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (ZipArchiveOutputStream archive = new ZipArchiveOutputStream(output)) {
            for (var entry : entries.entrySet()) {
                archive.putArchiveEntry(new ZipArchiveEntry(entry.getKey()));
                archive.write(entry.getValue());
                archive.closeArchiveEntry();
            }
        }
        return output.toByteArray();
    }

    private static byte[] bytes(String value) {
        return value.getBytes(StandardCharsets.UTF_8);
    }

    private static Path temporaryRoot() {
        try {
            return Files.createTempDirectory("cherry-publication-");
        } catch (Exception error) {
            throw new ExceptionInInitializerError(error);
        }
    }

    record Fixture(String problemId, String digest, String location, long rowVersion) {}

    @TestConfiguration(proxyBeanMethods = false)
    static class FakeConfig {
        @Bean
        @Primary
        FakeJudgingClient fakeJudgingClient() {
            return new FakeJudgingClient();
        }
    }

    static final class FakeJudgingClient implements JudgingClient {
        final Map<String, JudgingDtos.Readiness> perLanguage = new java.util.HashMap<>();
        volatile JudgingDtos.PrepareLimitsRequest prepared;
        volatile Runnable onPrepare;
        volatile String lastLimitSetId;
        volatile boolean inUse;
        volatile RuntimeException usageFailure;

        @Override
        public void prepareLimits(JudgingDtos.PrepareLimitsRequest request, CallUser admin, String traceparent) {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive())
                    .isFalse();
            prepared = request;
            this.admin = admin;
            this.traceparent = traceparent;
            if (onPrepare != null) onPrepare.run();
        }

        @Override
        public boolean testDataInUse(String problemId, String digest) {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive())
                    .isFalse();
            if (usageFailure != null) throw usageFailure;
            return inUse;
        }

        @Override
        public JudgingDtos.LanguageLimitsList limits(
                String problemId,
                List<String> languageIds,
                String digest,
                long io,
                String limitSetId,
                CallUser admin,
                String traceparent) {
            lastLimitSetId = limitSetId;
            return new JudgingDtos.LanguageLimitsList(languageIds.stream()
                    .map(languageId -> new JudgingDtos.LanguageLimits(
                            languageId,
                            "cpp".equals(languageId) ? "BASE" : "DERIVED",
                            1_000_000L,
                            64_000_000L,
                            null,
                            "019c8e42-7f70-7000-8000-000000000010",
                            false,
                            false,
                            null,
                            savedLimits == null ? "BENCHMARK" : "MANUAL",
                            null))
                    .toList());
        }

        @Override
        public JudgingDtos.AdminReadinessBatch adminReadinessBatch(
                JudgingDtos.ProblemReadinessRequest request, String limitSetId, CallUser admin, String traceparent) {
            this.admin = admin;
            this.traceparent = traceparent;
            if (invalidBatch != null) return invalidBatch;
            return new JudgingDtos.AdminReadinessBatch(batch(request, limitSetId));
        }

        @Override
        public JudgingDtos.ProblemReadiness problemReadiness(
                JudgingDtos.ProblemReadinessRequest request, String limitSetId, String traceparent) {
            return new JudgingDtos.ProblemReadiness(batch(request, limitSetId).stream()
                    .map(row -> new JudgingDtos.ProblemLanguageReadiness(
                            row.languageId(),
                            row.readiness().ready(),
                            row.readiness().checks()))
                    .toList());
        }

        volatile CallUser admin;
        volatile String traceparent;
        volatile JudgingDtos.CalibrationRequest calibration;
        volatile JudgingDtos.OverrideRemoval revoked;
        volatile JudgingDtos.SetProblemLimitsRequest savedLimits;
        volatile Runnable afterSetLimits;
        volatile String readinessDigest;
        volatile JudgingDtos.ProblemReadinessRequest readinessRequest;
        volatile JudgingDtos.AdminReadinessBatch invalidBatch;
        volatile String calibrationStatus = "VALID";
        volatile String failedVerdict = "WA";
        volatile RuntimeException calibrationFailure;
        volatile boolean ready = true;
        volatile LocalDateTime calibratedAt;
        volatile CyclicBarrier readinessBarrier;
        volatile Runnable afterReadiness;
        final AtomicBoolean transactionObserved = new AtomicBoolean();
        final AtomicInteger calibrateCalls = new AtomicInteger();
        final AtomicInteger readinessCalls = new AtomicInteger();

        void reset() {
            perLanguage.clear();
            prepared = null;
            onPrepare = null;
            inUse = false;
            usageFailure = null;
            lastLimitSetId = null;
            admin = null;
            traceparent = null;
            calibration = null;
            revoked = null;
            savedLimits = null;
            afterSetLimits = null;
            readinessDigest = null;
            readinessRequest = null;
            invalidBatch = null;
            calibrationStatus = "VALID";
            calibrationFailure = null;
            ready = true;
            calibratedAt = null;
            readinessBarrier = null;
            afterReadiness = null;
            transactionObserved.set(false);
            calibrateCalls.set(0);
            readinessCalls.set(0);
        }

        @Override
        public void setLimits(
                JudgingDtos.SetProblemLimitsRequest target, String limitSetId, CallUser admin, String trace) {
            transactionObserved.set(TransactionSynchronizationManager.isActualTransactionActive());
            if (calibrationFailure != null) throw calibrationFailure;
            lastLimitSetId = limitSetId;
            savedLimits = target;
            this.admin = admin;
            traceparent = trace;
            if (afterSetLimits != null) afterSetLimits.run();
        }

        @Override
        public void revokeOverride(
                JudgingDtos.OverrideRemoval target, String limitSetId, CallUser admin, String trace) {
            transactionObserved.set(TransactionSynchronizationManager.isActualTransactionActive());
            if (calibrationFailure != null) throw calibrationFailure;
            lastLimitSetId = limitSetId;
            revoked = target;
            this.admin = admin;
            traceparent = trace;
        }

        @Override
        public JudgingDtos.Calibration calibrate(
                JudgingDtos.CalibrationRequest request, String limitSetId, CallUser admin, String trace) {
            calibrateCalls.incrementAndGet();
            if (TransactionSynchronizationManager.isActualTransactionActive()) transactionObserved.set(true);
            if (calibrationFailure != null) throw calibrationFailure;
            lastLimitSetId = limitSetId;
            calibration = request;
            this.admin = admin;
            traceparent = trace;
            LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
            String verdict = "VALID".equals(calibrationStatus) ? "AC" : failedVerdict;
            return new JudgingDtos.Calibration(
                    UUID.randomUUID().toString(),
                    request.problemId(),
                    request.languageId(),
                    request.kind(),
                    calibrationStatus,
                    request.cpuNs(),
                    request.memoryBytes(),
                    request.clockNs(),
                    request.testDataDigest(),
                    new JudgingDtos.BenchmarkSummary("a".repeat(64), verdict, 1L, 1L, 1L),
                    "VALID".equals(calibrationStatus) ? null : "REFERENCE_NOT_ACCEPTED",
                    now,
                    now,
                    1);
        }

        @Override
        public JudgingDtos.Readiness readiness(
                String problemId,
                String languageId,
                String testDataDigest,
                long maxTestcaseIoBytes,
                int testcaseCount,
                String limitSetId,
                CallUser admin,
                String trace) {
            throw new AssertionError("公开检查应一次查询所有语言");
        }

        private List<JudgingDtos.AdminLanguageReadiness> batch(
                JudgingDtos.ProblemReadinessRequest request, String limitSetId) {
            lastLimitSetId = limitSetId;
            readinessCalls.incrementAndGet();
            if (TransactionSynchronizationManager.isActualTransactionActive()) transactionObserved.set(true);
            readinessDigest = request.testDataDigest();
            readinessRequest = request;
            if (readinessBarrier != null) {
                try {
                    readinessBarrier.await(10, TimeUnit.SECONDS);
                } catch (Exception error) {
                    throw new IllegalStateException(error);
                }
            }
            var result = new JudgingDtos.Readiness(
                    ready,
                    List.of(
                            new JudgingDtos.ReadinessCheck(ReadinessCode.ONLINE_JUDGE_NODE, true, "Node online."),
                            new JudgingDtos.ReadinessCheck(ReadinessCode.LANGUAGE, true, "Language ready."),
                            new JudgingDtos.ReadinessCheck(ReadinessCode.LIMIT_MODEL, true, "Language limits ready."),
                            new JudgingDtos.ReadinessCheck(ReadinessCode.EXECUTION_BUDGET, ready, "Execution budget."),
                            new JudgingDtos.ReadinessCheck(
                                    ReadinessCode.CALIBRATION,
                                    ready,
                                    ready ? "Calibration ready." : "Calibration missing.")),
                    ready
                            ? new JudgingDtos.ResolvedLanguageLimits(
                                    UUID.randomUUID().toString(), 1, 1, null, "BASE", null, calibratedAt)
                            : null);
            if (afterReadiness != null) afterReadiness.run();
            return request.languageIds().stream()
                    .map(id -> new JudgingDtos.AdminLanguageReadiness(id, perLanguage.getOrDefault(id, result)))
                    .toList();
        }
    }
}
