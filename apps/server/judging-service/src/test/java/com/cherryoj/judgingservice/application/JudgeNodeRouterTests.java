package com.cherryoj.judgingservice.application;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.judgingservice.application.JudgeNodeRouter.Workload;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.Node;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class JudgeNodeRouterTests {

    @Test
    void distributesAcrossIdleNodesRoundRobinAndPrefersLeastLoaded() {
        var nodes = mock(JudgeNodeRepository.class);
        var clock = new MutableClock();
        Node a = node("node-a", "http://a");
        Node b = node("node-b", "http://b");
        when(nodes.online(eq("cpp"), any())).thenReturn(List.of(a, b));
        var router = new JudgeNodeRouter(nodes, clock, Duration.ofSeconds(15));

        String firstId;
        String secondId;
        try (var first = router.acquire("cpp", Workload.FORMAL)) {
            assertNotNull(first);
            firstId = first.node().nodeId();
        }
        try (var second = router.acquire("cpp", Workload.FORMAL)) {
            assertNotNull(second);
            secondId = second.node().nodeId();
        }
        assertNotEquals(firstId, secondId);

        // 当一个节点处于在途忙碌状态时，后续请求必须优先落到空闲节点。
        try (var busy = router.acquire("cpp", Workload.FORMAL)) {
            assertNotNull(busy);
            for (int i = 0; i < 4; i++) {
                try (var next = router.acquire("cpp", Workload.FORMAL)) {
                    assertNotNull(next);
                    assertNotEquals(busy.node().nodeId(), next.node().nodeId());
                }
            }
        }
    }

    @Test
    void trialPrefersNodeWithoutInFlightFormalJudging() {
        var nodes = mock(JudgeNodeRepository.class);
        var clock = new MutableClock();
        Node a = node("node-a", "http://a");
        Node b = node("node-b", "http://b");
        when(nodes.online(eq("cpp"), any())).thenReturn(List.of(a, b));
        var router = new JudgeNodeRouter(nodes, clock, Duration.ofSeconds(15));

        try (var formal = router.acquire("cpp", Workload.FORMAL)) {
            assertNotNull(formal);
            String formalNode = formal.node().nodeId();
            String otherNode = formalNode.equals("node-a") ? "node-b" : "node-a";
            // 即使其他节点已有 1 个自测任务，新自测仍优先避开正在运行正式判题的节点。
            try (var trial1 = router.acquire("cpp", Workload.TRIAL)) {
                assertNotNull(trial1);
                assertEquals(otherNode, trial1.node().nodeId());
                try (var trial2 = router.acquire("cpp", Workload.TRIAL)) {
                    assertNotNull(trial2);
                    assertEquals(otherNode, trial2.node().nodeId());
                }
            }
        }
    }

    @Test
    void cooldownAvoidsFailedNodeUntilExpiryOrSuccessAndFallsBackWhenAllUnhealthy() {
        var nodes = mock(JudgeNodeRepository.class);
        var clock = new MutableClock();
        Node a = node("node-a", "http://a");
        Node b = node("node-b", "http://b");
        when(nodes.online(eq("cpp"), any())).thenReturn(List.of(a, b));
        var router = new JudgeNodeRouter(nodes, clock, Duration.ofSeconds(15));

        String failedNode;
        try (var first = router.acquire("cpp", Workload.FORMAL)) {
            assertNotNull(first);
            failedNode = first.node().nodeId();
            first.markFailed();
        }
        String healthyNode = failedNode.equals("node-a") ? "node-b" : "node-a";

        // 冷却期内所有请求都应避开失败节点。
        for (int i = 0; i < 4; i++) {
            try (var next = router.acquire("cpp", Workload.FORMAL)) {
                assertNotNull(next);
                assertEquals(healthyNode, next.node().nodeId());
            }
        }

        // 显式排除健康节点时，退回唯一未被排除的冷却节点，保证可用性。
        try (var fallback = router.acquire("cpp", Workload.FORMAL, Set.of(healthyNode))) {
            assertNotNull(fallback);
            assertEquals(failedNode, fallback.node().nodeId());
            fallback.markSucceeded();
        }

        // 成功调用清除冷却后，节点重新参与轮询均衡。
        Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; i < 4; i++) {
            try (var next = router.acquire("cpp", Workload.FORMAL)) {
                assertNotNull(next);
                seen.add(next.node().nodeId());
            }
        }
        assertEquals(Set.of("node-a", "node-b"), seen);

        // 再次标记失败并推进时钟超过冷却期后也应自动恢复。
        try (var failAgain = router.acquire("cpp", Workload.FORMAL, Set.of(healthyNode))) {
            assertNotNull(failAgain);
            assertEquals(failedNode, failAgain.node().nodeId());
            failAgain.markFailed();
        }
        clock.advance(16);
        Set<String> recovered = new java.util.HashSet<>();
        for (int i = 0; i < 4; i++) {
            try (var next = router.acquire("cpp", Workload.FORMAL)) {
                assertNotNull(next);
                recovered.add(next.node().nodeId());
            }
        }
        assertEquals(Set.of("node-a", "node-b"), recovered);
    }

    @Test
    void returnsNullWhenNoOnlineNodeMatchesLanguage() {
        var nodes = mock(JudgeNodeRepository.class);
        when(nodes.online(eq("rust"), any())).thenReturn(List.of());
        var router = new JudgeNodeRouter(nodes, new MutableClock());
        assertNull(router.acquire("rust", Workload.FORMAL));
        assertFalse(router.hasOnline("rust"));
    }

    private static Node node(String id, String endpoint) {
        return new Node(id, "00000000-0000-0000-0000-000000000001", endpoint, null);
    }

    private static final class MutableClock extends Clock {
        private Instant now = Instant.parse("2026-12-09T00:00:00Z");

        void advance(long seconds) {
            now = now.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
