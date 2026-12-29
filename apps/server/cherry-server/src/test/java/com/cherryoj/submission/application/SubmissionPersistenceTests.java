package com.cherryoj.submission.application;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.contract.judging.FormalResult;
import com.cherryoj.contract.judging.ProblemJudgeSnapshot;
import com.cherryoj.id.UuidV7;
import com.cherryoj.messaging.TaskHandler;
import com.cherryoj.messaging.TaskMessage;
import com.cherryoj.submission.api.SubmissionDtos.*;
import com.cherryoj.submission.api.SubmissionException;
import com.cherryoj.submission.integration.SubmissionPrerequisites;
import com.cherryoj.submission.messaging.SubmissionResults;
import com.cherryoj.submission.persistence.SubmissionRecords;
import com.cherryoj.text.Utf8;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.IntStream;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.ObjectMapper;

@org.springframework.test.context.ActiveProfiles("test")
@SpringBootTest(
        classes = com.cherryoj.server.CherryServer.class,
        properties = {
            "cherry.tasks.enabled=true",
            "CHERRY_SUBMISSION_ACCEPTING=false",
            "CHERRY_FORMAL_PARALLELISM=3",
            "CHERRY_AUTHORING_PARALLELISM=2",
            "CHERRY_AGENT_PARALLELISM=5",
            "cherry.tasks.rabbit-uri=amqp://localhost",
            "cherry.problem.test-data.recovery-enabled=false"
        })
@Testcontainers
class SubmissionPersistenceTests {
    @MockitoBean
    com.cherryoj.messaging.TaskDelivery delivery;

    @Autowired
    SubmissionDispatch dispatch;

    @Autowired
    UuidV7 ids;

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("submissions");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
    }

    @Autowired
    SubmissionRecords store;

    @Autowired
    SubmissionService readService;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PlatformTransactionManager manager;

    @Autowired
    SubmissionResults results;

    @MockitoBean
    SubmissionPrerequisites prerequisites;

    SubmissionService service;
    final String user = UUID.randomUUID().toString();
    final UUID problem = UUID.randomUUID();
    final String calibration = UUID.randomUUID().toString();
    final String dataDigest = "a".repeat(64);

    @BeforeEach
    void setup() {
        // 题目快照由测试指定，任务和通知仍走单体的真实受理事务。
        service = new SubmissionService(ids, store, prerequisites, json, manager, true, true, dispatch::accept);
        var snapshot = new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "ACM", null, null);
        when(prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp"))
                .thenReturn(snapshot);
        when(prerequisites.resolveExecutionProfile(snapshot))
                .thenReturn(new ExecutionProfile(
                        problem.toString(),
                        "cpp",
                        calibration,
                        new JudgeLimits(1000000000L, 268435456L, 3000000000L),
                        "BASE",
                        null,
                        40000000000L,
                        dataDigest));
    }

    Create request(String source) {
        return new Create(problem, "cpp", source);
    }

    @Test
    void pauseLeavesExistingSubmissionsAndIndependentWorkersAvailable(@Autowired List<TaskHandler> handlers) {
        var slots = new EnumMap<TaskMessage.Kind, Integer>(TaskMessage.Kind.class);
        for (var handler : handlers) slots.put(handler.kind(), handler.concurrency());
        assertEquals(
                Map.of(TaskMessage.Kind.JUDGE, 3, TaskMessage.Kind.AUTHORING, 2, TaskMessage.Kind.AGENT, 5), slots);
        String key = UUID.randomUUID().toString();
        var body = request("source");
        var accepted = service.create(user, key, body);
        assertEquals(accepted.view(), readService.create(user, key, body).view());
        assertEquals(accepted.view(), readService.request(user, key));
        var paused = assertThrows(
                SubmissionException.class,
                () -> readService.create(user, UUID.randomUUID().toString(), body));
        assertEquals("SUBMISSIONS_PAUSED", paused.code());
    }

    @Test
    void frozenInputRequiresAValidTextDigest() {
        var id = service.create(user, UUID.randomUUID().toString(), request("int main() {}"))
                .view()
                .id();
        var input = (tools.jackson.databind.node.ObjectNode) json.readTree(store.getJudgeInputJson(id));
        var stored = mock(SubmissionRecords.class);
        var reader = new SubmissionService(ids, stored, prerequisites, json, manager, true, true, dispatch::accept);
        input.remove("testDataDigest");
        when(stored.getJudgeInputJson(id)).thenReturn(input.toString());
        assertThrows(IllegalStateException.class, () -> reader.getJudgeInput(id));
        for (var value : List.of("null", "1".repeat(64), "\"invalid\"")) {
            input.set("testDataDigest", json.readTree(value));
            when(stored.getJudgeInputJson(id)).thenReturn(input.toString());
            assertThrows(IllegalStateException.class, () -> reader.getJudgeInput(id));
        }
    }

    @Test
    void onlyUnfinishedInputsPinTheirOwnProblemAndDigest() {
        var id = service.create(user, UUID.randomUUID().toString(), request("int main() {}"))
                .view()
                .id();
        assertEquals(dataDigest, service.getJudgeInput(id).testDataDigest());
        assertTrue(service.testDataInUse(problem.toString(), dataDigest));
        assertThrows(SubmissionException.class, () -> service.testDataInUse(null, dataDigest));
        assertThrows(SubmissionException.class, () -> service.testDataInUse(problem.toString(), "invalid"));
        assertFalse(store.hasUnfinishedInput(UUID.randomUUID().toString(), dataDigest));
        assertFalse(store.hasUnfinishedInput(problem.toString(), "b".repeat(64)));
        String task = UUID.randomUUID().toString();
        results.started(id, task, 1);
        assertTrue(store.hasUnfinishedInput(problem.toString(), dataDigest));
        results.finished(
                id, task, 1, Instant.now(), new FormalResult(JudgeVerdict.AC, null, null, null, null, null, null));
        assertFalse(service.testDataInUse(problem.toString(), dataDigest));
        assertEquals(dataDigest, service.getJudgeInput(id).testDataDigest());
    }

    @Test
    void acceptsTheExactBudgetLimitButRefusesInvalidBudgetsBeforeSaving() {
        var snapshot = prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp");
        long max = ExecutionProfile.MAX_EXECUTION_BUDGET_NS;
        String key = UUID.randomUUID().toString();
        for (long budget : new long[] {0, -1, max + 1, max}) {
            when(prerequisites.resolveExecutionProfile(snapshot))
                    .thenReturn(new ExecutionProfile(
                            problem.toString(),
                            "cpp",
                            calibration,
                            new JudgeLimits(1000, 2000, null),
                            "BASE",
                            null,
                            budget,
                            dataDigest));
            if (budget == max) {
                assertNotNull(service.create(user, key, request("int main() {}")));
            } else {
                var failure = assertThrows(
                        SubmissionException.class, () -> service.create(user, key, request("int main() {}")));
                assertEquals("INVALID_JUDGE_SNAPSHOT", failure.code());
            }
        }
    }

    @Test
    void newSubmissionsNeverFallBackToUnpinnedInputs() {
        var snapshot = prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp");
        for (String invalid : new String[] {null, "", "a".repeat(63), "Z".repeat(64)}) {
            when(prerequisites.resolveExecutionProfile(snapshot))
                    .thenReturn(new ExecutionProfile(
                            problem.toString(),
                            "cpp",
                            calibration,
                            new JudgeLimits(1000, 2000, null),
                            "BASE",
                            null,
                            40000000000L,
                            invalid));
            var failure = assertThrows(
                    SubmissionException.class,
                    () -> service.create(user, UUID.randomUUID().toString(), request("int main() {}")));
            assertEquals("INVALID_JUDGE_SNAPSHOT", failure.code());
        }
        assertEquals(
                0,
                jdbc.queryForObject(
                        "SELECT COUNT(*) FROM submission WHERE problem_id=?", Integer.class, problem.toString()));
    }

    @Test
    void concurrentRetriesCreateOneImmutableInputAndOneOutbox() throws Exception {
        String key = UUID.randomUUID().toString();
        var request = request("int main() {return 0;}");
        var start = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = new ArrayList<Future<Created>>();
            for (int i = 0; i < 8; i++)
                futures.add(pool.submit(() -> {
                    start.await();
                    return service.create(user, key, request);
                }));
            start.countDown();
            var ids = new HashSet<String>();
            int fresh = 0;
            for (var future : futures) {
                var result = future.get(30, TimeUnit.SECONDS);
                ids.add(result.view().id());
                if (result.fresh()) fresh++;
            }
            assertEquals(1, ids.size());
            assertEquals(1, fresh);
            String id = ids.iterator().next();
            assertEquals(1, jdbc.queryForObject("""
                        SELECT COUNT(*) FROM task_outbox o JOIN judge_task t ON UUID_TO_BIN(t.id)=o.task_id
                        WHERE t.submission_id=? AND o.kind='JUDGE' AND o.attempt_no=1
                        """, Integer.class, id));
            assertEquals(request.source(), service.getJudgeInput(id).completeSource());
            assertEquals(id, service.request(user, key).id());
            reset(prerequisites); // 题目/环境之后不可用，同键仍必须恢复已受理提交。
            assertEquals(id, service.create(user, key, request).view().id());
            verifyNoInteractions(prerequisites);
            assertThrows(SubmissionException.class, () -> service.create(user, key, request("changed")));
            assertThrows(
                    SubmissionException.class,
                    () -> service.get(UUID.randomUUID().toString(), id));
        }
    }
    /** CORE：Submission 保存用户原文，JudgeInput 冻结驱动文件、前缀 + 用户代码与前缀行数；ACM 的输入里没有这些字段。 */
    @Test
    void coreSubmissionFreezesTheDriverAndThePrefixedSolutionFile() {
        String prefix = "#include <bits/stdc++.h>\nusing namespace std;\n",
                driver = "#include \"solution.cpp\"\nint main() {}\n";
        var core = new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "CORE", driver, prefix);
        when(prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp"))
                .thenReturn(core);
        when(prerequisites.resolveExecutionProfile(core))
                .thenReturn(new ExecutionProfile(
                        problem.toString(),
                        "cpp",
                        calibration,
                        new JudgeLimits(1000000000L, 268435456L, 3000000000L),
                        "BASE",
                        null,
                        40000000000L,
                        dataDigest));
        String source = "class Solution {};\n";

        String id = service.create(user, UUID.randomUUID().toString(), request(source))
                .view()
                .id();

        var input = service.getJudgeInput(id);
        assertEquals(driver, input.completeSource());
        assertEquals(Utf8.sha256(driver), input.sourceSha256());
        assertEquals(prefix + source, input.solutionSource());
        assertEquals(Utf8.sha256(prefix + source), input.solutionSha256());
        assertEquals(2, input.solutionPrefixLineCount());
        assertEquals(source, service.source(user, id).source());

        when(prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp"))
                .thenReturn(new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "ACM", null, null));
        String acm = service.create(user, UUID.randomUUID().toString(), request("int main() {}"))
                .view()
                .id();
        String payload = jdbc.queryForObject(
                "SELECT CAST(payload AS CHAR) FROM judge_input WHERE submission_id=?", String.class, acm);
        assertFalse(payload.contains("solution"), payload);
        // 限制来源随提交冻结；不是推导出来的，推导依据也要显式写成 null，不能省略（MySQL JSON 列会重新排版，先去掉空格再比）
        String compact = payload.replace(" ", "");
        assertTrue(compact.contains("\"limitSource\":\"BASE\""), payload);
        assertTrue(compact.contains("\"limitDerivation\":null"), payload);
    }

    /** 限制来源与推导依据对不上：记下来也无法追溯，不建提交（docs/protocols/limits.md 第 6 节）。 */
    @Test
    void inconsistentLimitSourcesNeverCreateSubmissions() {
        var snapshot = new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "ACM", null, null);
        when(prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp"))
                .thenReturn(snapshot);
        String id = UUID.randomUUID().toString();
        var model = json.createObjectNode()
                .put("cpuFactorPermille", 1000)
                .putNull("cpuFactorCapPermille")
                .put("cpuOverheadNs", 0)
                .put("ioPicosPerByte", 0)
                .put("memoryFactorPermille", 1000)
                .put("memoryOverheadBytes", 0);
        var derivation = json.createObjectNode()
                .put("baseLanguageId", "java")
                .put("baseCalibrationId", id)
                .put("baseCpuNs", 1000000000L)
                .put("baseMemoryBytes", 268435456L)
                .put("maxTestcaseIoBytes", 0)
                .put("refCpuNs", 1000000000L)
                .put("refMemoryBytes", 268435456L)
                .put("platformMaxCpuNs", 10000000000L)
                .put("platformMaxMemoryBytes", 1073741824L)
                .put("cpuCapped", false)
                .put("memoryCapped", false);
        derivation.set("baseLimitModel", model);
        derivation.set("languageLimitModel", model);
        List<tools.jackson.databind.JsonNode> malformed = new ArrayList<>();
        for (String field : derivation.propertyNames()) {
            var copy = derivation.deepCopy();
            copy.remove(field);
            malformed.add(copy);
        }
        for (String name : List.of("baseLimitModel", "languageLimitModel")) {
            for (String field : model.propertyNames()) {
                var copy = derivation.deepCopy();
                ((tools.jackson.databind.node.ObjectNode) copy.get(name)).remove(field);
                malformed.add(copy);
            }
        }
        malformed.add(
                derivation.deepCopy().put("baseCalibrationId", UUID.randomUUID().toString()));
        malformed.add(derivation.deepCopy().put("baseLanguageId", "cpp"));
        malformed.add(derivation.deepCopy().put("baseCpuNs", "1"));
        malformed.add(derivation.deepCopy().put("cpuCapped", 0));
        long before = jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class);
        var sources = new ArrayList<Object[]>(
                List.of(new Object[][] {{"DERIVED", null}, {"BASE", derivation}, {"UNKNOWN", null}, {null, null}}));
        for (var bad : malformed) sources.add(new Object[] {"DERIVED", bad});
        for (var source : sources) {
            when(prerequisites.resolveExecutionProfile(snapshot))
                    .thenReturn(new ExecutionProfile(
                            problem.toString(),
                            "cpp",
                            id,
                            new JudgeLimits(1000000000L, 268435456L, null),
                            (String) source[0],
                            (tools.jackson.databind.JsonNode) source[1],
                            40000000000L,
                            dataDigest));
            var error = assertThrows(
                    SubmissionException.class,
                    () -> service.create(user, UUID.randomUUID().toString(), request("x")));
            assertEquals("INVALID_JUDGE_SNAPSHOT", error.code());
        }
        assertEquals(before, jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class));
        when(prerequisites.resolveExecutionProfile(snapshot))
                .thenReturn(new ExecutionProfile(
                        problem.toString(),
                        "cpp",
                        id,
                        new JudgeLimits(1000000000L, 268435456L, null),
                        "DERIVED",
                        derivation,
                        40000000000L,
                        dataDigest));
        String submissionId = service.create(user, UUID.randomUUID().toString(), request("x"))
                .view()
                .id();
        String frozen = jdbc.queryForObject(
                "SELECT CAST(payload AS CHAR) FROM judge_input WHERE submission_id=?", String.class, submissionId);
        assertEquals(json.readTree(derivation.toString()), json.readTree(frozen).get("limitDerivation"));
    }

    /** 快照的代码模式与它带的 CORE 字段对不上：不建提交，按"暂时无法判题"处理。 */
    @Test
    void inconsistentCoreSnapshotsNeverCreateSubmissions() {
        long before = jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class);
        for (var snapshot : List.of(
                new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "CORE", null, "p\n"),
                new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "CORE", "driver", "no newline"),
                new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "ACM", "driver", null))) {
            when(prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp"))
                    .thenReturn(snapshot);
            var error = assertThrows(
                    SubmissionException.class,
                    () -> service.create(user, UUID.randomUUID().toString(), request("x")));
            assertEquals("INVALID_JUDGE_SNAPSHOT", error.code());
        }
        assertEquals(before, jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class));
    }

    @Test
    void failureAfterEnqueueRollsBackAllFiveWrites() {
        var broken = new SubmissionService(
                ids, store, prerequisites, json, manager, true, true, (event, input, profile, trace, parent) -> {
                    dispatch.accept(event, input, profile, trace, parent);
                    throw new IllegalStateException("injected failure");
                });
        long tasks = jdbc.queryForObject("SELECT COUNT(*) FROM judge_task", Long.class);
        long notifications = jdbc.queryForObject("SELECT COUNT(*) FROM task_outbox", Long.class);
        String key = UUID.randomUUID().toString();
        long before = jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class);
        long inputs = jdbc.queryForObject("SELECT COUNT(*) FROM judge_input", Long.class);
        assertThrows(IllegalStateException.class, () -> broken.create(user, key, request("source")));
        assertEquals(before, jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class));
        assertEquals(inputs, jdbc.queryForObject("SELECT COUNT(*) FROM judge_input", Long.class));
        assertEquals(tasks, jdbc.queryForObject("SELECT COUNT(*) FROM judge_task", Long.class));
        assertEquals(notifications, jdbc.queryForObject("SELECT COUNT(*) FROM task_outbox", Long.class));
        assertNull(store.request(user, key));
    }

    @Test
    void mismatchedSnapshotAndMissingProfileNeverCreateSubmission() {
        long before = jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class);
        when(prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp"))
                .thenReturn(new ProblemJudgeSnapshot(UUID.randomUUID().toString(), "A+B", "cpp", "ACM", null, null));
        assertThrows(
                SubmissionException.class,
                () -> service.create(user, UUID.randomUUID().toString(), request("source")));
        when(prerequisites.resolveProblemJudgeSnapshot(problem.toString(), "cpp"))
                .thenReturn(new ProblemJudgeSnapshot(problem.toString(), "A+B", "cpp", "ACM", null, null));
        when(prerequisites.resolveExecutionProfile(any())).thenReturn(null);
        assertThrows(
                SubmissionException.class,
                () -> service.create(user, UUID.randomUUID().toString(), request("source")));
        assertEquals(before, jdbc.queryForObject("SELECT COUNT(*) FROM submission", Long.class));
    }

    @Test
    void emptyAndSingleLineDiagnosticsAllowCompilationFailureToFinish() {
        for (String message :
                List.of("", "\u001b[31m", "/workdir/solution.cpp:5: error a/b and 2/3", "x".repeat(8192))) {
            String id = service.create(user, UUID.randomUUID().toString(), request("source"))
                    .view()
                    .id();
            String task = UUID.randomUUID().toString();
            results.finished(
                    id,
                    task,
                    1,
                    Instant.now(),
                    new FormalResult(JudgeVerdict.CE, null, null, null, null, null, message));
            var view = service.get(user, id);
            assertEquals("DONE", view.status());
            assertEquals("CE", view.verdict());
            if (message.startsWith("/")) assertEquals("solution.cpp:5: error a/b and 2/3", view.message());
            else if (message.length() == 8192) assertEquals(message, view.message());
            else assertNull(view.message());
        }
    }

    @Test
    void infrastructureFailureAlwaysUsesASafeMessage() {
        String id = service.create(user, UUID.randomUUID().toString(), request("source"))
                .view()
                .id();
        var failure = new FormalResult(JudgeVerdict.SE, null, null, null, null, null, "internal path");
        results.finished(id, UUID.randomUUID().toString(), 1, Instant.now(), failure);
        var view = service.get(user, id);
        assertEquals("SE", view.verdict());
        assertEquals("平台判题暂时失败，请稍后重新提交。", view.message());
    }

    @Test
    void completedCanArriveBeforeStartedWithoutStateRegression() {
        String id = service.create(user, UUID.randomUUID().toString(), request("source"))
                .view()
                .id();
        String task = UUID.randomUUID().toString();
        var result = new FormalResult(JudgeVerdict.WA, null, null, 1, 3, 3, null);
        assertEquals("PENDING", service.get(user, id).status());
        results.finished(id, task, 2, Instant.now(), result);
        results.finished(id, task, 2, Instant.now(), null);
        results.started(id, task, 1);
        var view = service.get(user, id);
        assertEquals("DONE", view.status());
        assertEquals("WA", view.verdict());
        assertEquals(1, view.passedTestcaseCount());
        assertFalse(json.writeValueAsString(view).contains("source"));
    }

    @Test
    void progressUsesOnlyOwnFormalSubmissionsAndKeepsAnyAcceptedResult() {
        String accepted = service.create(user, UUID.randomUUID().toString(), request("// accepted"))
                .view()
                .id();
        var unseen = UUID.randomUUID();
        var ids = List.of(unseen.toString(), problem.toString().toUpperCase(Locale.ROOT));
        assertEquals(
                List.of(new ProblemProgress(unseen, "UNATTEMPTED"), new ProblemProgress(problem, "ATTEMPTED")),
                readService.progress(user, ids).items());
        complete(accepted, "AC", 3);
        String newer = service.create(user, UUID.randomUUID().toString(), request("// newer attempt"))
                .view()
                .id();
        complete(newer, "WA", 1);
        reset(prerequisites);
        assertEquals(
                List.of(new ProblemProgress(unseen, "UNATTEMPTED"), new ProblemProgress(problem, "SOLVED")),
                readService.progress(user, ids).items());
        assertEquals(
                "UNATTEMPTED",
                readService
                        .progress(UUID.randomUUID().toString(), ids)
                        .items()
                        .getLast()
                        .status());
        verifyNoInteractions(prerequisites);
    }

    @Test
    void progressRejectsMalformedAndDuplicateIdsAndAcceptsOneFullIndexedPage() {
        var ids =
                IntStream.range(0, 101).mapToObj(i -> new UUID(0, i).toString()).toList();
        assertEquals(
                100, readService.progress(user, ids.subList(0, 100)).items().size());
        String id = "019c8e42-7f70-7000-8000-000000000001";
        for (var invalid : List.of(
                List.<String>of(),
                List.of("019c8e4-27f70-7000-8000-000000000001"),
                List.of(id, id.toUpperCase(Locale.ROOT)),
                ids)) {
            var rejected = assertThrows(SubmissionException.class, () -> readService.progress(user, invalid));
            assertEquals("INVALID_PROGRESS_QUERY", rejected.code());
        }
        assertEquals("user_id,problem_id", jdbc.queryForObject("""
                SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index)
                FROM information_schema.statistics
                WHERE table_schema = DATABASE() AND table_name = 'submission'
                  AND index_name = 'submission_owner_problem'
                """, String.class));
    }

    @Test
    void historyIntersectsOwnerTitleLanguageVerdictAndUtcBeforePaging() {
        var start = Instant.parse("2026-10-04T00:00:00.123456Z");
        var end = start.plusSeconds(1);
        String otherProblem = UUID.randomUUID().toString();
        String title = "前缀A+B%_后缀";
        String first = putHistory(user, problem.toString(), title, "cpp", start, "WA");
        String second = putHistory(user, otherProblem, title, "cpp", start.plusNanos(1000), "WA");
        putHistory(user, otherProblem, title, "cpp", end, "WA");
        putHistory(user, otherProblem, title, "cpp", start.minusNanos(1000), "WA");
        putHistory(user, otherProblem, title, "cpp", start, "AC");
        putHistory(user, otherProblem, title, "java", start, "WA");
        putHistory(user, otherProblem, "前缀A+Bxyz后缀", "cpp", start, "WA");
        putHistory(UUID.randomUUID().toString(), otherProblem, title, "cpp", start, "WA");
        reset(prerequisites);
        int page = 1;
        for (String id : List.of(second, first)) {
            var all = readService.history(
                    user,
                    new HistoryQuery(null, "ALL", "A+B%_", "cpp", start.toString(), end.toString(), "WA", page++, 1));
            assertEquals(List.of(id), all.items().stream().map(View::id).toList());
            assertEquals(2, all.totalElements());
            assertEquals(2, all.totalPages());
        }
        // 用非整微秒的时间界限验证 JDBC 不会把两端向下舍入。
        var query = new HistoryQuery(
                otherProblem,
                null,
                "A+B%_",
                "cpp",
                start.plusNanos(1).toString(),
                start.plusNanos(1001).toString(),
                "WA",
                1,
                20);
        assertEquals(
                List.of(second),
                readService.history(user, query).items().stream().map(View::id).toList());
        var singleProblem = new HistoryQuery(
                problem.toString(), null, "A+B%_", "cpp", start.toString(), end.toString(), "WA", 1, 20);
        assertEquals(
                List.of(first),
                readService.history(user, singleProblem).items().stream()
                        .map(View::id)
                        .toList());
        verifyNoInteractions(prerequisites);
    }

    private String putHistory(
            String account, String problemId, String title, String language, Instant at, String verdict) {
        String id = UUID.randomUUID().toString();
        var view =
                new View(id, problemId, title, language, "DONE", at, verdict, null, null, null, null, null, null, at);
        jdbc.update(
                """
                INSERT INTO submission(id,user_id,problem_id,status,read_model,source,created_at)
                VALUES(?,?,?,'DONE',?,'private',?)
                """,
                id,
                account,
                problemId,
                json.writeValueAsString(view),
                java.time.LocalDateTime.ofInstant(at, java.time.ZoneOffset.UTC));
        return id;
    }

    private HistoryPage problemHistory(String userId, String problemId, int page, int size, String verdict) {
        return readService.history(
                userId, new HistoryQuery(problemId, null, null, null, null, null, verdict, page, size));
    }

    @Test
    void historyIsOwnerAndProblemScopedStableAndNeverIncludesSource() {
        String first = service.create(user, UUID.randomUUID().toString(), request("// first original\nint main() {} "))
                .view()
                .id();
        String second = service.create(user, UUID.randomUUID().toString(), request("// second original"))
                .view()
                .id();
        String otherUser = UUID.randomUUID().toString();
        service.create(otherUser, UUID.randomUUID().toString(), request("// another account"));
        String otherProblem = UUID.randomUUID().toString();
        String foreignProblemId = UUID.randomUUID().toString();
        var foreignView = new View(
                foreignProblemId,
                otherProblem,
                "Another title",
                "cpp",
                "PENDING",
                Instant.now(),
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null);
        store.put(
                foreignProblemId,
                user,
                otherProblem,
                json.writeValueAsString(foreignView),
                "// another problem",
                java.time.LocalDateTime.now());
        jdbc.update("UPDATE submission SET created_at='2026-09-07 00:00:00' WHERE id IN (?,?)", first, second);
        var expected = java.util.stream.Stream.of(first, second)
                .sorted(Comparator.reverseOrder())
                .toList();
        var page = problemHistory(user, problem.toString(), 1, 1, null);
        assertEquals(2, page.totalElements());
        assertEquals(2, page.totalPages());
        assertEquals(expected.get(0), page.items().getFirst().id());
        assertEquals(
                expected.get(1),
                problemHistory(user, problem.toString(), 2, 1, null)
                        .items()
                        .getFirst()
                        .id());
        assertTrue(problemHistory(user, problem.toString(), 3, 1, null).items().isEmpty());
        assertFalse(json.writeValueAsString(page).contains("original"));
        assertEquals(0, problemHistory(user, problem.toString(), 1, 20, "AC").totalElements());
        complete(first, "AC", 3);
        assertEquals(
                first,
                problemHistory(user, problem.toString(), 1, 20, "AC")
                        .items()
                        .getFirst()
                        .id());
        reset(prerequisites); // History remains available without querying today's problem publication.
        assertEquals(
                "// first original\nint main() {} ",
                readService.source(user, first).source());
        assertFalse(readService.source(user, first).toString().contains("original"));
        assertEquals(
                readService.source(user, first).source(),
                service.getJudgeInput(first).completeSource());
        var denied = assertThrows(SubmissionException.class, () -> readService.source(otherUser, first));
        var missing = assertThrows(
                SubmissionException.class,
                () -> readService.source(otherUser, UUID.randomUUID().toString()));
        assertEquals(denied.getMessage(), missing.getMessage());
        assertTrue(problemHistory(UUID.randomUUID().toString(), problem.toString(), 1, 20, null)
                .items()
                .isEmpty());
        assertThrows(SubmissionException.class, () -> problemHistory(user, problem.toString(), 0, 20, null));
        assertThrows(SubmissionException.class, () -> problemHistory(user, problem.toString(), 1, 101, null));
        assertThrows(SubmissionException.class, () -> problemHistory(user, problem.toString(), 1, 20, "anything"));
        verifyNoInteractions(prerequisites);
        var plan = jdbc.queryForList(
                "EXPLAIN SELECT read_model FROM submission WHERE user_id=? AND problem_id=? ORDER BY created_at DESC,id DESC LIMIT 20",
                user,
                problem.toString());
        assertTrue(plan.getFirst().get("possible_keys").toString().contains("submission_owner"));
    }

    private void complete(String id, String verdict, int passed) {
        var result = new FormalResult(JudgeVerdict.valueOf(verdict), null, null, passed, 3, 3, null);
        results.finished(id, UUID.randomUUID().toString(), 1, Instant.now(), result);
    }
}
