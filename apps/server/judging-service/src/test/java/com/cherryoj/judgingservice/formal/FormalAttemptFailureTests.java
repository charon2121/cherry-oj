package com.cherryoj.judgingservice.formal;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.*;

import com.cherryoj.http.Utf8;
import com.cherryoj.judgingservice.application.JudgeNodeRouter;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.problem.ProblemTestData;
import com.cherryoj.judgingservice.problem.ProblemTestDataClient;
import java.time.*;
import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.json.JsonMapper;

class FormalAttemptFailureTests {
    @ParameterizedTest
    @CsvSource({
        "400,1,false,false,JUDGE_HTTP_400",
        "413,1,false,false,JUDGE_HTTP_413",
        "503,1,true,false,JUDGE_HTTP_503",
        "503,3,false,false,JUDGE_HTTP_503",
        "transport,1,true,true,JUDGE_EXECUTION_FAILED",
        "SE,1,true,true,JUDGE_SYSTEM_ERROR",
        "invalid,1,true,true,INVALID_JUDGE_RESULT",
        "mismatch,1,true,true,TEST_DATA_INVALID",
        "cancel,1,false,false,UNUSED"
    })
    void retryAndHealthFollowTheFailure(String kind, int attempt, boolean retry, boolean cool, String code)
            throws Exception {
        var store = mock(FormalTaskStore.class);
        when(store.recordNode(any(), any())).thenReturn(true);
        var inputs = mock(JudgeInputClient.class);
        var data = mock(ProblemTestDataClient.class);
        var router = mock(JudgeNodeRouter.class);
        var lease = mock(JudgeNodeRouter.Lease.class);
        var node = mock(JudgeNodeRepository.Node.class);
        when(lease.node()).thenReturn(node);
        when(node.endpoint()).thenReturn("http://judge");
        when(router.acquire(eq("cpp"), eq(JudgeNodeRouter.Workload.FORMAL), anySet()))
                .thenReturn(lease);
        var judge = mock(JudgeGateway.class);
        String digest = "a".repeat(64);
        String problem = UUID.randomUUID().toString();
        var task = new FormalTaskStore.Task(
                "task",
                "submission",
                attempt,
                "lease",
                LocalDateTime.now(ZoneOffset.UTC),
                "trace",
                null,
                Duration.ofSeconds(41).toNanos());
        when(inputs.get("submission", null))
                .thenReturn(new JudgeInput(
                        "submission",
                        "2",
                        problem,
                        "cpp",
                        "x",
                        Utf8.sha256("x"),
                        null,
                        null,
                        null,
                        UUID.randomUUID().toString(),
                        new JudgeGateway.JudgeLimits(1000000000L, 1024L, null),
                        "BASE",
                        null,
                        Instant.now(),
                        digest));
        when(data.byDigest(problem, digest, null)).thenReturn(new ProblemTestData("path", digest, 1, 1L, 1L, null));
        var properties = new FormalProperties(
                true,
                "requests",
                "lifecycle",
                "url",
                1,
                3,
                Duration.ofSeconds(10),
                Duration.ofSeconds(30),
                10,
                Duration.ofSeconds(1));
        var runner = new FormalAttemptRunner(
                store,
                inputs,
                router,
                judge,
                data,
                properties,
                Clock.systemUTC(),
                new LanguageCatalog(JsonMapper.shared()));
        when(judge.judge(anyString(), any(), isNull(), any())).thenAnswer(invocation -> switch (kind) {
            case "transport" -> throw new JudgeGateway.JudgeCallException("JUDGE_CALL_FAILED");
            case "cancel" -> {
                Thread.currentThread().interrupt();
                throw new JudgeGateway.JudgeCallException("JUDGE_CALL_INTERRUPTED", new InterruptedException());
            }
            case "SE" -> new JudgeGateway.JudgeResult("SE", null, null, 0);
            case "invalid" -> new JudgeGateway.JudgeResult("AC", 0L, 0L, 0, null, null, digest);
            case "mismatch" -> new JudgeGateway.JudgeResult("AC", 0L, 0L, 100, null, null, "b".repeat(64));
            default -> throw new JudgeGateway.JudgeCallException(Integer.parseInt(kind));
        });
        runner.execute(task);
        if ("cancel".equals(kind)) {
            assertTrue(Thread.interrupted());
            verify(store, never()).finish(any(), any(), any(), any(), any(), any());
        } else {
            verify(store).finish(task, task.deadline(), null, null, code, retry ? Duration.ofSeconds(1) : null);
        }
        verify(lease, times(cool ? 1 : 0)).markFailed();
        verify(lease, never()).markSucceeded();
        verify(lease).close();
    }
}
