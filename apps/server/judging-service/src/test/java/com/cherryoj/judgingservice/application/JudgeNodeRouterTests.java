package com.cherryoj.judgingservice.application;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.cherryoj.judgingservice.application.JudgeNodeRouter.Workload;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.Candidate;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository.Node;
import com.cherryoj.judgingservice.persistence.StubJudgeNodes;
import java.time.Clock;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class JudgeNodeRouterTests {
    private final JudgeNodeRepository nodes = mock(JudgeNodeRepository.class);
    private final JudgeNodeRouter router = StubJudgeNodes.router(nodes, Clock.systemUTC());

    @Test
    void rotatesTiesAndPrefersAvailableExecutionCapacity() {
        var a = candidate("a", 1, 0, 0);
        var b = candidate("b", 1, 0, 0);
        when(nodes.candidates(eq("cpp"), any())).thenReturn(List.of(a, b));
        when(nodes.reserve(any())).thenReturn(true);
        assertEquals("a", pick(Workload.FORMAL));
        assertEquals("b", pick(Workload.FORMAL));
        when(nodes.candidates(eq("cpp"), any()))
                .thenReturn(List.of(candidate("busy", 1, 1, 0), candidate("free", 4, 2, 0)));
        assertEquals("free", pick(Workload.FORMAL));
    }

    @Test
    void trialAvoidsInFlightFormalJudgingAndRespectsItsOwnQuota() {
        var a = candidate("a", 1, 1, 0);
        when(nodes.reserve(any())).thenReturn(true);
        when(nodes.candidates(eq("cpp"), any())).thenReturn(List.of(a, candidate("b", 1, 0, 2)));
        assertEquals("b", pick(Workload.TRIAL));
        when(nodes.candidates(eq("cpp"), any())).thenReturn(List.of(a, candidate("b", 1, 0, 4)));
        assertEquals("a", pick(Workload.TRIAL));
    }

    @Test
    void retriesAnotherNodeWhenTheFirstReservationLosesARace() {
        var a = candidate("a", 1, 0, 0);
        var b = candidate("b", 1, 0, 0);
        when(nodes.candidates(eq("cpp"), any())).thenReturn(List.of(a, b));
        when(nodes.reserve(any())).thenReturn(false, true);
        try (var lease = router.acquire("cpp", Workload.FORMAL, Set.of("a"))) {
            assertEquals("a", lease.node().nodeId());
        }
        verify(nodes, times(2)).reserve(any());
    }

    @Test
    void noMatchingNodeNeverCreatesAReservation() {
        assertNull(router.acquire("rust", Workload.FORMAL));
        assertFalse(router.hasOnline("rust"));
        verify(nodes, never()).reserve(any());
    }

    private String pick(Workload workload) {
        try (var lease = router.acquire("cpp", workload)) {
            assertNotNull(lease);
            return lease.node().nodeId();
        }
    }

    private static Candidate candidate(String id, int parallelism, int formal, int trial) {
        var node = new Node(id, "00000000-0000-0000-0000-000000000001", "http://" + id, null);
        return new Candidate(node, parallelism, 8, formal + trial, formal, trial);
    }
}
