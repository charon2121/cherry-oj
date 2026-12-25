package com.cherryoj.judging.persistence;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;

import com.cherryoj.judging.api.JudgeNodeDtos.*;
import com.cherryoj.judging.application.JudgeNodeRegistry;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.application.JudgeNodeRouter.Workload;
import com.cherryoj.judging.config.JudgingProperties;
import com.cherryoj.server.CherryServer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.*;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.ObjectMapper;

@org.springframework.test.context.ActiveProfiles("test")
@DirtiesContext
@SpringBootTest(
        classes = CherryServer.class,
        properties = {
            "cherry.judging.node.enabled=true",
            "cherry.judging.node.control-token=test-only-node-control-token",
            "cherry.problem.test-data.root=${java.io.tmpdir}/cherry-nodes-${random.uuid}"
        })
@Testcontainers(disabledWithoutDocker = true)
class JudgeNodeRegistryIntegrationTests {
    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", MYSQL::getJdbcUrl);
        r.add("spring.datasource.username", MYSQL::getUsername);
        r.add("spring.datasource.password", MYSQL::getPassword);
    }

    @Autowired
    JudgeNodeRegistry registry;

    @Autowired
    JudgeNodeRepository nodes;

    @Autowired
    JudgingProperties settings;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ObjectMapper json;

    @Autowired
    org.springframework.web.context.WebApplicationContext context;

    @MockitoSpyBean
    Clock clock;

    @BeforeEach
    void resetNodes() {
        jdbc.update("DELETE FROM judge_node_dispatch");
        jdbc.update("DELETE FROM judge_node_session");
        jdbc.update("DELETE FROM judge_node");
        when(clock.instant()).thenReturn(Instant.parse("2026-09-06T00:00:00Z"));
        when(clock.millis()).thenReturn(Instant.parse("2026-09-06T00:00:00Z").toEpochMilli());
        when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    }

    @Test
    void registrationLeaseRestartAndSessionReplayPreserveFacts() throws Exception {
        Registration fixture = json.readValue(
                json.readTree(Files.readString(Path.of("../../../contracts/judge-node.schema.json")))
                        .path("$defs")
                        .path("Registration")
                        .path("examples")
                        .get(0)
                        .toString(),
                Registration.class);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var a = executor.submit(() -> registry.register(fixture));
            var b = executor.submit(() -> registry.register(copy(fixture, "second", fixture.sessionId())));
            assertThat(a.get().nodeId()).isEqualTo(fixture.nodeId());
            assertThat(b.get().nodeId()).isEqualTo("second");
        }
        var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup(context)
                .apply(org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity())
                .build();
        String body = json.writeValueAsString(fixture);
        var denied = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                                "/internal/judge-nodes/v1/register")
                        .contentType("application/json")
                        .content(body))
                .andReturn()
                .getResponse();
        assertThat(denied.getStatus()).isEqualTo(401);
        assertThat(json.readTree(denied.getContentAsString()).size()).isEqualTo(2);
        var valid = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                                "/internal/judge-nodes/v1/register")
                        .header("Authorization", "Bearer test-only-node-control-token")
                        .contentType("application/json")
                        .content(body))
                .andReturn()
                .getResponse();
        assertThat(valid.getStatus()).isEqualTo(200);
        assertThat(json.readTree(valid.getContentAsString()).size()).isEqualTo(2);
        var invalid = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                                "/internal/judge-nodes/v1/register")
                        .header("Authorization", "Bearer test-only-node-control-token")
                        .contentType("application/json")
                        .content("{}"))
                .andReturn()
                .getResponse();
        assertThat(invalid.getStatus()).isEqualTo(400);
        assertThat(json.readTree(invalid.getContentAsString()).size()).isEqualTo(2);
        for (String malformed : List.of(
                body.replace("\"parallelism\":1,", ""),
                body.replace("\"queueSize\":8,", ""),
                body.replace(",\"clockRatio\":10", ""),
                body.replace("\"parallelism\":1", "\"parallelism\":0"),
                body.replace("\"parallelism\":1", "\"parallelism\":257"),
                body.replace("\"parallelism\":1", "\"parallelism\":1.5"),
                body.replace("\"queueSize\":8", "\"queueSize\":1025"),
                body.replace("\"queueSize\":8", "\"queueSize\":\"8\""),
                body.replace("\"clockRatio\":10", "\"clockRatio\":9"),
                body.replace("\"clockRatio\":10", "\"clockRatio\":10.0"))) {
            var response = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                                    "/internal/judge-nodes/v1/register")
                            .header("Authorization", "Bearer test-only-node-control-token")
                            .contentType("application/json")
                            .content(malformed))
                    .andReturn()
                    .getResponse();
            assertThat(response.getStatus()).as(malformed).isEqualTo(400);
            assertThat(json.readTree(response.getContentAsString()).size()).isEqualTo(2);
        }
        var lease = registry.register(fixture);
        assertThat(lease.leaseDurationNs()).isEqualTo(35_000_000_000L);
        var beforeExpiry = LocalDateTime.of(2026, 9, 6, 0, 0, 34);
        assertThat(nodes.onlineLanguages(beforeExpiry)).containsExactlyInAnyOrderElementsOf(fixture.languages());
        assertThat(nodes.online("cpp", beforeExpiry)).hasSize(2);
        assertThat(nodes.online("python", beforeExpiry)).isEmpty();
        var atExpiry = beforeExpiry.plusSeconds(1);
        assertThat(nodes.onlineLanguages(atExpiry)).isEmpty();
        when(clock.instant()).thenReturn(atExpiry.toInstant(ZoneOffset.UTC));
        registry.heartbeat(new Heartbeat(fixture.nodeId(), fixture.sessionId()));
        assertThat(nodes.online("cpp", atExpiry)).hasSize(1);
        // 管理端总览：两个节点都列出，只有续约过的在线；不暴露访问地址。
        var status = registry.status().items();
        assertThat(status).extracting(s -> s.nodeId()).containsExactlyInAnyOrder(fixture.nodeId(), "second");
        var renewed = status.stream()
                .filter(s -> s.nodeId().equals(fixture.nodeId()))
                .findFirst()
                .orElseThrow();
        assertThat(renewed.online()).isTrue();
        assertThat(renewed.languages()).isEqualTo(fixture.languages());
        assertThat(renewed.lastSeenAt()).isEqualTo(atExpiry.toInstant(ZoneOffset.UTC));
        assertThat(status.stream()
                        .filter(s -> s.nodeId().equals("second"))
                        .findFirst()
                        .orElseThrow()
                        .online())
                .isFalse();
        // 同一 nodeId 的新进程接替旧进程，旧会话不能夺回 nodeId。
        registry.register(copy(fixture, fixture.nodeId(), UUID.randomUUID().toString()));
        assertThatThrownBy(() -> registry.register(fixture)).hasMessageContaining("conflicts");
        assertThatThrownBy(() -> registry.heartbeat(new Heartbeat(fixture.nodeId(), fixture.sessionId())))
                .hasMessageContaining("conflicts");
        // 不同节点的心跳仅锁各自 node_id 行，可并发续租而不互相阻塞。
        String newSession = nodes.find(fixture.nodeId()).sessionId();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var h1 = executor.submit(() -> registry.heartbeat(new Heartbeat(fixture.nodeId(), newSession)));
            var h2 = executor.submit(() -> registry.heartbeat(new Heartbeat("second", fixture.sessionId())));
            assertThat(h1.get().nodeId()).isEqualTo(fixture.nodeId());
            assertThat(h2.get().nodeId()).isEqualTo("second");
        }
        assertThat(nodes.online("cpp", atExpiry)).hasSize(2);
    }

    @Test
    void dispatchersShareExecutionQueueAndTrialQuotasUnderContention() throws Exception {
        var node = registration();
        registry.register(node);
        var first = new JudgeNodeRouter(nodes, clock, settings);
        var second = new JudgeNodeRouter(nodes, clock, settings);
        var barrier = new CyclicBarrier(8);
        try (var pool = Executors.newFixedThreadPool(8)) {
            var futures = IntStream.range(0, 8)
                    .mapToObj(i -> pool.submit(() -> {
                        barrier.await(10, TimeUnit.SECONDS);
                        return (i % 2 == 0 ? first : second).acquire("cpp", Workload.TRIAL);
                    }))
                    .toList();
            var held = new java.util.ArrayList<JudgeNodeRouter.Lease>();
            for (var future : futures) {
                var slot = future.get(20, TimeUnit.SECONDS);
                if (slot != null) held.add(slot);
            }
            assertThat(held).hasSize(1);
            try (var trial = held.getFirst();
                    var formal = first.acquire("cpp", Workload.FORMAL);
                    var calibration = second.acquire("cpp", Workload.CALIBRATION)) {
                assertThat(formal).isNotNull();
                assertThat(calibration).isNotNull();
                assertThat(second.acquire("cpp", Workload.FORMAL)).isNull();
                assertThat(first.acquire("cpp", Workload.TRIAL)).isNull();
                trial.close();
                trial.close();
                try (var replacement = second.acquire("cpp", Workload.TRIAL)) {
                    assertThat(replacement).isNotNull();
                    assertThat(first.acquire("cpp", Workload.FORMAL)).isNull();
                }
            }
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM judge_node_dispatch", Integer.class))
                .isZero();
    }

    @Test
    void cooldownIsSharedAndOnlyExpiresOrResetsWithANewSession() {
        var node = registration();
        registry.register(node);
        var first = new JudgeNodeRouter(nodes, clock, settings);
        var second = new JudgeNodeRouter(nodes, clock, settings);
        try (var slow = first.acquire("cpp", Workload.FORMAL)) {
            try (var failed = second.acquire("cpp", Workload.CALIBRATION)) {
                failed.markFailed();
            }
            slow.markSucceeded();
        }
        registry.register(node);
        assertThat(first.acquire("cpp", Workload.FORMAL)).isNull();
        assertThat(second.acquire("cpp", Workload.TRIAL)).isNull();
        assertThat(first.hasOnline("cpp")).isTrue();
        when(clock.instant()).thenReturn(Instant.parse("2026-09-06T00:00:15Z"));
        try (var old = second.acquire("cpp", Workload.TRIAL)) {
            assertThat(old).isNotNull();
            registry.register(registration());
            old.markFailed();
        }
        try (var next = first.acquire("cpp", Workload.TRIAL)) {
            assertThat(next).isNotNull();
        }
    }

    @Test
    void abandonedSlotExpiresWithoutAllowingLateReleaseToTouchItsReplacement() {
        var node = registration();
        registry.register(node);
        var router = new JudgeNodeRouter(nodes, clock, settings);
        var old = router.acquire("cpp", Workload.TRIAL);
        assertThat(old).isNotNull();
        assertThat(router.acquire("cpp", Workload.TRIAL)).isNull();
        when(clock.instant()).thenReturn(Instant.parse("2026-09-06T00:04:00Z"));
        registry.heartbeat(new Heartbeat(node.nodeId(), node.sessionId()));
        try (var replacement = router.acquire("cpp", Workload.TRIAL)) {
            assertThat(replacement).isNotNull();
            old.markFailed();
            old.close();
            assertThat(router.acquire("cpp", Workload.TRIAL)).isNull();
            try (var formal = router.acquire("cpp", Workload.FORMAL)) {
                assertThat(formal).isNotNull();
            }
        }
    }

    private static Registration registration() {
        return new Registration(
                "shared", UUID.randomUUID().toString(), "http://127.0.0.1:5051", List.of("cpp"), 1, 2, 10);
    }

    private Registration copy(Registration r, String id, String session) {
        return new Registration(
                id, session, r.endpoint(), r.languages(), r.parallelism(), r.queueSize(), r.clockRatio());
    }
}
