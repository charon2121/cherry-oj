package com.cherryoj.problemservice.persistence;

import static com.cherryoj.problemservice.persistence.ProblemFixtures.ACTOR;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.identity.token.CallUser;
import com.cherryoj.identity.token.testing.TestCallTokens;
import com.cherryoj.problemservice.api.AdminProblemDtos;
import com.cherryoj.problemservice.api.AdminProblemDtos.CalibrateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.CodeMode;
import com.cherryoj.problemservice.api.AdminProblemDtos.CreateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.Difficulty;
import com.cherryoj.problemservice.api.AdminProblemDtos.SampleInput;
import com.cherryoj.problemservice.api.AdminProblemDtos.UpdateProblemRequest;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.application.AdminProblemService;
import com.cherryoj.problemservice.application.ProblemCalibrationService;
import com.cherryoj.problemservice.application.ProblemPublicationService;
import com.cherryoj.problemservice.application.TestDataService;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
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
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

@org.springframework.test.context.ActiveProfiles("test")
@SpringBootTest
@Import(ProblemPublicationIntegrationTests.FakeConfig.class)
@Testcontainers(disabledWithoutDocker = true)
class ProblemPublicationIntegrationTests {
    private static final Path STORAGE_ROOT = temporaryRoot();

    @Container
    static final MySQLContainer<?> MYSQL = new MySQLContainer<>("mysql:8.4")
            .withDatabaseName("cherry_oj_problem_publication")
            .withUsername("cherry")
            .withPassword("test-password");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
        registry.add("cherry.problem.test-data.root", () -> STORAGE_ROOT.toString());
        registry.add("cherry.problem.test-data.recovery-enabled", () -> "false");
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

        assertThat(result.status()).isEqualTo(AdminProblemDtos.CalibrationStatus.VALID);
        assertThat(result.problemId()).isEqualTo(fixture.problemId());
        assertThat(result.testDataDigest()).isEqualTo(fixture.digest());
        // 标定用的是题目当前的地址与指纹，judging-service 据此跑参考解并核对判题结果里的指纹
        assertThat(judging.calibration.testDataLocation()).isEqualTo(fixture.location());
        assertThat(judging.calibration.testDataDigest()).isEqualTo(fixture.digest());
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
    void aRejectedReferenceIsReportedAndAudited() throws Exception {
        Fixture fixture = fixture("failed");
        judging.calibrationStatus = "FAILED";

        var result = calibration.calibrate(
                fixture.problemId(),
                new CalibrateProblemRequest("cpp", 1, 1, null, "reference"),
                TestCallTokens.ADMIN,
                null,
                ACTOR);

        assertThat(result.status()).isEqualTo(AdminProblemDtos.CalibrationStatus.FAILED);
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
        assertThatThrownBy(() -> publication.publish(
                        fixture.problemId(), fixture.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        error -> assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT"));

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

        var hidden = publication.unpublish(fixture.problemId(), published.rowVersion(), ACTOR);
        assertThat(hidden.visibility()).isEqualTo(Visibility.PRIVATE);
        assertThat(hidden.publishedAt()).isEqualTo(published.publishedAt());
        var again = publication.publish(fixture.problemId(), hidden.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(again.visibility()).isEqualTo(Visibility.PUBLIC);
        assertThat(again.publishedAt()).isEqualTo(published.publishedAt());
        assertThat(count(fixture.problemId(), "PROBLEM_UNPUBLISHED")).isEqualTo(1);
    }

    @Test
    void publicationAndLiveEditsRequireContentEvenForLegacyEmptySamples() throws Exception {
        Fixture fixture = fixture("publish-samples");
        var emptyInput = new SampleInput(1, "", "answer\n", null);
        var whitespaceInput = new SampleInput(3, " \t\n", "\n ", null);
        var draft = saveSamples(
                fixture.problemId(), List.of(emptyInput, new SampleInput(2, "", "", null), whitespaceInput));
        jdbc.update(
                "UPDATE problem_sample SET intentionally_empty = TRUE WHERE problem_id = UUID_TO_BIN(?) AND ordinal = 2",
                fixture.problemId());
        assertThat(admin.getProblem(fixture.problemId()).samples()).isEqualTo(draft.samples());

        var check = publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null);
        assertThat(check.ready()).isFalse();
        assertThat(check.checks())
                .filteredOn(item -> !item.passed())
                .singleElement()
                .satisfies(item -> {
                    assertThat(item.code()).isEqualTo(AdminProblemDtos.PublishCheckCode.SAMPLES);
                    assertThat(item.message()).contains("样例 2").doesNotContain("1、", "、3");
                });
        assertThatThrownBy(() ->
                        publication.publish(fixture.problemId(), draft.rowVersion(), TestCallTokens.ADMIN, null, ACTOR))
                .isInstanceOfSatisfying(ProblemApiException.class, error -> {
                    assertThat(error.code()).isEqualTo("RESOURCE_STATE_CONFLICT");
                    assertThat(error.getMessage()).contains("公开检查未通过");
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
                .satisfies(item -> assertThat(item.message()).contains("没有上传"));
        assertThat(judging.readinessCalls.get()).isZero();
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
                        ACTOR);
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
        judging.perLanguage.put("c", readiness(true, true, true));
        var check = publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null);
        assertThat(check.ready()).isTrue();
        assertThat(check.languages())
                .extracting(AdminProblemDtos.PublishLanguageCheck::ready)
                .containsExactly(false, true);
        publication.publish(fixture.problemId(), saved.rowVersion(), TestCallTokens.ADMIN, null, ACTOR);
        assertThat(languageAvailability.ready(saved.slug(), null).items())
                .extracting(com.cherryoj.problemservice.api.PublicProblemDtos.ProblemLanguage::id)
                .containsExactly("c");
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
                        new JudgingDtos.ReadinessCheck("ONLINE_JUDGE_NODE", online, "node"),
                        new JudgingDtos.ReadinessCheck("LANGUAGE", supported, "language"),
                        new JudgingDtos.ReadinessCheck("CALIBRATION", calibrated, "calibration"),
                        new JudgingDtos.ReadinessCheck("LIMIT_MODEL", true, "model")),
                null);
    }

    @Test
    void aCoreProblemNeedsADriverBeforeItCanBePublished() throws Exception {
        Fixture fixture = coreFixture("core-no-driver", null);

        var check = publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null);

        assertThat(check.ready()).isFalse();
        assertThat(check.checks())
                .filteredOn(item -> item.code() == AdminProblemDtos.PublishCheckCode.LANGUAGE)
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
        assertThat(calibrationItem(fixture).message()).doesNotContain("建议重新标定");

        judging.calibratedAt = now.minusHours(1);
        var stale = calibrationItem(fixture);
        // 只是提示：标定仍然有效，检查照常通过
        assertThat(stale.passed()).isTrue();
        assertThat(stale.message()).contains("驱动代码在最近一次标定后修改过，建议重新标定");

        jdbc.update(
                "UPDATE problem_language SET judge_template_updated_at = ? WHERE problem_id = UUID_TO_BIN(?)",
                now.minusDays(2),
                fixture.problemId());
        LocalDateTime prefixUpdatedAt =
                jdbc.queryForObject("SELECT updated_at FROM language WHERE language_id = 'cpp'", LocalDateTime.class);
        try {
            jdbc.update("UPDATE language SET updated_at = ? WHERE language_id = 'cpp'", now);
            assertThat(calibrationItem(fixture).message()).contains("前缀代码在最近一次标定后修改过");
        } finally {
            jdbc.update("UPDATE language SET updated_at = ? WHERE language_id = 'cpp'", prefixUpdatedAt);
        }
    }

    @Test
    void anAcmProblemNeverGetsTheRecalibrationHint() throws Exception {
        Fixture fixture = fixture("acm-hint");
        judging.calibratedAt = LocalDateTime.now(ZoneOffset.UTC).minusYears(1);

        assertThat(calibrationItem(fixture).message()).doesNotContain("建议重新标定");
    }

    private AdminProblemDtos.PublishCheckItem calibrationItem(Fixture fixture) {
        return publication.publishCheck(fixture.problemId(), TestCallTokens.ADMIN, null).checks().stream()
                .filter(item -> item.code() == AdminProblemDtos.PublishCheckCode.CALIBRATION)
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
                ACTOR);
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
                ACTOR);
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

        @Override
        public JudgingDtos.LanguageLimitsList limits(
                String problemId,
                List<String> languageIds,
                String digest,
                long io,
                CallUser admin,
                String traceparent) {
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
                            null))
                    .toList());
        }

        @Override
        public JudgingDtos.ProblemReadiness problemReadiness(
                JudgingDtos.ProblemReadinessRequest request, String traceparent) {
            return new JudgingDtos.ProblemReadiness(request.languageIds().stream()
                    .map(languageId -> {
                        var value = readiness(
                                request.problemId(),
                                languageId,
                                request.testDataDigest(),
                                request.maxTestcaseIoBytes(),
                                null,
                                traceparent);
                        return new JudgingDtos.ProblemLanguageReadiness(languageId, value.ready(), value.checks());
                    })
                    .toList());
        }

        volatile CallUser admin;
        volatile String traceparent;
        volatile JudgingDtos.CalibrationRequest calibration;
        volatile String readinessDigest;
        volatile String calibrationStatus = "VALID";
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
            admin = null;
            traceparent = null;
            calibration = null;
            readinessDigest = null;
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
        public JudgingDtos.Calibration calibrate(JudgingDtos.CalibrationRequest request, CallUser admin, String trace) {
            calibrateCalls.incrementAndGet();
            if (TransactionSynchronizationManager.isActualTransactionActive()) transactionObserved.set(true);
            if (calibrationFailure != null) throw calibrationFailure;
            calibration = request;
            this.admin = admin;
            traceparent = trace;
            LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
            String verdict = "VALID".equals(calibrationStatus) ? "AC" : "WA";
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
                CallUser admin,
                String trace) {
            readinessCalls.incrementAndGet();
            if (TransactionSynchronizationManager.isActualTransactionActive()) transactionObserved.set(true);
            readinessDigest = testDataDigest;
            if (perLanguage.containsKey(languageId)) return perLanguage.get(languageId);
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
                            new JudgingDtos.ReadinessCheck("ONLINE_JUDGE_NODE", true, "Node online."),
                            new JudgingDtos.ReadinessCheck("LANGUAGE", true, "Language ready."),
                            new JudgingDtos.ReadinessCheck("LIMIT_MODEL", true, "Language limits ready."),
                            new JudgingDtos.ReadinessCheck(
                                    "CALIBRATION", ready, ready ? "Calibration ready." : "Calibration missing.")),
                    ready
                            ? new JudgingDtos.ResolvedLanguageLimits(
                                    UUID.randomUUID().toString(), 1, 1, null, "BASE", null, calibratedAt)
                            : null);
            if (afterReadiness != null) afterReadiness.run();
            return result;
        }
    }
}
