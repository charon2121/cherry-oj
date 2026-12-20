package com.cherryoj.judgingservice.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.*;

import com.cherryoj.judgingservice.api.JudgingDtos.CalibrationRequest;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class CalibrationBenchmarkTests {
    @ParameterizedTest
    @CsvSource({"400,false", "413,false", "503,false", "500,true"})
    void calibrationOnlyCoolsNodesForServerFailures(int status, boolean cool) throws Exception {
        var judge = mock(JudgeGateway.class);
        var lease = mock(JudgeNodeRouter.Lease.class);
        var node = mock(JudgeNodeRepository.Node.class);
        when(lease.node()).thenReturn(node);
        when(judge.judge(any(), any(), any())).thenThrow(new JudgeGateway.JudgeCallException(status));
        var request = new CalibrationRequest(
                "problem", "cpp", "BASE", "path", "a".repeat(64), 1, 1L, 1L, null, "x", null, null);
        var result = CalibrationBenchmark.run(judge, lease, request, "id", "sha", null);
        assertEquals("SE", result.summary().verdict());
        assertEquals("JUDGE_HTTP_" + status, result.failureCode());
        verify(lease, times(cool ? 1 : 0)).markFailed();
        verify(lease, never()).markSucceeded();
    }
}
