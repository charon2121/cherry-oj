package com.cherryoj.judgingservice.formal;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.http.Utf8;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.persistence.StubJudgeNodes;
import com.cherryoj.judgingservice.problem.*;
import com.cherryoj.messaging.OutboxStore;
import com.cherryoj.messaging.OutboxStore.Failure;
import com.cherryoj.persistence.UuidV7;
import java.security.SecureRandom;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.ObjectMapper;

@org.springframework.test.context.ActiveProfiles("test")
@SpringBootTest(properties = {"cherry.formal.enabled=false"})
@Testcontainers
class FormalTaskStoreTests {
    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("judging");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", MYSQL::getJdbcUrl);
        registry.add("spring.datasource.username", MYSQL::getUsername);
        registry.add("spring.datasource.password", MYSQL::getPassword);
    }

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PlatformTransactionManager manager;

    @Autowired
    ObjectMapper json;

    MutableClock clock;
    FormalTaskStore store;

    private List<String> pendingPayloads() {
        return jdbc.queryForList("""
                SELECT payload FROM outbox_event
                WHERE published=FALSE AND dead_lettered=FALSE AND next_attempt_at<=?
                ORDER BY created_at ASC,event_id ASC LIMIT 50
                """, String.class, LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC));
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM outbox_event");
        jdbc.update("DELETE FROM judge_attempt");
        jdbc.update("DELETE FROM judge_task");
        jdbc.update("DELETE FROM inbox_event");
        clock = new MutableClock();
        store = new FormalTaskStore(jdbc, manager, new UuidV7(clock, new SecureRandom()), clock, json);
    }

    @Test
    void duplicateRequestsAndExpiredLeaseCannotProduceTwoTerminalResults() {
        String id = UUID.randomUUID().toString(), event = UUID.randomUUID().toString();
        store.receive(event, id, clock.instant(), "a".repeat(32), null);
        store.receive(event, id, clock.instant(), "a".repeat(32), null);
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM judge_task", Integer.class));
        var old = store.claim(Duration.ofSeconds(10));
        assertNull(store.claim(Duration.ofSeconds(10)));
        clock.advance(11);
        var current = store.claim(Duration.ofSeconds(10));
        assertEquals(2, current.attemptNo());
        assertFalse(store.renew(old, Duration.ofSeconds(10)));
        var deadline = FormalDeadline.resolved(current.createdAt().toInstant(ZoneOffset.UTC), Duration.ofSeconds(31));
        assertFalse(store.finish(old, deadline, Map.of("verdict", "AC"), null, null, null));
        assertTrue(store.finish(current, deadline, Map.of("verdict", "WA"), "b".repeat(64), null, null));
        assertFalse(store.finish(current, deadline, Map.of("verdict", "AC"), null, null, null));
        assertEquals(
                1,
                pendingPayloads().stream()
                        .filter(e -> e.contains("JudgeCompleted"))
                        .count());
        assertEquals(
                "ABANDONED", jdbc.queryForObject("SELECT status FROM judge_attempt WHERE attempt_no=1", String.class));
        // 判题实际读取的数据指纹随结果保存，旧租约的迟到结果不会覆盖它
        assertEquals(
                "b".repeat(64),
                jdbc.queryForObject("SELECT test_data_digest FROM judge_attempt WHERE attempt_no=2", String.class));
        assertNull(jdbc.queryForObject("SELECT test_data_digest FROM judge_attempt WHERE attempt_no=1", String.class));
        assertNull(store.claim(Duration.ofSeconds(10)));
    }

    @Test
    void invalidFrozenInputFailsWithoutLookingUpCurrentDataOrRetrying() {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        when(judgeInputs.get(id, null)).thenReturn(input(id, problem, null));
        var runner = new FormalAttemptRunner(
                store,
                judgeInputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                testData,
                properties(),
                clock,
                new LanguageCatalog(json));

        runner.execute(store.claim(Duration.ofSeconds(30)));
        verifyNoInteractions(testData, nodes, judge);
        assertEquals("INVALID_JUDGE_INPUT", jdbc.queryForObject("SELECT error_code FROM judge_attempt", String.class));
        assertTrue(pendingPayloads().stream().anyMatch(event -> event.contains("JudgeFailed")));
        clock.advance(30);
        assertNull(store.claim(Duration.ofSeconds(30)));
    }

    @ParameterizedTest
    @CsvSource({
        "480,1,0,0,JUDGE_DEADLINE_EXCEEDED",
        "300,1,1,0,JUDGE_DEADLINE_EXCEEDED",
        "0,150,1,0,JUDGE_BUDGET_UNAVAILABLE",
        "268,1,1,1,NO_MATCHING_JUDGE_NODE",
        "267,1,1,1,JUDGE_BUDGET_UNAVAILABLE"
    })
    void queueAndRetryShareTheOriginalDeadline(long queueSeconds, int count, int fetches, int routes, String failure) {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(
                UUID.randomUUID().toString(), id, clock.instant().minusSeconds(queueSeconds), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        var input = input(id, problem, "a".repeat(64));
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.byDigest(problem, input.testDataDigest(), null))
                .thenReturn(new ProblemTestData("/data/p", input.testDataDigest(), count, 10, 0L, null));
        var runner = new FormalAttemptRunner(
                store,
                judgeInputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                testData,
                properties(),
                clock,
                new LanguageCatalog(json));

        // 一个测试点需要 31s + 3µs。已排队 268s 时还能派发，但退避 1s 后不再够用。
        runner.execute(store.claim(Duration.ofSeconds(30)));
        clock.advance(2);
        var retry = store.claim(Duration.ofSeconds(30));
        if (retry != null) runner.execute(retry);
        verify(judgeInputs, times(fetches)).get(id, null);
        verify(nodes, times(routes)).candidates(eq("cpp"), any());
        verifyNoInteractions(judge);
        var terminal = pendingPayloads().stream()
                .map(json::readTree)
                .filter(event -> event.path("eventType").asString().equals("JudgeFailed"))
                .toList();
        assertEquals(1, terminal.size());
        assertEquals(failure, terminal.getFirst().at("/payload/errorCode").asString());
    }

    @Test
    void resolvedBudgetSurvivesLeaseLossAndFailedInputFetchOnRetry() {
        var submitted = clock.instant().minusSeconds(260);
        store.receive(UUID.randomUUID().toString(), UUID.randomUUID().toString(), submitted, "a".repeat(32), null);
        var first = store.claim(Duration.ofSeconds(5));
        var resolved = FormalDeadline.resolved(submitted, Duration.ofSeconds(31));
        assertTrue(store.recordBudget(first, resolved));
        clock.advance(6);
        var second = store.claim(Duration.ofSeconds(30));
        assertEquals(resolved, second.deadline());
        assertFalse(store.recordBudget(first, FormalDeadline.resolved(submitted, Duration.ofSeconds(150))));
        // 剩余 34 秒，取数失败后若再退避 5 秒，将无法容纳原预算。
        assertTrue(
                store.finish(second, second.deadline(), null, null, "JUDGE_EXECUTION_FAILED", Duration.ofSeconds(5)));
        clock.advance(5);
        assertNull(store.claim(Duration.ofSeconds(30)));
        assertTrue(pendingPayloads().stream().anyMatch(event -> event.contains("JudgeFailed")));
    }

    @Test
    void expirationDoesNotRequireAnExecutionSlotOrAcceptLateWrites() {
        var submitted = clock.instant();
        store.receive(UUID.randomUUID().toString(), UUID.randomUUID().toString(), submitted, "a".repeat(32), null);
        var running = store.claim(Duration.ofSeconds(600));
        var deadline = FormalDeadline.resolved(submitted, Duration.ofSeconds(31));
        assertTrue(store.recordBudget(running, deadline));
        store.receive(UUID.randomUUID().toString(), UUID.randomUUID().toString(), submitted, "b".repeat(32), null);
        clock.advance(299);
        store.expireDue();
        assertEquals(1, pendingPayloads().size());
        clock.advance(1);
        store.expireDue();
        assertFalse(store.renew(running, Duration.ofSeconds(600)));
        assertFalse(store.finish(running, deadline, Map.of("verdict", "AC"), null, null, null));
        assertEquals(
                1,
                pendingPayloads().stream()
                        .filter(e -> e.contains("JudgeFailed"))
                        .count());
        clock.advance(180);
        store.expireDue();
        store.expireDue();
        assertEquals(
                2,
                pendingPayloads().stream()
                        .filter(e -> e.contains("JudgeFailed"))
                        .count());
        assertEquals(
                2,
                jdbc.queryForObject(
                        "SELECT COUNT(*) FROM judge_attempt WHERE error_code='JUDGE_DEADLINE_EXCEEDED'",
                        Integer.class));
        assertNull(store.claim(Duration.ofSeconds(30)));
    }

    @Test
    void successAfterTheDeadlineFailsEvenWithAnActiveLease() {
        String id = UUID.randomUUID().toString();
        var submitted = clock.instant().minusSeconds(299);
        store.receive(UUID.randomUUID().toString(), id, submitted, "a".repeat(32), null);
        var task = store.claim(Duration.ofSeconds(30));
        var deadline = FormalDeadline.resolved(submitted, Duration.ofSeconds(31));
        clock.advance(2);
        assertTrue(store.finish(task, deadline, Map.of("verdict", "AC"), "b".repeat(64), null, null));

        assertEquals(
                "JUDGE_DEADLINE_EXCEEDED", jdbc.queryForObject("SELECT error_code FROM judge_attempt", String.class));
        assertNull(jdbc.queryForObject("SELECT test_data_digest FROM judge_attempt", String.class));
        assertTrue(pendingPayloads().stream().anyMatch(event -> event.contains("JudgeFailed")));
        assertTrue(pendingPayloads().stream().noneMatch(event -> event.contains("JudgeCompleted")));
        assertNull(store.claim(Duration.ofSeconds(30)));
    }

    private record Routing(
            FormalAttemptRunner runner, JudgeGateway judge, JudgeNodeRepository nodes, JudgeNodeRepository.Node node) {}

    private Routing routedTask() {
        String id = UUID.randomUUID().toString();
        String problem = UUID.randomUUID().toString();
        String digest = "a".repeat(64);
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judge = mock(JudgeGateway.class);
        var inputs = mock(JudgeInputClient.class);
        var data = mock(ProblemTestDataClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var node = new JudgeNodeRepository.Node("one", UUID.randomUUID().toString(), "http://judge.test", null);
        when(inputs.get(id, null)).thenReturn(input(id, problem, digest));
        when(data.byDigest(problem, digest, null)).thenReturn(new ProblemTestData("/data", digest, 1, 10, 0L, null));
        when(nodes.online(eq("cpp"), any())).thenReturn(List.of(node));
        StubJudgeNodes.available(nodes, clock, "cpp", node);
        var runner = new FormalAttemptRunner(
                store,
                inputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                data,
                properties(),
                clock,
                new LanguageCatalog(json));
        return new Routing(runner, judge, nodes, node);
    }

    @ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {true, false})
    void capacityWaitsResumeTheSameAttemptAndNeverOutliveTheFrozenDeadline(boolean expires) throws Exception {
        var route = routedTask();
        doReturn(List.of(new JudgeNodeRepository.Candidate(route.node(), 1, 1, 2, 2, 0)))
                .when(route.nodes())
                .candidates(eq("cpp"), any());
        FormalTaskStore.Task first = store.claim(Duration.ofSeconds(30));
        route.runner().execute(first);
        for (int wait = 0; wait < 5; wait++) {
            assertNull(store.claim(Duration.ofSeconds(30)));
            clock.advance(3);
            var next = store.claim(Duration.ofSeconds(30));
            assertEquals(1, next.attemptNo());
            assertNotEquals(first.leaseToken(), next.leaseToken());
            assertEquals(Duration.ofSeconds(31).plusNanos(3000), next.deadline().budget());
            assertEquals(
                    first.createdAt().toInstant(ZoneOffset.UTC).plusSeconds(300),
                    next.deadline().expiresAt());
            assertFalse(store.recordNode(first, "old"));
            route.runner().execute(next);
        }
        verifyNoInteractions(route.judge());
        if (expires) {
            clock.advance(285);
            store.expireDue();
            verifyNoInteractions(route.judge());
            assertTrue(pendingPayloads().stream().anyMatch(e -> e.contains(FormalDeadline.EXPIRED)));
        } else {
            doReturn(List.of(new JudgeNodeRepository.Candidate(route.node(), 1, 1, 0, 0, 0)))
                    .when(route.nodes())
                    .candidates(eq("cpp"), any());
            when(route.judge().judge(any(), any(), any(), any()))
                    .thenReturn(new JudgeGateway.JudgeResult("AC", 1L, 1L, 100, null, null, "a".repeat(64)));
            clock.advance(3);
            route.runner().execute(store.claim(Duration.ofSeconds(30)));
            verify(route.judge()).judge(any(), any(), any(), any());
            assertTrue(pendingPayloads().stream().anyMatch(e -> e.contains("JudgeCompleted")));
        }
        assertNull(store.claim(Duration.ofSeconds(30)));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM judge_attempt", Integer.class));
        assertEquals(2, pendingPayloads().size());
        for (var event : pendingPayloads())
            assertEquals(1, json.readTree(event).at("/payload/attemptNo").asInt());
    }

    @Test
    void singleNodeRecoveryOutlastsTheNormalRetryBackoff() throws Exception {
        var route = routedTask();
        when(route.judge().judge(any(), any(), any(), any()))
                .thenReturn(
                        new JudgeGateway.JudgeResult("SE", null, null, null),
                        new JudgeGateway.JudgeResult("AC", 1L, 1L, 100, null, null, "a".repeat(64)));
        route.runner().execute(store.claim(Duration.ofSeconds(30)));
        clock.advance(1);
        for (int wait = 0; wait < 5; wait++) {
            var task = store.claim(Duration.ofSeconds(30));
            assertEquals(2, task.attemptNo());
            route.runner().execute(task);
            clock.advance(3);
        }
        route.runner().execute(store.claim(Duration.ofSeconds(30)));
        verify(route.judge(), times(2)).judge(any(), any(), any(), any());
        assertEquals(
                2,
                pendingPayloads().stream()
                        .filter(e -> e.contains("JudgeStarted"))
                        .count());
        assertTrue(pendingPayloads().stream().anyMatch(e -> e.contains("JudgeCompleted")));
    }

    @Test
    void actualOverloadResponsesStillConsumeTheAttemptLimit() throws Exception {
        var route = routedTask();
        when(route.judge().judge(any(), any(), any(), any())).thenThrow(new JudgeGateway.JudgeCallException(503));
        for (int attempt = 1; attempt <= 3; attempt++) {
            route.runner().execute(store.claim(Duration.ofSeconds(30)));
            clock.advance(6);
        }
        assertNull(store.claim(Duration.ofSeconds(30)));
        verify(route.judge(), times(3)).judge(any(), any(), any(), any());
        assertTrue(pendingPayloads().stream().anyMatch(e -> e.contains("JUDGE_HTTP_503")));
    }

    @Test
    void losingOwnershipWhileReservingANodePreventsDispatchAndReleasesTheReservation() {
        var route = routedTask();
        doAnswer(call -> {
                    clock.advance(31);
                    assertEquals(2, store.claim(Duration.ofSeconds(30)).attemptNo());
                    return true;
                })
                .when(route.nodes())
                .reserve(any());
        route.runner().execute(store.claim(Duration.ofSeconds(30)));
        verifyNoInteractions(route.judge());
        verify(route.nodes()).release(any(), eq(Duration.ZERO));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(node_id) FROM judge_attempt", Integer.class));
        assertEquals(
                "ABANDONED", jdbc.queryForObject("SELECT status FROM judge_attempt WHERE attempt_no=1", String.class));
        assertEquals(2, pendingPayloads().size());
    }

    @Test
    void nodeFailureRetriesBoundedlyThenPublishesSe() {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        var input = input(id, problem, "a".repeat(64));
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.byDigest(problem, input.testDataDigest(), null))
                .thenReturn(new ProblemTestData("/data/p", input.testDataDigest(), 1, 10, 0L, null));
        var runner = new FormalAttemptRunner(
                store,
                judgeInputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                testData,
                properties(),
                clock,
                new LanguageCatalog(json));
        for (int attempt = 1; attempt <= 3; attempt++) {
            runner.execute(store.claim(Duration.ofSeconds(30)));
            clock.advance(6);
        }
        assertNull(store.claim(Duration.ofSeconds(30)));
        assertEquals(
                1,
                pendingPayloads().stream()
                        .filter(e -> e.contains("JudgeFailed"))
                        .count());
        verify(nodes, times(3)).candidates(eq("cpp"), any());
        verifyNoInteractions(judge);
    }

    @Test
    void retriesUseTheFrozenDigestAndNeverAcceptADifferentDataset() throws Exception {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        String digest = "a".repeat(64), other = "b".repeat(64);
        var input = input(id, problem, digest);
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.byDigest(problem, digest, null))
                .thenReturn(
                        new ProblemTestData("/data/wrong", other, 1, 10, 0L, null),
                        new ProblemTestData("/data/frozen", digest, 1, 10, 0L, null));
        StubJudgeNodes.available(
                nodes,
                clock,
                "cpp",
                new JudgeNodeRepository.Node("node", UUID.randomUUID().toString(), "http://judge.test", null));
        var passed = List.of(new JudgeGateway.TestcaseResult(1, "AC", 10L, 100L));
        var request = new JudgeGateway.JudgeRequest(
                id, problem, "/data/frozen", "cpp", input.completeSource(), null, input.effectiveLimits(), "submit");
        when(judge.judge(eq("http://judge.test"), eq(request), isNull(), any()))
                .thenReturn(
                        new JudgeGateway.JudgeResult("AC", 10L, 100L, 100, null, passed, other),
                        new JudgeGateway.JudgeResult("AC", 10L, 100L, 100, null, passed, digest));
        var runner = new FormalAttemptRunner(
                store,
                judgeInputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                testData,
                properties(),
                clock,
                new LanguageCatalog(json));
        runner.execute(store.claim(Duration.ofSeconds(30)));
        verifyNoInteractions(judge);
        clock.advance(2);
        runner.execute(store.claim(Duration.ofSeconds(30)));
        assertTrue(pendingPayloads().stream().noneMatch(event -> event.contains("JudgeCompleted")));
        clock.advance(16);
        runner.execute(store.claim(Duration.ofSeconds(30)));
        verify(testData, times(3)).byDigest(problem, digest, null);
        verify(testData, never()).current(anyString(), any());
        assertEquals(
                digest,
                jdbc.queryForObject("SELECT test_data_digest FROM judge_attempt WHERE attempt_no=3", String.class));
        assertTrue(pendingPayloads().stream().anyMatch(event -> event.contains("JudgeCompleted")));
    }

    @Test
    void missingResultDigestForcesRetryWithFrozenSourceLimitsAndData() throws Exception {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        String digest = "a".repeat(64);
        var input = input(id, problem, digest);
        var properties = properties();
        String endpoint = "http://judge.test";
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.byDigest(problem, digest, null))
                .thenReturn(
                        new ProblemTestData("/data/first", digest, 2, 20, 10L, null),
                        new ProblemTestData("/data/restored", digest, 2, 20, 10L, null));
        StubJudgeNodes.available(
                nodes,
                clock,
                "cpp",
                new JudgeNodeRepository.Node("node", UUID.randomUUID().toString(), endpoint, null));
        var firstRequest = new JudgeGateway.JudgeRequest(
                id, problem, "/data/first", "cpp", input.completeSource(), null, input.effectiveLimits(), "submit");
        var retryRequest = new JudgeGateway.JudgeRequest(
                id, problem, "/data/restored", "cpp", input.completeSource(), null, input.effectiveLimits(), "submit");
        var budget = Duration.ofSeconds(32).plusNanos(6000);
        var passed = List.of(
                new JudgeGateway.TestcaseResult(1, "AC", 10L, 100L),
                new JudgeGateway.TestcaseResult(2, "AC", 10L, 100L));
        when(judge.judge(endpoint, firstRequest, null, budget))
                .thenReturn(new JudgeGateway.JudgeResult("AC", 20L, 100L, 100, null, passed, null));
        when(judge.judge(endpoint, retryRequest, null, budget))
                .thenReturn(new JudgeGateway.JudgeResult("AC", 20L, 100L, 100, null, passed, digest));

        var runner = new FormalAttemptRunner(
                store,
                judgeInputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                testData,
                properties,
                clock,
                new LanguageCatalog(json));
        runner.execute(store.claim(Duration.ofSeconds(30)));
        assertEquals("TEST_DATA_INVALID", jdbc.queryForObject("SELECT error_code FROM judge_attempt", String.class));
        assertTrue(pendingPayloads().stream().noneMatch(event -> event.contains("JudgeCompleted")));
        clock.advance(16);
        runner.execute(store.claim(Duration.ofSeconds(30)));

        verify(judgeInputs, times(2)).get(id, null);
        verify(testData, times(2)).byDigest(problem, digest, null);
        verify(testData, never()).current(anyString(), any());
        verify(judge).judge(endpoint, firstRequest, null, budget);
        verify(judge).judge(endpoint, retryRequest, null, budget);
        assertEquals(
                digest,
                jdbc.queryForObject("SELECT test_data_digest FROM judge_attempt WHERE attempt_no=2", String.class));
        var completion = pendingPayloads().stream()
                .map(event -> json.readTree(event))
                .filter(event -> event.path("eventType").asString().equals("JudgeCompleted"))
                .findFirst()
                .orElseThrow();
        assertEquals(
                "AC", completion.path("payload").path("result").path("verdict").asString());
        assertEquals(
                2,
                completion.path("payload").path("result").path("testcaseCount").asInt());
    }

    @Test
    void retryFailsOverToAnotherOnlineNodeAcrossInstancesAndRecordsAttemptNodeId() throws Exception {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        String digest = "c".repeat(64);
        var input = input(id, problem, digest);
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.byDigest(problem, digest, null))
                .thenReturn(new ProblemTestData("/data/p", digest, 1, 10, 0L, null));
        var nodeA = new JudgeNodeRepository.Node("node-a", UUID.randomUUID().toString(), "http://node-a.test", null);
        var nodeB = new JudgeNodeRepository.Node("node-b", UUID.randomUUID().toString(), "http://node-b.test", null);
        StubJudgeNodes.available(nodes, clock, "cpp", nodeA, nodeB);
        when(judge.judge(eq("http://node-a.test"), any(), any(), any()))
                .thenReturn(new JudgeGateway.JudgeResult("SE", null, null, null));
        when(judge.judge(eq("http://node-b.test"), any(), any(), any()))
                .thenReturn(new JudgeGateway.JudgeResult(
                        "AC",
                        10L,
                        100L,
                        100,
                        null,
                        List.of(new JudgeGateway.TestcaseResult(1, "AC", 10L, 100L)),
                        digest));

        var firstRunner = new FormalAttemptRunner(
                store,
                judgeInputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                testData,
                properties(),
                clock,
                new LanguageCatalog(json));
        firstRunner.execute(store.claim(Duration.ofSeconds(30)));
        assertEquals(
                "node-a", jdbc.queryForObject("SELECT node_id FROM judge_attempt WHERE attempt_no=1", String.class));

        // 第二个路由器共享节点冷却状态，并优先选择本任务未尝试的节点。
        clock.advance(2);
        var secondRunner = new FormalAttemptRunner(
                store,
                judgeInputs,
                StubJudgeNodes.router(nodes, clock),
                judge,
                testData,
                properties(),
                clock,
                new LanguageCatalog(json));
        secondRunner.execute(store.claim(Duration.ofSeconds(30)));

        assertEquals(
                "node-b", jdbc.queryForObject("SELECT node_id FROM judge_attempt WHERE attempt_no=2", String.class));
        verify(judge, times(1)).judge(eq("http://node-a.test"), any(), any(), any());
        verify(judge, times(1)).judge(eq("http://node-b.test"), any(), any(), any());
        assertEquals(
                1,
                pendingPayloads().stream()
                        .filter(e -> e.contains("JudgeCompleted"))
                        .count());
    }

    @Test
    void outboxClaimIsDisjointAcrossReplicasAndRecoversAfterLeaseExpiry() {
        String id1 = UUID.randomUUID().toString();
        String id2 = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id1, clock.instant(), "a".repeat(32), null);
        store.receive(UUID.randomUUID().toString(), id2, clock.instant(), "a".repeat(32), null);
        store.claim(Duration.ofSeconds(30));
        store.claim(Duration.ofSeconds(30));

        var batchA = store.claimOutbox(1, Duration.ofSeconds(30));
        var batchB = store.claimOutbox(1, Duration.ofSeconds(30));
        var batchC = store.claimOutbox(1, Duration.ofSeconds(30));

        assertEquals(1, batchA.size());
        assertEquals(1, batchB.size());
        assertNotEquals(batchA.getFirst().id(), batchB.getFirst().id());
        assertTrue(batchC.isEmpty());

        store.markPublished(batchA.getFirst().id(), batchA.getFirst().leaseToken());

        // 模拟 batchB 所在副本崩溃：租约到期后其他副本自动接管，已发布的 batchA 不会被重复认领。
        clock.advance(31);
        var recovered = store.claimOutbox(10, Duration.ofSeconds(30));
        assertEquals(1, recovered.size());
        assertEquals(batchB.getFirst().id(), recovered.getFirst().id());
        var stale = batchB.getFirst();
        for (int attempts : new int[] {0, OutboxStore.MAX_OUTBOX_ATTEMPTS - 1})
            assertEquals(
                    Failure.LEASE_LOST, store.recordPublishFailure(stale.id(), stale.leaseToken(), attempts, "late"));
        store.markPublished(stale.id(), stale.leaseToken());
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        assertEquals(
                Failure.RETRY,
                store.recordPublishFailure(stale.id(), recovered.getFirst().leaseToken(), 0, "retry"));
    }

    @Test
    void aDeadLetteredTerminalEventRecoversWithoutAnotherAttempt() {
        String submission = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), submission, clock.instant(), "a".repeat(32), null);
        var task = store.claim(Duration.ofSeconds(30));
        var started = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        store.markPublished(started.id(), started.leaseToken());
        assertTrue(store.finish(task, task.deadline(), Map.of("verdict", "AC"), "a".repeat(64), null, null));
        var terminal = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        assertTrue(terminal.payload().contains("JudgeCompleted"));
        assertEquals(
                Failure.DEAD_LETTERED,
                store.recordPublishFailure(
                        terminal.id(), terminal.leaseToken(), OutboxStore.MAX_OUTBOX_ATTEMPTS - 1, "TimeoutException"));
        clock.advance(OutboxStore.RECOVERY_DELAY.toSeconds() - 1);
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        clock.advance(1);
        var retry = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        assertEquals(terminal.id(), retry.id());
        assertEquals(terminal.payload(), retry.payload());
        assertEquals(terminal.key(), retry.key());
        assertEquals(OutboxStore.MAX_OUTBOX_ATTEMPTS, retry.attempts());
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        store.markPublished(retry.id(), retry.leaseToken());
        assertEquals(
                Boolean.TRUE,
                jdbc.queryForObject(
                        "SELECT published AND NOT dead_lettered FROM outbox_event WHERE event_id=?",
                        Boolean.class,
                        retry.id()));
        assertNull(store.claim(Duration.ofSeconds(30)));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM judge_attempt", Integer.class));
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    void duplicateRequestReplaysAnOldTerminalEventWithoutRerunning(boolean completed) {
        String submission = UUID.randomUUID().toString(),
                eventId = UUID.randomUUID().toString();
        var originalTime = clock.instant();
        Runnable receive = () -> store.receive(eventId, submission, originalTime, "a".repeat(32), null);
        receive.run();
        var task = store.claim(Duration.ofSeconds(30));
        var started = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        store.markPublished(started.id(), started.leaseToken());
        receive.run();
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        assertTrue(store.finish(
                task,
                task.deadline(),
                completed ? Map.of("verdict", "AC") : null,
                completed ? "a".repeat(64) : null,
                completed ? null : "JUDGE_SYSTEM_ERROR",
                null));
        var terminal = store.claimOutbox(1, Duration.ofSeconds(30)).getFirst();
        assertTrue(terminal.payload().contains(completed ? "JudgeCompleted" : "JudgeFailed"));
        receive.run();
        store.markPublished(terminal.id(), terminal.leaseToken());
        receive.run();
        assertTrue(store.claimOutbox(1, Duration.ofSeconds(30)).isEmpty());
        clock.advance(600);
        receive.run();
        receive.run();
        var replay = store.claimOutbox(10, Duration.ofSeconds(30));
        assertEquals(1, replay.size());
        assertEquals(terminal.payload(), replay.getFirst().payload());
        assertEquals(terminal.id(), replay.getFirst().id());
        assertNull(store.claim(Duration.ofSeconds(30)));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM judge_attempt", Integer.class));
        assertEquals(2, jdbc.queryForObject("SELECT COUNT(*) FROM outbox_event", Integer.class));
    }

    @Test
    void outboxBackoffPreventsHeadOfLineBlockingAndDeadLettersPoisonEvent() {
        String poisonSubmission = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), poisonSubmission, clock.instant(), "a".repeat(32), null);
        store.claim(Duration.ofSeconds(30));

        var claimed = store.claimOutbox(1, Duration.ofSeconds(30));
        assertEquals(1, claimed.size());
        String poisonEventId = claimed.getFirst().id();

        // 首次失败退避 5 秒；此时立刻入队的新事件应优先被认领，不受坏消息队头阻塞。
        assertEquals(
                Failure.RETRY,
                store.recordPublishFailure(poisonEventId, claimed.getFirst().leaseToken(), 0, "broker rejected"));
        String healthySubmission = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), healthySubmission, clock.instant(), "b".repeat(32), null);
        store.claim(Duration.ofSeconds(30));

        var nextBatch = store.claimOutbox(1, Duration.ofSeconds(30));
        assertEquals(1, nextBatch.size());
        assertEquals(healthySubmission, nextBatch.getFirst().key());
        store.markPublished(nextBatch.getFirst().id(), nextBatch.getFirst().leaseToken());

        // 坏消息在 4 秒时尚未到期，5 秒后到期并继续按指数退避，直到达到上限转入死信。
        clock.advance(4);
        assertTrue(store.claimOutbox(10, Duration.ofSeconds(30)).isEmpty());

        for (int attempt = 1; attempt < OutboxStore.MAX_OUTBOX_ATTEMPTS; attempt++) {
            clock.advance(OutboxStore.backoffSeconds(attempt - 1));
            var retryBatch = store.claimOutbox(10, Duration.ofSeconds(30));
            assertEquals(1, retryBatch.size());
            assertEquals(poisonEventId, retryBatch.getFirst().id());
            assertEquals(attempt, retryBatch.getFirst().attempts());
            var failure = store.recordPublishFailure(
                    poisonEventId, retryBatch.getFirst().leaseToken(), attempt, "record too large");
            assertEquals(
                    attempt + 1 == OutboxStore.MAX_OUTBOX_ATTEMPTS ? Failure.DEAD_LETTERED : Failure.RETRY, failure);
        }

        clock.advance(600);
        assertTrue(store.claimOutbox(10, Duration.ofSeconds(30)).isEmpty());
        assertTrue(pendingPayloads().isEmpty());
        assertEquals(
                Boolean.TRUE,
                jdbc.queryForObject(
                        "SELECT dead_lettered FROM outbox_event WHERE event_id=?", Boolean.class, poisonEventId));
    }

    private static FormalProperties properties() {
        return new FormalProperties(
                false,
                "requests",
                "lifecycle",
                "http://localhost",
                1,
                3,
                Duration.ofSeconds(30),
                Duration.ofSeconds(30),
                10,
                Duration.ofSeconds(1));
    }

    private JudgeInput input(String id, String problem, String digest) {
        return new JudgeInput(
                id,
                "2",
                problem,
                "cpp",
                "source",
                Utf8.sha256("source"),
                null,
                null,
                null,
                UUID.randomUUID().toString(),
                new JudgeGateway.JudgeLimits(1000, 2000, 3000L),
                "BASE",
                null,
                clock.instant(),
                digest);
    }

    static class MutableClock extends Clock {
        Instant now = Instant.parse("2026-09-07T00:00:00Z");

        void advance(long seconds) {
            now = now.plusSeconds(seconds);
        }

        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        public Clock withZone(ZoneId zone) {
            return this;
        }

        public Instant instant() {
            return now;
        }
    }
}
