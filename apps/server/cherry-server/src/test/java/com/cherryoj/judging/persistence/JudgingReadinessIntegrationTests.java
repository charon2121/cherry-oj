package com.cherryoj.judging.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.cherryoj.contract.States.ReadinessCode;
import com.cherryoj.contract.judging.JudgingDtos.CalibrationRequest;
import com.cherryoj.contract.judging.JudgingDtos.OverrideRemoval;
import com.cherryoj.contract.judging.JudgingDtos.PrepareLimitsRequest;
import com.cherryoj.contract.judging.JudgingDtos.ProblemReadinessRequest;
import com.cherryoj.contract.judging.JudgingDtos.SetProblemLimitsRequest;
import com.cherryoj.contract.judging.ProblemTestData;
import com.cherryoj.error.FailureKind;
import com.cherryoj.judging.api.JudgeNodeDtos.Registration;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.CalibrationService;
import com.cherryoj.judging.application.JudgeNodeRegistry;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.application.JudgingReadinessService;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.limits.LimitModel;
import com.cherryoj.judging.problem.ProblemTestDataClient;
import com.cherryoj.judging.problem.ProblemTestDataException;
import com.cherryoj.server.CherryServer;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.annotation.Transactional;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

/** 标定与就绪判定：标定按「题目 × 语言」记录并带测试数据指纹，判题结果由模拟网关给出。 */
@DirtiesContext
@SpringBootTest(
        classes = CherryServer.class,
        properties = {
            "cherry.judging.node.enabled=true",
            "cherry.judging.node.control-token=test-only-node-control-token",
            "cherry.problem.test-data.root=${java.io.tmpdir}/cherry-nodes-${random.uuid}"
        })
@Testcontainers(disabledWithoutDocker = true)
class JudgingReadinessIntegrationTests {
    private static final String ACTOR = "019c8e42-7f70-7000-8000-000000000001";
    private static final String SESSION = UUID.randomUUID().toString();
    private static final String DIGEST = "a".repeat(64);
    private static final String LOCATION = "/data/problems/p";

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
    }

    @Autowired
    JudgingReadinessService service;

    @Autowired
    CalibrationService calibrations;

    @Autowired
    JudgeNodeRegistry registry;

    @Autowired
    JudgeNodeRouter router;

    @Autowired
    JdbcTemplate jdbc;

    @MockitoBean
    JudgeGateway judge;

    @MockitoBean
    ProblemTestDataClient testData;

    /** cpp 用真实参数；python 默认没有参数，个别用例给它一组 Java 那样的参数来走推导。 */
    @MockitoSpyBean
    LanguageCatalog languages;

    private static final LimitModel JAVA_LIKE = new LimitModel(3200, null, 280_000_000L, 0, 1250, 40L << 20, false);

    @BeforeEach
    void onlineNode() {
        // 测试用的无模型语言没有登记在真实语言目录，显式声明其编译策略。
        doReturn(false).when(languages).requiresCompilation("python");
        jdbc.update("UPDATE judge_node SET cooldown_until=NULL");
        jdbc.update("DELETE FROM judging_audit_event");
        jdbc.update("UPDATE language_calibration SET supersedes_id = NULL");
        jdbc.update("DELETE FROM language_calibration");
        registry.register(
                new Registration("node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp"), 1, 8, 10));
    }

    @Test
    @Transactional
    void readingOneOrThirtyTwoLanguagesUsesOneLimitsQueryAndOneAdditionalNodeQuery() {
        String problem = UUID.randomUUID().toString();
        calibrations.setLimits(manual(problem, "cpp", "BASE", DIGEST, null), ACTOR, null);
        registry.register(
                new Registration("node-readiness", SESSION, "http://127.0.0.1:15051", List.of("java"), 1, 8, 10));
        var languages = new ArrayList<>(List.of("java", "c"));
        for (int i = 2; i < 32; i++) languages.add("lang-" + i);
        // cpp 基准不在开放语言中，java 仍可推导；c 有推导值但没节点。
        for (var ids : List.of(List.of("java"), languages)) {
            long before = selects();
            var limits = service.limits(problem, ids, DIGEST, 0).languages();
            assertThat(selects() - before).isEqualTo(1);
            assertThat(limits).extracting(row -> row.languageId()).containsExactlyElementsOf(ids);
            assertThat(limits.getFirst().limitSource()).isEqualTo("DERIVED");

            before = selects();
            var batch = service.readinessBatch(new ProblemReadinessRequest(problem, DIGEST, 1, 0L, ids), null)
                    .languages();
            assertThat(selects() - before).isEqualTo(2);
            assertThat(batch).extracting(row -> row.languageId()).containsExactlyElementsOf(ids);
            assertThat(batch.getFirst().readiness()).isEqualTo(service.readiness(problem, "java", DIGEST, 1, 0, null));
            assertThat(batch.getFirst().readiness().ready()).isTrue();
            if (ids.size() > 1) {
                var offline = batch.get(1).readiness();
                assertThat(offline.ready()).isFalse();
                assertThat(offline.checks())
                        .extracting(check -> check.passed())
                        .containsExactly(true, false, true, true, true);
            }
        }
    }

    @Test
    @Transactional
    void preparationLocksTheBaseAndAllOpenLanguagesInTwoQueries() {
        String problem = UUID.randomUUID().toString();
        calibrations.setLimits(manual(problem, "cpp", "BASE", DIGEST, null), ACTOR, null);
        var ids = new ArrayList<>(List.of("cpp"));
        for (int i = 1; i < 32; i++) ids.add("lang-" + i);
        var base =
                service.limits(problem, ids, DIGEST, 0).languages().getFirst().calibrationId();
        for (var languages : List.of(List.of("cpp"), ids)) {
            var group = UUID.randomUUID().toString();
            var request = new PrepareLimitsRequest(
                    problem, group, null, DIGEST, "b".repeat(64), 1, 0, languages, List.of(base));
            long before = selects();
            calibrations.prepareLimits(request, ACTOR, null);
            // 基准和开放语言之外，新组号占用检查和运行中标定检查各读一次。
            assertThat(selects() - before).isEqualTo(4);
            var copy = service.limits(problem, languages, request.testDataDigest(), 0, group)
                    .languages();
            assertThat(copy.getFirst().calibrationId()).isNotNull().isNotEqualTo(base);
            assertThat(copy).hasSize(languages.size());
        }
    }

    // 测试事务固定一条连接，按当前 MySQL 会话计数，避免将后台任务的查询算入。
    private long selects() {
        return jdbc.queryForObject("SHOW SESSION STATUS LIKE 'Com_select'", (rs, ignored) -> rs.getLong(2));
    }

    @ParameterizedTest
    @CsvSource({"PE,PE", "OLE,OLE", "SE,SE", "RAN,SE", "UNKNOWN,SE"})
    @Transactional
    void onlySystemFailuresCoolDownTheNodeDuringCalibration(String returned, String expected) throws Exception {
        String problem = UUID.randomUUID().toString();
        for (int i = 0; i < 2; i++) {
            registry.register(new Registration(
                    "node-" + UUID.randomUUID(),
                    UUID.randomUUID().toString(),
                    "http://127.0.0.1:1505" + (i + 2),
                    List.of("c"),
                    1,
                    8,
                    10));
        }
        when(judge.judge(anyString(), any(), any())).thenReturn(new JudgeGateway.JudgeResult(returned, 1L, 2L, 0));
        var failed = calibrations.calibrate(
                request(problem, "c", "OVERRIDE", DIGEST, 1_000_000_000L, 256L << 20), ACTOR, null);
        assertThat(failed.status()).isEqualTo("FAILED");
        assertThat(failed.benchmarkSummary().verdict()).isEqualTo(expected);
        assertThat(failed.errorMessage()).isEqualTo("REFERENCE_" + expected);
        var selected = new HashSet<String>();
        for (int i = 0; i < 2; i++) {
            try (var lease = router.acquire("c", JudgeNodeRouter.Workload.FORMAL)) {
                selected.add(lease.node().nodeId());
            }
        }
        assertThat(selected).hasSize(expected.equals("SE") ? 1 : 2);
    }

    @Test
    void preparationKeepsBothSetsIndependentAndCopiesOnlyDirectLimitsAsManual() throws Exception {
        String problem = UUID.randomUUID().toString();
        String group = UUID.randomUUID().toString();
        String fresh = "b".repeat(64);
        var ids = List.of("cpp", "java", "c");
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST), ac(fresh));
        String base = calibrations
                .calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null)
                .id();
        calibrations.setLimits(manual(problem, "java", "OVERRIDE", DIGEST, base), ACTOR, null);
        var before = service.limits(problem, ids, DIGEST, 0).languages();
        var request = new PrepareLimitsRequest(
                problem,
                group,
                null,
                DIGEST,
                fresh,
                2,
                10L,
                ids,
                List.of(before.get(1).calibrationId(), base));
        calibrations.prepareLimits(request, ACTOR, null);
        assertThat(service.limits(problem, ids, DIGEST, 0).languages()).isEqualTo(before);
        assertThat(service.readiness(problem, "cpp", fresh, 1, 10, null).executionProfile())
                .isNull();
        var prepared = service.limits(problem, ids, fresh, 10, group).languages();
        assertThat(prepared).extracting(row -> row.limitSource()).containsExactly("BASE", "OVERRIDE", "DERIVED");
        assertThat(prepared).allMatch(row -> "MANUAL".equals(row.method()));
        var next = prepared.getFirst().calibrationId();
        assertThat(next).isNotEqualTo(base);
        assertThat(prepared.getLast().calibrationId()).isEqualTo(next);
        assertThat(prepared.get(1).clockNs()).isEqualTo(before.get(1).clockNs());
        assertThat(service.readiness(problem, "cpp", fresh, 1, 10, group)
                        .executionProfile()
                        .calibrationId())
                .isEqualTo(next);
        assertThat(service.readiness(problem, "java", fresh, 1, 10, group).executionProfile())
                .isNull();
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM judging_audit_event WHERE action = 'MANUAL_LIMITS_PREPARED'",
                        Integer.class))
                .isEqualTo(2);
        assertPreparationConflict(request);

        // 晚到的原组基准修改、组内的撤销和重新标定不能写到另一组。
        calibrations.setLimits(manual(problem, "cpp", "BASE", DIGEST, base), ACTOR, null);
        assertThat(service.limits(problem, ids, fresh, 10, group).languages()).isEqualTo(prepared);
        var originalAfter = service.limits(problem, ids, DIGEST, 0);
        calibrations.revokeOverride(
                new OverrideRemoval(problem, "java", prepared.get(1).calibrationId(), fresh), ACTOR, null, group);
        var benchmark = calibrations.calibrate(calibration(problem, fresh, "// ref2"), ACTOR, null, group);
        assertThat(service.limits(problem, ids, fresh, 10, group).languages())
                .allMatch(row -> benchmark.id().equals(row.calibrationId()) && "BENCHMARK".equals(row.method()));
        assertThat(service.limits(problem, ids, DIGEST, 0)).isEqualTo(originalAfter);

        String again = UUID.randomUUID().toString();
        calibrations.prepareLimits(
                new PrepareLimitsRequest(problem, again, group, fresh, DIGEST, 1, 0, ids, List.of(benchmark.id())),
                ACTOR,
                null);
        assertThat(service.readiness(problem, "cpp", DIGEST, 1, 0, again)
                        .executionProfile()
                        .calibrationId())
                .isNotEqualTo(originalAfter.languages().getFirst().calibrationId());
    }

    @Test
    void missingOverrideHiddenBaseAndExcessiveDerivedBudgetLeaveNoPreparedRows() {
        String problem = UUID.randomUUID().toString();
        String group = UUID.randomUUID().toString();
        String fresh = "b".repeat(64);
        var ids = List.of("cpp", "c", "java");
        calibrations.setLimits(manual(problem, "cpp", "BASE", DIGEST, null), ACTOR, null);
        String base = service.readiness(problem, "cpp", DIGEST, 1, 0, null)
                .executionProfile()
                .calibrationId();
        calibrations.setLimits(manual(problem, "c", "OVERRIDE", DIGEST, base), ACTOR, null);
        var before = service.limits(problem, ids, DIGEST, 0);
        var override = before.languages().get(1).calibrationId();
        assertPreparationConflict(
                new PrepareLimitsRequest(problem, group, null, DIGEST, fresh, 1, 0, ids, List.of(base)));
        assertPreparationConflict(
                new PrepareLimitsRequest(problem, group, null, DIGEST, fresh, 1, 0, List.of("c"), List.of(override)));
        assertPreparationConflict(new PrepareLimitsRequest(
                problem,
                group,
                null,
                DIGEST,
                fresh,
                1,
                0,
                ids,
                List.of(override, UUID.randomUUID().toString())));
        // 两个直接设置的墙钟均为 5 秒，5 组在截止时间内，但 Java 的推导值会超出预算。
        assertPreparationConflict(
                new PrepareLimitsRequest(problem, group, null, DIGEST, fresh, 5, 0, ids, List.of(base, override)));
        assertThat(service.limits(problem, ids, DIGEST, 0)).isEqualTo(before);
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM language_calibration WHERE limit_set_id=UUID_TO_BIN(?)",
                        Integer.class,
                        group))
                .isZero();
        verifyNoInteractions(judge, testData);
    }

    @Test
    void checksTheWholeDatasetPerLanguageBeforePublication() {
        String problem = UUID.randomUUID().toString();
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "java"), 1, 8, 10));
        calibrations.setLimits(
                new SetProblemLimitsRequest(
                        problem, 5, 0, "cpp", "BASE", 1_000_000_000L, 256L << 20, null, DIGEST, null),
                ACTOR,
                null);
        var request = new ProblemReadinessRequest(problem, DIGEST, 5, 0L, List.of("cpp", "java"));
        var rows = service.readinessBatch(request, null).languages();
        assertThat(rows.getFirst().readiness().ready()).isTrue();
        // 推导出的 Java 限制为 3.48 秒，5 个测试点合计需要 209 秒。
        var over = rows.getLast().readiness();
        assertThat(over).isEqualTo(service.readiness(problem, "java", DIGEST, 5, 0, null));
        assertThat(over.ready()).isFalse();
        assertThat(over.executionProfile()).isNull();
        assertThat(over.checks())
                .filteredOn(check -> !check.passed())
                .singleElement()
                .satisfies(check -> {
                    assertThat(check.code()).isEqualTo(ReadinessCode.EXECUTION_BUDGET);
                    assertThat(check.message()).contains("5 个测试点", "3 分钟");
                });
        String base = rows.getFirst().readiness().executionProfile().calibrationId();
        calibrations.setLimits(
                new SetProblemLimitsRequest(
                        problem, 5, 0, "java", "OVERRIDE", 2_900_000_000L, 256L << 20, null, DIGEST, base),
                ACTOR,
                null);
        assertThat(service.readinessBatch(request, null).languages())
                .allMatch(row -> row.readiness().ready());
        verifyNoInteractions(judge);
    }

    @Test
    void rejectsAnExcessiveBudgetBeforeStartingCalibrationOrReplacingValidLimits() {
        String problem = UUID.randomUUID().toString();
        long clockNs = 14_000_000_000L; // 30 + 10 × (14 + 1) = 180
        calibrations.setLimits(
                new SetProblemLimitsRequest(
                        problem, 10, 0, "cpp", "BASE", 1_000_000_000L, 256L << 20, clockNs, DIGEST, null),
                ACTOR,
                null);
        var accepted = service.readiness(problem, "cpp", DIGEST, 10, 0, null);
        assertThat(accepted.ready()).isTrue();
        var manual = new SetProblemLimitsRequest(
                problem,
                10,
                0,
                "cpp",
                "BASE",
                1_000_000_000L,
                256L << 20,
                clockNs + 1,
                DIGEST,
                accepted.executionProfile().calibrationId());
        var benchmark = new CalibrationRequest(
                problem,
                "cpp",
                "BASE",
                LOCATION,
                DIGEST,
                10,
                1_000_000_000L,
                256L << 20,
                clockNs + 1,
                "// source",
                null,
                null);
        for (var action : List.<Runnable>of(
                () -> calibrations.setLimits(manual, ACTOR, null),
                () -> calibrations.calibrate(benchmark, ACTOR, null))) {
            assertThatThrownBy(action::run).isInstanceOfSatisfying(JudgingApiException.class, error -> {
                assertThat(error.kind()).isEqualTo(FailureKind.MALFORMED);
                assertThat(error.code()).isEqualTo("LIMIT_ABOVE_PLATFORM");
            });
        }
        verifyNoInteractions(judge);
        assertThat(service.readiness(problem, "cpp", DIGEST, 10, 0, null)).isEqualTo(accepted);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM language_calibration", Integer.class))
                .isOne();
    }

    private void assertPreparationConflict(PrepareLimitsRequest request) {
        assertThatThrownBy(() -> calibrations.prepareLimits(request, ACTOR, null))
                .isInstanceOfSatisfying(JudgingApiException.class, error -> {
                    assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT);
                    assertThat(error.code()).isEqualTo("JUDGING_STATE_CONFLICT");
                });
    }

    @Test
    void manualLimitsNeedNoNodeOrCodeButOnlyOnlineLanguagesBecomeReady() {
        String problem = UUID.randomUUID().toString();
        calibrations.setLimits(manual(problem, "java", "BASE", DIGEST, null), ACTOR, "trace-1");
        verifyNoInteractions(judge, testData);
        var rows = service.limits(problem, List.of("java", "cpp"), DIGEST, 0).languages();
        var base = rows.getFirst();
        var derived = rows.getLast();
        assertThat(base.limitSource()).isEqualTo("BASE");
        assertThat(base.method()).isEqualTo("MANUAL");
        assertThat(base.clockNs()).isEqualTo(5_000_000_000L);
        assertThat(derived.limitSource()).isEqualTo("DERIVED");
        assertThat(derived.method()).isEqualTo("MANUAL");
        assertThat(derived.calibrationId()).isEqualTo(base.calibrationId());
        assertThat(derived.clockNs()).isNull();
        assertThat(service.readiness(problem, "java", DIGEST, 1, 0, null).ready())
                .isFalse();
        var frozen = service.readiness(problem, "cpp", DIGEST, 1, 0, null).executionProfile();
        assertThat(frozen.calibrationId()).isEqualTo(base.calibrationId());
        assertThat(frozen.limitDerivation().baseLanguageId()).isEqualTo("java");
        assertThat(frozen.cpuNs()).isEqualTo(derived.cpuNs());
        assertThat(frozen.memoryBytes()).isEqualTo(derived.memoryBytes());
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM language_calibration WHERE id = UUID_TO_BIN(?) AND status = 'VALID'
                  AND approved_by = UUID_TO_BIN(?) AND approved_at IS NOT NULL AND benchmark_summary_json IS NULL
                """, Integer.class, base.calibrationId(), ACTOR))
                .isOne();
        assertThat(jdbc.queryForObject("""
                SELECT CAST(detail_json AS CHAR) FROM judging_audit_event
                WHERE action = 'MANUAL_LIMITS_SET' AND aggregate_id = UUID_TO_BIN(?) AND actor_user_id = UUID_TO_BIN(?)
                """, String.class, base.calibrationId(), ACTOR))
                .contains(problem, "java", DIGEST, "BASE", "clockNs", "5000000000")
                .doesNotContain("sourceSha256", "verdict", "nodeId");
    }

    @Test
    void manualOverridesCheckTheEffectiveRecordAndFallBackToTheBenchmarkAfterRevocation() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        String baseId = calibrations
                .calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null)
                .id();
        var before = service.limits(problem, List.of("cpp", "java"), DIGEST, 0).languages();
        assertThat(before).allMatch(row -> "BENCHMARK".equals(row.method()));
        var override = manual(problem, "java", "OVERRIDE", DIGEST, baseId);
        assertConflict(manual(problem, "java", "OVERRIDE", DIGEST, null), "CALIBRATION_STATE_CONFLICT");
        assertConflict(manual(problem, "cpp", "OVERRIDE", DIGEST, baseId), "OVERRIDE_ON_BASE_LANGUAGE");
        calibrations.setLimits(override, ACTOR, null);
        assertConflict(override, "CALIBRATION_STATE_CONFLICT");
        var current =
                service.limits(problem, List.of("java"), DIGEST, 0).languages().getFirst();
        assertThat(current.method()).isEqualTo("MANUAL");
        assertThat(current.limitSource()).isEqualTo("OVERRIDE");
        assertThat(current.calibrationId()).isNotEqualTo(baseId);
        calibrations.revokeOverride(new OverrideRemoval(problem, "java", current.calibrationId(), DIGEST), ACTOR, null);
        assertThat(service.limits(problem, List.of("cpp", "java"), DIGEST, 0).languages())
                .isEqualTo(before);
        assertThat(status(current.calibrationId())).isEqualTo("SUPERSEDED");
        assertThat(service.limits(problem, List.of("java"), "e".repeat(64), 0)
                        .languages()
                        .getFirst()
                        .previous())
                .isNull();
    }

    @Test
    void previousLimitsOnlyDescribeTheSameLanguagesUnreplacedDirectSettings() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var base = calibrations.calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null);
        calibrations.setLimits(manual(problem, "java", "OVERRIDE", DIGEST, base.id()), ACTOR, null);
        String fresh = "b".repeat(64);
        var languages = List.of("cpp", "java", "c");
        var rows = service.limits(problem, languages, fresh, 0).languages();
        assertThat(rows)
                .allMatch(row -> row.limitSource() == null && row.cpuNs() == null && row.calibrationId() == null);
        assertThat(service.readiness(problem, "cpp", fresh, 1, 0, null).executionProfile())
                .isNull();
        assertThat(rows.getFirst().previous().kind()).isEqualTo("BASE");
        assertThat(rows.getFirst().previous().method()).isEqualTo("BENCHMARK");
        assertThat(rows.getFirst().previous().cpuNs()).isEqualTo(base.cpuNs());
        var previous = rows.get(1).previous();
        assertThat(previous.kind()).isEqualTo("OVERRIDE");
        assertThat(previous.method()).isEqualTo("MANUAL");
        assertThat(previous.clockNs()).isEqualTo(5_000_000_000L);
        assertThat(previous.memoryBytes()).isEqualTo(256L << 20);
        assertThat(rows.getLast().previous()).isNull();
        when(testData.current(problem, null)).thenReturn(new ProblemTestData(LOCATION, fresh, 1, 2, 2L, null));
        calibrations.setLimits(manual(problem, "cpp", "BASE", fresh, null), ACTOR, null);
        var updated = service.limits(problem, languages, fresh, 0).languages();
        assertThat(updated.getFirst().previous()).isNull();
        assertThat(updated.get(1).limitSource()).isEqualTo("DERIVED");
        assertThat(updated.get(1).clockNs()).isNull();
        assertThat(updated.get(1).previous()).isEqualTo(previous);
        calibrations.setLimits(
                manual(problem, "java", "OVERRIDE", fresh, updated.get(1).calibrationId()), ACTOR, null);
        assertThat(service.limits(problem, languages, fresh, 0).languages()).allMatch(row -> row.previous() == null);
    }

    @Test
    void lateRequestsForOldDataCannotReplaceTheNewManualBase() {
        String problem = UUID.randomUUID().toString();
        String fresh = "b".repeat(64);
        var old = manual(problem, "cpp", "BASE", DIGEST, null);
        calibrations.setLimits(old, ACTOR, null);
        String oldId = validCalibration(problem);
        assertThat(service.limits(problem, List.of("cpp", "java"), fresh, 0).languages())
                .allMatch(row -> row.calibrationId() == null && row.method() == null);
        when(testData.current(problem, null)).thenReturn(new ProblemTestData(LOCATION, fresh, 1, 2, 2L, null));
        calibrations.setLimits(manual(problem, "cpp", "BASE", fresh, null), ACTOR, null);
        assertThat(status(oldId)).isEqualTo("SUPERSEDED");
        String freshId = validCalibration(problem);
        assertConflict(old, "TEST_DATA_CHANGED");
        assertConflict(manual(problem, "java", "BASE", DIGEST, null), "TEST_DATA_CHANGED");
        assertThat(validCalibration(problem)).isEqualTo(freshId);
        assertThat(service.readiness(problem, "cpp", fresh, 1, 0, null)
                        .executionProfile()
                        .calibrationId())
                .isEqualTo(freshId);
        verifyNoInteractions(judge);
    }

    @Test
    void replacingAnOlderDigestRequiresConfirmationOfTheNewData() {
        String problem = UUID.randomUUID().toString();
        calibrations.setLimits(manual(problem, "cpp", "BASE", DIGEST, null), ACTOR, null);
        String oldId = validCalibration(problem);
        var update = manual(problem, "java", "BASE", "b".repeat(64), null);
        when(testData.current(problem, null))
                .thenThrow(new ProblemTestDataException("TEST_DATA_MISSING"))
                .thenThrow(new ProblemTestDataException("TEST_DATA_UNAVAILABLE"));
        assertConflict(update, "TEST_DATA_CHANGED");
        assertThatThrownBy(() -> calibrations.setLimits(update, ACTOR, null))
                .isInstanceOfSatisfying(JudgingApiException.class, error -> {
                    assertThat(error.kind()).isEqualTo(FailureKind.UNAVAILABLE);
                    assertThat(error.code()).isEqualTo("TEST_DATA_UNAVAILABLE");
                });
        assertThat(validCalibration(problem)).isEqualTo(oldId);
    }

    @Test
    void preparationWaitsForRunningBenchmarkAndFencesLateSuccessAfterTimeout() throws Exception {
        String problem = UUID.randomUUID().toString();
        String group = UUID.randomUUID().toString();
        String fresh = "b".repeat(64);
        calibrations.setLimits(manual(problem, "cpp", "BASE", DIGEST, null), ACTOR, null);
        String original = service.readiness(problem, "cpp", DIGEST, 1, 0, null)
                .executionProfile()
                .calibrationId();
        var request =
                new PrepareLimitsRequest(problem, group, null, DIGEST, fresh, 1, 0, List.of("cpp"), List.of(original));
        when(judge.judge(anyString(), any(), any())).thenAnswer(call -> {
            assertPreparationConflict(request);
            assertThat(service.readiness(problem, "cpp", fresh, 1, 0, group).executionProfile())
                    .isNull();
            // 只移动执行行的开始时间来模拟超时，不等待真实的标定请求超时。
            assertThat(jdbc.update("""
                    UPDATE language_calibration SET created_at = created_at - INTERVAL 1 DAY
                    WHERE problem_id=UUID_TO_BIN(?) AND status='RUNNING'
                    """, problem)).isOne();
            calibrations.prepareLimits(request, ACTOR, null);
            return ac(DIGEST);
        });
        assertThatThrownBy(() -> calibrations.calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null))
                .isInstanceOfSatisfying(
                        JudgingApiException.class,
                        error -> assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT));
        assertThat(service.readiness(problem, "cpp", DIGEST, 1, 0, null)
                        .executionProfile()
                        .calibrationId())
                .isEqualTo(original);
        assertThat(service.readiness(problem, "cpp", fresh, 1, 0, group)
                        .executionProfile()
                        .limitSource())
                .isEqualTo("BASE");
        assertThat(jdbc.queryForObject("""
                SELECT error_message FROM language_calibration
                WHERE problem_id=UUID_TO_BIN(?) AND source_type='BENCHMARK' AND status='FAILED'
                """, String.class, problem)).isEqualTo("CALIBRATION_EXPIRED");
    }

    @Test
    void benchmarkFinishingAfterAManualEditCannotOverwriteIt() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenAnswer(call -> {
            calibrations.setLimits(manual(problem, "cpp", "BASE", DIGEST, null), ACTOR, null);
            return ac(DIGEST);
        });
        assertThatThrownBy(() -> calibrations.calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null))
                .isInstanceOfSatisfying(
                        JudgingApiException.class,
                        error -> assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT));
        assertThat(service.limits(problem, List.of("cpp"), DIGEST, 0)
                        .languages()
                        .getFirst()
                        .method())
                .isEqualTo("MANUAL");
        assertThat(jdbc.queryForObject(
                        "SELECT status FROM language_calibration WHERE source_type = 'BENCHMARK'", String.class))
                .isEqualTo("FAILED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"cpp", "java"})
    void simultaneousFirstEditsChooseOnlyOneBase(String competingLanguage) throws Exception {
        String problem = UUID.randomUUID().toString();
        var barrier = new CyclicBarrier(2);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> tryFirstEdit(barrier, problem, "cpp"));
            var second = executor.submit(() -> tryFirstEdit(barrier, problem, competingLanguage));
            assertThat(List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(true, false);
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM language_calibration", Integer.class))
                .isOne();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM judging_audit_event", Integer.class))
                .isOne();
        var limits = service.limits(problem, List.of("cpp", "java"), DIGEST, 0).languages();
        assertThat(limits).extracting(row -> row.limitSource()).containsExactlyInAnyOrder("BASE", "DERIVED");
        assertThat(limits.getFirst().calibrationId()).isEqualTo(limits.getLast().calibrationId());
    }

    private boolean tryFirstEdit(CyclicBarrier barrier, String problem, String language) throws Exception {
        barrier.await(10, TimeUnit.SECONDS);
        try {
            calibrations.setLimits(manual(problem, language, "BASE", DIGEST, null), ACTOR, null);
            return true;
        } catch (JudgingApiException error) {
            assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT);
            return false;
        }
    }

    @Test
    void manualLimitsEnforceBaseEligibilityAndEveryPlatformCap() {
        String problem = UUID.randomUUID().toString();
        assertThatThrownBy(() -> calibrations.setLimits(manual(problem, "unknown", "BASE", DIGEST, null), ACTOR, null))
                .isInstanceOfSatisfying(
                        JudgingApiException.class,
                        error -> assertThat(error.code()).isEqualTo("LANGUAGE_NOT_BASE_ELIGIBLE"));
        for (var limits : new long[][] {{10_000_000_001L, 1, 1}, {1, (1L << 30) + 1, 1}, {1, 1, 120_000_000_001L}}) {
            assertThatThrownBy(() -> calibrations.setLimits(
                            new SetProblemLimitsRequest(
                                    problem, 1, 0, "cpp", "BASE", limits[0], limits[1], limits[2], DIGEST, null),
                            ACTOR,
                            null))
                    .isInstanceOfSatisfying(
                            JudgingApiException.class,
                            error -> assertThat(error.code()).isEqualTo("LIMIT_ABOVE_PLATFORM"));
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM language_calibration", Integer.class))
                .isZero();
    }

    private void assertConflict(SetProblemLimitsRequest request, String code) {
        assertThatThrownBy(() -> calibrations.setLimits(request, ACTOR, null))
                .isInstanceOfSatisfying(JudgingApiException.class, error -> {
                    assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT);
                    assertThat(error.code()).isEqualTo(code);
                });
    }

    private static SetProblemLimitsRequest manual(
            String problem, String language, String kind, String digest, String expectedId) {
        return new SetProblemLimitsRequest(
                problem, 1, 2, language, kind, 1_000_000_000L, 256L << 20, 5_000_000_000L, digest, expectedId);
    }

    @Test
    void acCalibrationMakesReadinessTrueAndAuditHoldsNoSource() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        assertThat(service.readiness(problem, "cpp", DIGEST, 1, 0, null).ready())
                .isFalse();

        CalibrationRequest request = calibration(problem, DIGEST, "int main(){return 0;}");
        var calibrated = calibrations.calibrate(request, ACTOR, "trace-1");
        assertThat(calibrated.status()).isEqualTo("VALID");
        assertThat(calibrated.testDataDigest()).isEqualTo(DIGEST);
        assertThat(calibrated.benchmarkSummary().verdict()).isEqualTo("AC");

        var readiness = service.readiness(problem, "cpp", DIGEST, 1, 0, null);
        assertThat(readiness.ready()).isTrue();
        assertThat(readiness.checks()).allMatch(check -> check.passed());
        assertThat(readiness.executionProfile().cpuNs()).isEqualTo(1_000_000_000L);
        // 批准时间随执行配置返回：题目模块 据此判断驱动代码或前缀是否在标定之后改过
        assertThat(readiness.executionProfile().calibratedAt()).isEqualTo(calibrated.updatedAt());
        String details = String.join(
                "", jdbc.queryForList("SELECT CAST(detail_json AS CHAR) FROM judging_audit_event", String.class));
        assertThat(details).doesNotContain(request.referenceSource());
    }

    @Test
    void calibrationRunsAgainstTheAddressItWasGivenAndAnyOnlineNode() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        calibrations.calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null);
        var captured = org.mockito.ArgumentCaptor.forClass(JudgeGateway.JudgeRequest.class);
        org.mockito.Mockito.verify(judge)
                .judge(org.mockito.ArgumentMatchers.eq("http://127.0.0.1:15051"), captured.capture(), any());
        assertThat(captured.getValue().testDataLocation()).isEqualTo(LOCATION);
        assertThat(captured.getValue().problemId()).isEqualTo(problem);
        assertThat(captured.getValue().mode()).isEqualTo("submit");
    }

    @Test
    void changedTestDataMakesTheOldCalibrationStaleUntilRecalibrated() throws Exception {
        String problem = UUID.randomUUID().toString();
        String newDigest = "b".repeat(64);
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var old = calibrations.calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null);

        var stale = service.readiness(problem, "cpp", newDigest, 1, 0, null);
        assertThat(stale.ready()).isFalse();
        assertThat(stale.executionProfile()).isNull();
        assertThat(stale.checks())
                .filteredOn(check -> !check.passed())
                .extracting("code")
                .containsExactly(ReadinessCode.CALIBRATION, ReadinessCode.EXECUTION_BUDGET);

        when(judge.judge(anyString(), any(), any())).thenReturn(ac(newDigest));
        when(testData.current(problem, null)).thenReturn(new ProblemTestData(LOCATION, newDigest, 1, 2, 2L, null));
        var fresh = calibrations.calibrate(calibration(problem, newDigest, "// ref"), ACTOR, null);
        assertThat(service.readiness(problem, "cpp", newDigest, 1, 0, null).ready())
                .isTrue();
        assertThat(service.readiness(problem, "cpp", DIGEST, 1, 0, null).ready())
                .isFalse();
        assertThat(status(old.id())).isEqualTo("SUPERSEDED");
        assertThat(status(fresh.id())).isEqualTo("VALID");
    }

    @Test
    void calibrationIsVoidedWhenJudgeReadsADifferentTestDataThanRequested() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac("c".repeat(64)));
        var result = calibrations.calibrate(calibration(problem, DIGEST, "// ref"), ACTOR, null);
        assertThat(result.status()).isEqualTo("FAILED");
        assertThat(result.errorMessage()).isEqualTo("TEST_DATA_CHANGED");
        assertThat(service.readiness(problem, "cpp", DIGEST, 1, 0, null).ready())
                .isFalse();
        // 判题结果没带指纹同样不能当作成功
        when(judge.judge(anyString(), any(), any())).thenReturn(new JudgeGateway.JudgeResult("AC", 1L, 2L, 100));
        assertThat(calibrations
                        .calibrate(calibration(problem, DIGEST, "// ref2"), ACTOR, null)
                        .status())
                .isEqualTo("FAILED");
    }

    @Test
    void failedJudgeNeverSupersedesExistingValidCalibration() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var valid = calibrations.calibrate(calibration(problem, DIGEST, "// valid"), ACTOR, null);

        when(judge.judge(anyString(), any(), any()))
                .thenReturn(new JudgeGateway.JudgeResult("WA", 3L, 4L, 0, null, null, DIGEST));
        var failed = calibrations.calibrate(calibration(problem, DIGEST, "// wrong"), ACTOR, null);
        assertThat(failed.status()).isEqualTo("FAILED");
        assertThat(failed.benchmarkSummary().verdict()).isEqualTo("WA");
        assertThat(validCalibration(problem)).isEqualTo(valid.id());

        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var replacement = calibrations.calibrate(calibration(problem, DIGEST, "// replacement"), ACTOR, null);
        assertThat(replacement.status()).isEqualTo("VALID");
        assertThat(validCalibration(problem)).isEqualTo(replacement.id());
        assertThat(status(valid.id())).isEqualTo("SUPERSEDED");
    }

    @Test
    void calibrationNeedsAnOnlineNodeForTheLanguage() {
        String problem = UUID.randomUUID().toString();
        assertThatThrownBy(() -> calibrations.calibrate(
                        new CalibrationRequest(
                                problem,
                                "python",
                                "OVERRIDE",
                                LOCATION,
                                DIGEST,
                                1,
                                1_000_000_000L,
                                268_435_456L,
                                null,
                                "print(1)",
                                null,
                                null),
                        ACTOR,
                        null))
                .isInstanceOf(JudgingApiException.class)
                .hasMessageContaining("没有在线判题节点");
    }

    @Test
    void databaseAllowsOnlyOneValidCalibrationPerProblemAndLanguage() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        calibrations.calibrate(calibration(problem, DIGEST, "// valid"), ACTOR, null);
        LocalDateTime now = LocalDateTime.now();
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO language_calibration
                  (id,problem_id,language_id,kind,test_data_digest,status,source_type,cpu_ns,
                   memory_bytes,approved_by,approved_at,created_at,updated_at,row_version)
                SELECT UUID_TO_BIN(UUID()),problem_id,language_id,'OVERRIDE',test_data_digest,'VALID','MANUAL',1,1,
                       UUID_TO_BIN(?),?,?,?,0
                FROM language_calibration WHERE problem_id=UUID_TO_BIN(?) AND status='VALID'
                """, ACTOR, now, now, now, problem))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    private String status(String id) {
        return jdbc.queryForObject("SELECT status FROM language_calibration WHERE id=UUID_TO_BIN(?)", String.class, id);
    }

    private String validCalibration(String problem) {
        return jdbc.queryForObject("""
                SELECT BIN_TO_UUID(id) FROM language_calibration
                WHERE problem_id = UUID_TO_BIN(?) AND status = 'VALID'
                """, String.class, problem);
    }

    private static JudgeGateway.JudgeResult ac(String digest) {
        return new JudgeGateway.JudgeResult("AC", 12L, 4096L, 100, null, null, digest);
    }

    @Test
    void coreCalibrationJudgesTheDriverTogetherWithTheReferenceSolutionFile() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        String solution = "#include <bits/stdc++.h>\nusing namespace std;\nclass Solution {};\n";

        var calibrated = calibrations.calibrate(
                new CalibrationRequest(
                        problem,
                        "cpp",
                        "BASE",
                        LOCATION,
                        DIGEST,
                        1,
                        1_000_000_000L,
                        268_435_456L,
                        null,
                        "#include \"solution.cpp\"\nint main(){}\n",
                        solution,
                        2),
                ACTOR,
                null);

        assertThat(calibrated.status()).isEqualTo("VALID");
        var sent = org.mockito.ArgumentCaptor.forClass(JudgeGateway.JudgeRequest.class);
        org.mockito.Mockito.verify(judge).judge(anyString(), sent.capture(), any());
        assertThat(sent.getValue().source()).startsWith("#include \"solution.cpp\"");
        assertThat(sent.getValue().solutionSource()).isEqualTo(solution);
    }

    @Test
    void aCoreCalibrationNeedsBothTheSolutionFileAndThePrefixLineCount() {
        String problem = UUID.randomUUID().toString();
        assertThatThrownBy(() -> calibrations.calibrate(
                        new CalibrationRequest(
                                problem,
                                "cpp",
                                "BASE",
                                LOCATION,
                                DIGEST,
                                1,
                                1_000_000_000L,
                                268_435_456L,
                                null,
                                "driver",
                                "class Solution {};",
                                null),
                        ACTOR,
                        null))
                .isInstanceOf(JudgingApiException.class)
                .hasMessageContaining("同时给出");
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM language_calibration WHERE problem_id = UUID_TO_BIN(?)",
                        Integer.class,
                        problem))
                .isZero();
    }

    @Test
    void onlyBaseEligibleLanguagesCanBeTheBase() {
        // python 没有限制参数，只能靠覆盖标定开放，不能做基础语言
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        String problem = UUID.randomUUID().toString();
        assertThatThrownBy(() -> calibrations.calibrate(
                        request(problem, "python", "BASE", DIGEST, 1_000_000_000L, 268_435_456L), ACTOR, null))
                .isInstanceOfSatisfying(JudgingApiException.class, error -> {
                    assertThat(error.code()).isEqualTo("LANGUAGE_NOT_BASE_ELIGIBLE");
                    assertThat(error.kind()).isEqualTo(FailureKind.MALFORMED);
                });
    }

    @Test
    void handWrittenLimitsAreBoundByThePlatformLimits() {
        // application.yaml 里平台上限是 10s / 1GiB：手填的限制和推导值受同一组上限约束
        String problem = UUID.randomUUID().toString();
        for (var limits : new long[][] {{10_000_000_001L, 268_435_456L}, {1_000_000_000L, (1L << 30) + 1}}) {
            assertThatThrownBy(() -> calibrations.calibrate(
                            request(problem, "cpp", "BASE", DIGEST, limits[0], limits[1]), ACTOR, null))
                    .isInstanceOfSatisfying(JudgingApiException.class, error -> {
                        assertThat(error.code()).isEqualTo("LIMIT_ABOVE_PLATFORM");
                        assertThat(error.kind()).isEqualTo(FailureKind.MALFORMED);
                    });
        }
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM language_calibration WHERE problem_id = UUID_TO_BIN(?)",
                        Integer.class,
                        problem))
                .isZero();
    }

    @Test
    void theCurrentBaseLanguageCannotBeOverridden() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        calibrations.calibrate(calibration(problem, DIGEST, "// base"), ACTOR, null);
        assertThatThrownBy(() -> calibrations.calibrate(
                        request(problem, "cpp", "OVERRIDE", DIGEST, 1_000_000_000L, 268_435_456L), ACTOR, null))
                .isInstanceOfSatisfying(JudgingApiException.class, error -> {
                    assertThat(error.code()).isEqualTo("OVERRIDE_ON_BASE_LANGUAGE");
                    assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT);
                });
    }

    @Test
    void aNewBaseReplacesTheOverrideOfItsOwnLanguageButKeepsOtherOverrides() throws Exception {
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var python = calibrations.calibrate(
                request(problem, "python", "OVERRIDE", DIGEST, 3_000_000_000L, 268_435_456L), ACTOR, null);
        var cppOverride = calibrations.calibrate(
                request(problem, "cpp", "OVERRIDE", DIGEST, 1_000_000_000L, 268_435_456L), ACTOR, null);
        assertThat(cppOverride.kind()).isEqualTo("OVERRIDE");

        var base = calibrations.calibrate(calibration(problem, DIGEST, "// base"), ACTOR, null);

        assertThat(base.kind()).isEqualTo("BASE");
        assertThat(status(base.id())).isEqualTo("VALID");
        assertThat(status(cppOverride.id())).isEqualTo("SUPERSEDED");
        assertThat(status(python.id())).isEqualTo("VALID");
    }

    @Test
    void databaseAllowsOnlyOneValidBasePerProblem() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        calibrations.calibrate(calibration(problem, DIGEST, "// base"), ACTOR, null);
        LocalDateTime now = LocalDateTime.now();
        assertThatThrownBy(() -> jdbc.update("""
                INSERT INTO language_calibration
                  (id,problem_id,language_id,kind,test_data_digest,status,source_type,cpu_ns,
                   memory_bytes,approved_by,approved_at,created_at,updated_at,row_version)
                SELECT UUID_TO_BIN(UUID()),problem_id,'other','BASE',test_data_digest,'VALID','MANUAL',1,1,
                       UUID_TO_BIN(?),?,?,?,0
                FROM language_calibration WHERE problem_id=UUID_TO_BIN(?) AND status='VALID'
                """, ACTOR, now, now, now, problem))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void otherLanguagesAreDerivedFromTheBaseAndCarryTheirInputs() throws Exception {
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        when(languages.limitModel("python")).thenReturn(JAVA_LIKE);
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var base = calibrations.calibrate(calibration(problem, DIGEST, "// base"), ACTOR, null);

        var readiness = service.readiness(problem, "python", DIGEST, 1, 2_000_000, null);

        assertThat(readiness.ready()).isTrue();
        var profile = readiness.executionProfile();
        assertThat(profile.limitSource()).isEqualTo("DERIVED");
        assertThat(profile.calibrationId()).isEqualTo(base.id());
        // 协议黄金用例：C++ 1s / 256MiB → 3.48s / 360MiB；推导值不带墙钟
        assertThat(profile.cpuNs()).isEqualTo(3_480_000_000L);
        assertThat(profile.memoryBytes()).isEqualTo(360L << 20);
        assertThat(profile.clockNs()).isNull();
        var derivation = profile.limitDerivation();
        assertThat(derivation.baseLanguageId()).isEqualTo("cpp");
        assertThat(derivation.baseCalibrationId()).isEqualTo(base.id());
        assertThat(derivation.maxTestcaseIoBytes()).isEqualTo(2_000_000);
        assertThat(derivation.platformMaxCpuNs()).isEqualTo(10_000_000_000L);
        assertThat(derivation.cpuCapped()).isFalse();
        assertThat(derivation.languageLimitModel().cpuFactorPermille()).isEqualTo(3200);

        // 基础语言自己就是基础标定，不推导
        var own = service.readiness(problem, "cpp", DIGEST, 1, 2_000_000, null).executionProfile();
        assertThat(own.limitSource()).isEqualTo("BASE");
        assertThat(own.limitDerivation()).isNull();
    }

    @Test
    void derivedValuesAbovePlatformLimitsAreCappedAndTheLanguageStaysReady() throws Exception {
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        when(languages.limitModel("python")).thenReturn(JAVA_LIKE);
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        calibrations.calibrate(request(problem, "cpp", "BASE", DIGEST, 8_000_000_000L, 1L << 30), ACTOR, null);

        var readiness = service.readiness(problem, "python", DIGEST, 1, 0, null);

        assertThat(readiness.ready()).isTrue();
        assertThat(readiness.executionProfile().cpuNs()).isEqualTo(10_000_000_000L);
        assertThat(readiness.executionProfile().memoryBytes()).isEqualTo(1L << 30);
        assertThat(readiness.executionProfile().limitDerivation().cpuCapped()).isTrue();
        assertThat(readiness.executionProfile().limitDerivation().memoryCapped())
                .isTrue();
    }

    @Test
    void aLanguageWithoutParametersNeedsAnOverrideWhichThenWins() throws Exception {
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        calibrations.calibrate(calibration(problem, DIGEST, "// base"), ACTOR, null);

        var missing = service.readiness(problem, "python", DIGEST, 1, 0, null);
        assertThat(missing.ready()).isFalse();
        assertThat(missing.checks()).anySatisfy(check -> {
            assertThat(check.code()).isEqualTo(ReadinessCode.LIMIT_MODEL);
            assertThat(check.passed()).isFalse();
        });

        var override = calibrations.calibrate(
                request(problem, "python", "OVERRIDE", DIGEST, 2_000_000_000L, 268_435_456L), ACTOR, null);
        var profile = service.readiness(problem, "python", DIGEST, 1, 0, null).executionProfile();
        assertThat(profile.limitSource()).isEqualTo("OVERRIDE");
        assertThat(profile.calibrationId()).isEqualTo(override.id());
        assertThat(profile.cpuNs()).isEqualTo(2_000_000_000L);
        assertThat(profile.limitDerivation()).isNull();
    }

    @Test
    void revocationIsConditionalPreservesHistoryAndImmediatelyRestoresDerivedLimits() throws Exception {
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        when(languages.limitModel("python")).thenReturn(JAVA_LIKE);
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var base = calibrations.calibrate(calibration(problem, DIGEST, "// base"), ACTOR, null);
        var request = request(problem, "python", "OVERRIDE", DIGEST, 2_000_000_000L, 268_435_456L);
        var previous = calibrations.calibrate(request, ACTOR, null);
        var active = calibrations.calibrate(request, ACTOR, null);
        var target = new OverrideRemoval(problem, "python", active.id(), DIGEST);
        for (var stale : List.of(
                new OverrideRemoval(problem, "python", previous.id(), DIGEST),
                new OverrideRemoval(problem, "cpp", base.id(), DIGEST),
                new OverrideRemoval(problem, "python", active.id(), "b".repeat(64)),
                new OverrideRemoval(UUID.randomUUID().toString(), "python", active.id(), DIGEST),
                new OverrideRemoval(problem, "cpp", active.id(), DIGEST))) {
            assertThatThrownBy(() -> calibrations.revokeOverride(stale, ACTOR, null))
                    .isInstanceOfSatisfying(JudgingApiException.class, failure -> {
                        assertThat(failure.kind()).isEqualTo(FailureKind.CONFLICT);
                        assertThat(failure.code()).isEqualTo("CALIBRATION_STATE_CONFLICT");
                    });
        }
        assertThat(status(active.id())).isEqualTo("VALID");
        calibrations.revokeOverride(target, ACTOR, null);
        assertThatThrownBy(() -> calibrations.revokeOverride(target, ACTOR, null))
                .isInstanceOfSatisfying(
                        JudgingApiException.class,
                        error -> assertThat(error.kind()).isEqualTo(FailureKind.CONFLICT));
        assertThat(status(base.id())).isEqualTo("VALID");
        assertThat(status(active.id())).isEqualTo("SUPERSEDED");
        var derived = service.readiness(problem, "python", DIGEST, 1, 0, null).executionProfile();
        assertThat(derived.limitSource()).isEqualTo("DERIVED");
        assertThat(derived.calibrationId()).isEqualTo(base.id());
        assertThat(derived.cpuNs()).isEqualTo(3_480_000_000L);
        assertThat(jdbc.queryForObject("""
                SELECT CAST(detail_json AS CHAR) FROM judging_audit_event
                WHERE action = 'CALIBRATION_OVERRIDE_REVOKED' AND aggregate_id = UUID_TO_BIN(?)
                  AND actor_user_id = UUID_TO_BIN(?)
                """, String.class, active.id(), ACTOR))
                .contains(active.id(), problem, DIGEST, "python");
    }

    @Test
    void revokingTheOnlyOverrideDoesNotInventLimits() throws Exception {
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var active = calibrations.calibrate(
                request(problem, "cpp", "OVERRIDE", DIGEST, 1_000_000_000L, 268_435_456L), ACTOR, null);
        calibrations.revokeOverride(new OverrideRemoval(problem, "cpp", active.id(), DIGEST), ACTOR, null);
        var limits =
                service.limits(problem, List.of("cpp"), DIGEST, 0).languages().getFirst();
        assertThat(limits.unavailableReason()).isEqualTo("NO_CALIBRATION");
        assertThat(limits.limitSource()).isNull();
        assertThat(service.readiness(problem, "cpp", DIGEST, 1, 0, null).ready())
                .isFalse();
    }

    @Test
    void anOverrideForOldDataFallsBackToDerivation() throws Exception {
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        when(languages.limitModel("python")).thenReturn(JAVA_LIKE);
        String problem = UUID.randomUUID().toString();
        String newDigest = "b".repeat(64);
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        calibrations.calibrate(
                request(problem, "python", "OVERRIDE", DIGEST, 2_000_000_000L, 268_435_456L), ACTOR, null);
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(newDigest));
        calibrations.calibrate(calibration(problem, newDigest, "// base"), ACTOR, null);

        // 覆盖标定对应旧数据，已经过期：按新数据的基础标定推导
        var profile =
                service.readiness(problem, "python", newDigest, 1, 0, null).executionProfile();
        assertThat(profile.limitSource()).isEqualTo("DERIVED");
        assertThat(profile.cpuNs()).isEqualTo(3_480_000_000L);
    }

    @Test
    void limitsListEveryRequestedLanguageWithItsSourceInRequestOrder() throws Exception {
        registry.register(new Registration(
                "node-readiness", SESSION, "http://127.0.0.1:15051", List.of("cpp", "python"), 1, 8, 10));
        when(languages.limitModel("python")).thenReturn(JAVA_LIKE);
        String problem = UUID.randomUUID().toString();
        when(judge.judge(anyString(), any(), any())).thenReturn(ac(DIGEST));
        var base = calibrations.calibrate(
                request(problem, "cpp", "BASE", DIGEST, 8_000_000_000L, 256L << 20), ACTOR, null);

        // ruby 既没有参数也没有覆盖标定，也没有在线节点：限制页照样列出它，并说明原因
        var rows = service.limits(problem, List.of("python", "ruby", "cpp"), DIGEST, 0)
                .languages();

        assertThat(rows).extracting(row -> row.languageId()).containsExactly("python", "ruby", "cpp");
        var python = rows.get(0);
        assertThat(python.limitSource()).isEqualTo("DERIVED");
        assertThat(python.calibrationId()).isEqualTo(base.id());
        assertThat(python.cpuNs()).isEqualTo(10_000_000_000L);
        assertThat(python.cpuCapped()).isTrue();
        assertThat(python.memoryCapped()).isFalse();
        assertThat(python.unavailableReason()).isNull();
        var ruby = rows.get(1);
        assertThat(ruby.limitSource()).isNull();
        assertThat(ruby.cpuNs()).isNull();
        assertThat(ruby.unavailableReason()).isEqualTo("NO_LIMIT_MODEL");
        assertThat(rows.get(2).limitSource()).isEqualTo("BASE");
        assertThat(rows.get(2).cpuNs()).isEqualTo(8_000_000_000L);

        // 数据换了，旧标定一律过期
        assertThat(service.limits(problem, List.of("cpp"), "b".repeat(64), 0)
                        .languages()
                        .getFirst()
                        .unavailableReason())
                .isEqualTo("NO_CALIBRATION");
    }

    private static CalibrationRequest request(
            String problem, String language, String kind, String digest, long cpuNs, long memoryBytes) {
        return new CalibrationRequest(
                problem, language, kind, LOCATION, digest, 1, cpuNs, memoryBytes, null, "// source", null, null);
    }

    private static CalibrationRequest calibration(String problem, String digest, String source) {
        return new CalibrationRequest(
                problem, "cpp", "BASE", LOCATION, digest, 1, 1_000_000_000L, 268_435_456L, null, source, null, null);
    }
}
