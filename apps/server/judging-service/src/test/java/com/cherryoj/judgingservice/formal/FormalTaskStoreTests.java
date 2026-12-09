package com.cherryoj.judgingservice.formal;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.judgingservice.application.JudgeNodeRouter;
import com.cherryoj.judgingservice.domain.UuidV7;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.problem.*;
import java.security.SecureRandom;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.ObjectMapper;

@org.springframework.test.context.ActiveProfiles("test")
@SpringBootTest(properties = {"cherry.formal.enabled=false"})
@Testcontainers
class FormalTaskStoreTests {
    @Container
    static final MySQLContainer<?> MYSQL = new MySQLContainer<>("mysql:8.4").withDatabaseName("judging");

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
        assertFalse(store.finish(old, Map.of("verdict", "AC"), null, null, null));
        assertTrue(store.finish(current, Map.of("verdict", "WA"), "b".repeat(64), null, null));
        assertFalse(store.finish(current, Map.of("verdict", "AC"), null, null, null));
        assertEquals(
                1,
                store.pending().stream()
                        .filter(e -> e.payload().contains("JudgeCompleted"))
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
    void nodeFailureRetriesBoundedlyThenPublishesSe() {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        var input = input(id, problem);
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.current(eq(problem), any()))
                .thenReturn(new ProblemTestData("/data/p", "a".repeat(64), 1, 10, 0L));
        var runner = new FormalAttemptRunner(
                store,
                judgeInputs,
                new JudgeNodeRouter(nodes, clock),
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
                store.pending().stream()
                        .filter(e -> e.payload().contains("JudgeFailed"))
                        .count());
        verify(nodes, times(3)).online(eq("cpp"), any());
        verifyNoInteractions(judge);
    }

    @Test
    void retryKeepsFrozenSourceAndLimitsAndUsesTheCurrentTestData() throws Exception {
        String id = UUID.randomUUID().toString(), problem = UUID.randomUUID().toString();
        store.receive(UUID.randomUUID().toString(), id, clock.instant(), "a".repeat(32), null);
        var judgeInputs = mock(JudgeInputClient.class);
        var nodes = mock(JudgeNodeRepository.class);
        var judge = mock(JudgeGateway.class);
        var testData = mock(ProblemTestDataClient.class);
        var input = input(id, problem);
        var properties = properties();
        String endpoint = "http://judge.test";
        String oldDigest = "a".repeat(64), currentDigest = "b".repeat(64);
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.current(problem, null))
                .thenReturn(
                        new ProblemTestData("/data/first", oldDigest, 1, 10, 5L),
                        new ProblemTestData("/data/current", currentDigest, 2, 20, 10L));
        when(nodes.online(eq("cpp"), any()))
                .thenReturn(List.of(
                        new JudgeNodeRepository.Node("node", UUID.randomUUID().toString(), endpoint, null)));
        var firstRequest = new JudgeGateway.JudgeRequest(
                id, problem, "/data/first", "cpp", input.completeSource(), null, input.effectiveLimits(), "submit");
        var retryRequest = new JudgeGateway.JudgeRequest(
                id, problem, "/data/current", "cpp", input.completeSource(), null, input.effectiveLimits(), "submit");
        when(judge.judge(endpoint, firstRequest, null, Duration.ofSeconds(31).plusNanos(3000)))
                .thenReturn(new JudgeGateway.JudgeResult("SE", null, null, null));
        var passed = List.of(
                new JudgeGateway.TestcaseResult(1, "AC", 10L, 100L),
                new JudgeGateway.TestcaseResult(2, "AC", 10L, 100L));
        when(judge.judge(endpoint, retryRequest, null, Duration.ofSeconds(32).plusNanos(6000)))
                .thenReturn(new JudgeGateway.JudgeResult("AC", 20L, 100L, 100, null, passed, currentDigest));

        var runner = new FormalAttemptRunner(
                store,
                judgeInputs,
                new JudgeNodeRouter(nodes, clock),
                judge,
                testData,
                properties,
                clock,
                new LanguageCatalog(json));
        runner.execute(store.claim(Duration.ofSeconds(30)));
        clock.advance(2);
        runner.execute(store.claim(Duration.ofSeconds(30)));

        verify(judgeInputs, times(2)).get(id, null);
        verify(testData, times(2)).current(problem, null);
        verify(judge).judge(endpoint, firstRequest, null, Duration.ofSeconds(31).plusNanos(3000));
        verify(judge).judge(endpoint, retryRequest, null, Duration.ofSeconds(32).plusNanos(6000));
        assertEquals(
                currentDigest,
                jdbc.queryForObject("SELECT test_data_digest FROM judge_attempt WHERE attempt_no=2", String.class));
        var completion = store.pending().stream()
                .map(event -> json.readTree(event.payload()))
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
        var input = input(id, problem);
        String digest = "c".repeat(64);
        when(judgeInputs.get(id, null)).thenReturn(input);
        when(testData.current(problem, null)).thenReturn(new ProblemTestData("/data/p", digest, 1, 10, 0L));
        var nodeA = new JudgeNodeRepository.Node("node-a", UUID.randomUUID().toString(), "http://node-a.test", null);
        var nodeB = new JudgeNodeRepository.Node("node-b", UUID.randomUUID().toString(), "http://node-b.test", null);
        when(nodes.online(eq("cpp"), any())).thenReturn(List.of(nodeA, nodeB));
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
                new JudgeNodeRouter(nodes, clock),
                judge,
                testData,
                properties(),
                clock,
                new LanguageCatalog(json));
        firstRunner.execute(store.claim(Duration.ofSeconds(30)));
        assertEquals(
                "node-a", jdbc.queryForObject("SELECT node_id FROM judge_attempt WHERE attempt_no=1", String.class));

        // 模拟跨实例重试：全新路由器内存不含冷却状态，仍能凭 judge_attempt.node_id 避开 node-a 切到 node-b。
        clock.advance(2);
        var secondRunner = new FormalAttemptRunner(
                store,
                judgeInputs,
                new JudgeNodeRouter(nodes, clock),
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
                store.pending().stream()
                        .filter(e -> e.payload().contains("JudgeCompleted"))
                        .count());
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
                Duration.ofMinutes(10),
                Duration.ofSeconds(30),
                10,
                Duration.ofSeconds(1));
    }

    private JudgeInput input(String id, String problem) {
        return new JudgeInput(
                id,
                "2",
                problem,
                "cpp",
                "source",
                JudgeInputValidator.sha256("source"),
                null,
                null,
                null,
                UUID.randomUUID().toString(),
                new JudgeGateway.JudgeLimits(1000, 2000, 3000L),
                "BASE",
                null,
                clock.instant());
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
