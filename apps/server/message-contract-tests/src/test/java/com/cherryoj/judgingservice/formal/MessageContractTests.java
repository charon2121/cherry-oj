package com.cherryoj.judgingservice.formal;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.judgingservice.application.JudgeNodeRouter;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.problem.ProblemTestData;
import com.cherryoj.judgingservice.problem.ProblemTestDataClient;
import com.cherryoj.messaging.OutboxStore;
import com.cherryoj.persistence.UuidV7;
import com.cherryoj.submissionservice.api.SubmissionDtos;
import com.cherryoj.submissionservice.application.SubmissionService;
import com.cherryoj.submissionservice.integration.SubmissionPrerequisites;
import com.cherryoj.submissionservice.judging.ExecutionProfile;
import com.cherryoj.submissionservice.judging.ProblemJudgeSnapshot;
import com.cherryoj.submissionservice.messaging.SubmissionLifecycle;
import com.cherryoj.submissionservice.messaging.SubmissionMessaging;
import com.cherryoj.submissionservice.messaging.SubmissionOutboxStore;
import com.cherryoj.submissionservice.persistence.SubmissionMapper;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.apache.ibatis.session.Configuration;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.kafka.core.KafkaTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** 同一个测试进程内串起两个服务独立的数据库与生产代码。只替换传输、题目依赖和执行节点。 */
@Testcontainers
class MessageContractTests {
    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("submissions");

    static final String DIGEST = "a".repeat(64);
    static final Duration LEASE = Duration.ofSeconds(30);
    static final Clock CLOCK = Clock.systemUTC();
    static final JsonMapper JSON = JsonMapper.shared();
    static final UuidV7 IDS = new UuidV7(CLOCK, new SecureRandom());

    static SubmissionMapper submissions;
    static DataSourceTransactionManager manager;
    static FormalTaskStore tasks;
    static DriverManagerDataSource dst;

    @BeforeAll
    static void databases() throws Exception {
        var src = new DriverManagerDataSource(MYSQL.getJdbcUrl(), MYSQL.getUsername(), MYSQL.getPassword());
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V1__create_formal_submissions.sql"))
                .execute(src);
        manager = new DataSourceTransactionManager(src);
        var config = new Configuration();
        config.setMapUnderscoreToCamelCase(true);
        config.setArgNameBasedConstructorAutoMapping(true);
        config.addMapper(SubmissionMapper.class);
        var factory = new SqlSessionFactoryBean();
        factory.setConfiguration(config);
        factory.setDataSource(src);
        submissions = new SqlSessionTemplate(factory.getObject()).getMapper(SubmissionMapper.class);

        var root = new DriverManagerDataSource(MYSQL.getJdbcUrl(), "root", MYSQL.getPassword());
        new JdbcTemplate(root).execute("CREATE DATABASE judging");
        dst = new DriverManagerDataSource(
                MYSQL.getJdbcUrl().replace("/submissions", "/judging"), "root", MYSQL.getPassword());
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V1__create_judging_tables.sql")).execute(dst);
        tasks = new FormalTaskStore(new JdbcTemplate(dst), new DataSourceTransactionManager(dst), IDS, CLOCK, JSON);
    }

    @SuppressWarnings("unchecked")
    @ParameterizedTest
    @CsvSource({
        "AC,AC,100,AC",
        "WA,WA,0,WA",
        "PE,PE,0,PE",
        "OLE,OLE,0,OLE",
        "UNKNOWN,UNKNOWN,0,SE",
        "CE,none,0,CE",
        "AC,WA,100,SE",
        "AC,AC,0,SE",
        "WA,WA,100,SE",
        "RAN,RAN,0,SE"
    })
    void requestInputAndLifecycleRoundTrip(String verdict, String point, int score, String expected) throws Exception {
        var user = UUID.randomUUID().toString();
        var problem = UUID.randomUUID();
        var prereq = mock(SubmissionPrerequisites.class);
        var snapshot = new ProblemJudgeSnapshot(
                problem.toString(), "A+B", "cpp", "CORE", "#include \"solution.cpp\"\n", "// preset\n");
        when(prereq.resolveProblemJudgeSnapshot(problem.toString(), "cpp")).thenReturn(snapshot);
        when(prereq.resolveExecutionProfile(snapshot))
                .thenReturn(new ExecutionProfile(
                        problem.toString(),
                        "cpp",
                        IDS.next().toString(),
                        new ExecutionProfile.JudgeLimits(1000000000L, 1048576L, null),
                        "BASE",
                        null,
                        41000000000L,
                        DIGEST));
        var service = new SubmissionService(IDS, submissions, prereq, JSON, manager, true, true);
        String source = "private implementation";
        String id = service.create(
                        user, UUID.randomUUID().toString(), new SubmissionDtos.Create(problem, "cpp", source))
                .view()
                .id();
        var requests = new SubmissionOutboxStore(submissions, manager, CLOCK);
        var request = requests.claimOutbox(1, LEASE).getFirst();
        assertEquals(id, request.key());
        assertFalse(request.payload().contains(source));
        KafkaTemplate<String, String> kafka = mock(KafkaTemplate.class);
        var props = new FormalProperties(
                true, "requests", "lifecycle", "url", 1, 1, LEASE, Duration.ofSeconds(30), 10, Duration.ofSeconds(1));
        var consumer = new FormalMessaging(tasks, kafka, props, JSON);
        when(kafka.send(eq("requests.dlt"), isNull(), anyString())).thenReturn(CompletableFuture.completedFuture(null));
        var invalidRequest = JSON.readTree(request.payload());
        ((ObjectNode) invalidRequest.get("payload")).put("judgeInputContractVersion", 2);
        consumer.receive(new ConsumerRecord<>("requests", 0, 0, id, invalidRequest.toString()));
        verify(kafka).send(eq("requests.dlt"), isNull(), anyString());
        assertNull(tasks.claim(LEASE));
        consumer.receive(record(request));
        consumer.receive(record(request));
        requests.markPublished(request.id(), request.leaseToken());
        var task = tasks.claim(LEASE);
        assertEquals(id, task.submissionId());
        assertNull(tasks.claim(LEASE));

        var frozen = JSON.readValue(JSON.writeValueAsString(service.getJudgeInput(id)), JudgeInput.class);
        assertEquals("// preset\n" + source, frozen.solutionSource());
        var inputs = mock(JudgeInputClient.class);
        when(inputs.get(eq(id), any())).thenReturn(frozen);
        var data = mock(ProblemTestDataClient.class);
        when(data.byDigest(eq(problem.toString()), eq(DIGEST), any()))
                .thenReturn(new ProblemTestData("path", DIGEST, 1, 0, 0L, null));
        var router = mock(JudgeNodeRouter.class);
        var lease = mock(JudgeNodeRouter.Lease.class);
        when(lease.node()).thenReturn(mock(JudgeNodeRepository.Node.class));
        when(router.acquire(eq("cpp"), eq(JudgeNodeRouter.Workload.FORMAL), anySet()))
                .thenReturn(lease);
        var judge = mock(JudgeGateway.class);
        var results = point.equals("none") ? null : List.of(new JudgeGateway.TestcaseResult(1, point, 0L, 0L));
        when(judge.judge(any(), any(), any(), any()))
                .thenReturn(new JudgeGateway.JudgeResult(
                        verdict,
                        0L,
                        0L,
                        score,
                        "CE".equals(verdict) ? "/w/solution.cpp:2: error a/b and 2/3" : source,
                        results,
                        DIGEST));
        new FormalAttemptRunner(tasks, inputs, router, judge, data, props, CLOCK, new LanguageCatalog(JSON))
                .execute(task);
        verify(judge).judge(any(), any(), any(), any());
        var events = tasks.claimOutbox(5, LEASE);
        assertEquals(2, events.size());
        var started = events.getFirst();
        var terminal = events.getLast();
        assertEquals(
                "JudgeStarted",
                JSON.readTree(started.payload()).get("eventType").asString());
        String type = expected.equals("SE") ? "JudgeFailed" : "JudgeCompleted";
        assertEquals(type, JSON.readTree(terminal.payload()).get("eventType").asString());
        assertFalse(terminal.payload().contains(source));
        var lifecycle = new SubmissionMessaging(
                requests, new SubmissionLifecycle(submissions, JSON, manager), kafka, JSON, "requests", "lifecycle");
        when(kafka.send(eq("lifecycle.dlt"), isNull(), anyString()))
                .thenReturn(CompletableFuture.completedFuture(null));
        var invalid = JSON.readTree(terminal.payload());
        ((ObjectNode) invalid.get("payload")).remove(expected.equals("SE") ? "errorCode" : "result");
        lifecycle.receive(new ConsumerRecord<>("lifecycle", 0, 0, id, invalid.toString()));
        verify(kafka).send(eq("lifecycle.dlt"), isNull(), anyString());
        assertEquals("PENDING", service.get(user, id).status());
        if ("AC".equals(expected) || "SE".equals(expected)) {
            // 模拟 Kafka 已确认终态但提交服务没收到。核对时只能补投原结果，不能再跑一遍。
            events.forEach(e -> tasks.markPublished(e.id(), e.leaseToken()));
            var replay = recover(request, props, kafka, expected.equals("AC"));
            assertEquals(terminal.id(), replay.id());
            assertEquals(terminal.payload(), replay.payload());
            lifecycle.receive(record(replay));
            tasks.markPublished(replay.id(), replay.leaseToken());
        } else {
            lifecycle.receive(record(terminal));
            events.forEach(e -> tasks.markPublished(e.id(), e.leaseToken()));
        }
        lifecycle.receive(record(terminal));
        lifecycle.receive(record(started));
        var view = service.get(user, id);
        assertEquals("DONE", view.status());
        assertEquals(expected, view.verdict());
        if (expected.equals("CE")) assertEquals("solution.cpp:1: error a/b and 2/3", view.message());
    }

    private static OutboxStore.ClaimedOutbox recover(
            OutboxStore.ClaimedOutbox request,
            FormalProperties props,
            KafkaTemplate<String, String> kafka,
            boolean brokerUnavailable) {
        var later = Clock.offset(CLOCK, Duration.ofMinutes(11));
        var retry = new SubmissionOutboxStore(submissions, manager, later);
        assertEquals(1, retry.requeueUnfinished().size());
        var original = retry.claimOutbox(1, LEASE).getFirst();
        if (brokerUnavailable) {
            assertEquals(
                    OutboxStore.Failure.DEAD_LETTERED,
                    retry.recordPublishFailure(
                            original.id(),
                            original.leaseToken(),
                            OutboxStore.MAX_OUTBOX_ATTEMPTS - 1,
                            "TimeoutException"));
            later = Clock.offset(later, OutboxStore.RECOVERY_DELAY);
            retry = new SubmissionOutboxStore(submissions, manager, later);
            original = retry.claimOutbox(1, LEASE).getFirst();
        }
        assertEquals(request.id(), original.id());
        assertEquals(request.payload(), original.payload());
        var recoveryTasks =
                new FormalTaskStore(new JdbcTemplate(dst), new DataSourceTransactionManager(dst), IDS, later, JSON);
        new FormalMessaging(recoveryTasks, kafka, props, JSON).receive(record(original));
        retry.markPublished(original.id(), original.leaseToken());
        assertNull(recoveryTasks.claim(LEASE));
        var replay = recoveryTasks.claimOutbox(10, LEASE);
        assertEquals(1, replay.size());
        return replay.getFirst();
    }

    private static ConsumerRecord<String, String> record(OutboxStore.ClaimedOutbox item) {
        return new ConsumerRecord<>("test", 0, 1, item.key(), item.payload());
    }
}
