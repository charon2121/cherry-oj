package com.cherryoj.judging.trial;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.error.FailureKind;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.ExecutionProfileService;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.persistence.JudgeNodeRepository;
import java.net.http.*;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.json.JsonMapper;

class TrialFaultTests {
    @SuppressWarnings("unchecked")
    @ParameterizedTest
    @CsvSource({"400,false", "413,false", "503,false", "500,true", "200,true"})
    void unavailableTrialDoesNotReportAHealthyJudge(int status, boolean cool) {
        var profiles = mock(ExecutionProfileService.class);
        when(profiles.resolve(any(), any(), any(), any()))
                .thenReturn(new ExecutionProfile(
                        "019c8e42-7f70-7000-8000-000000000010",
                        "cpp",
                        "cal",
                        new JudgeLimits(1000000000, 1, 2000000000L),
                        "BASE",
                        null,
                        41_000_000_000L,
                        "a".repeat(64)));
        var router = mock(JudgeNodeRouter.class);
        var lease = mock(JudgeNodeRouter.Lease.class);
        var node = mock(JudgeNodeRepository.Node.class);
        when(lease.node()).thenReturn(node);
        when(node.endpoint()).thenReturn("http://judge");
        when(router.acquire("cpp", JudgeNodeRouter.Workload.TRIAL)).thenReturn(lease);
        var http = mock(HttpClient.class);
        var response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(status);
        when(response.body()).thenReturn("{\"verdict\":\"SE\"}".getBytes());
        doReturn(CompletableFuture.completedFuture(response))
                .when(http)
                .sendAsync(any(HttpRequest.class), any(HttpResponse.BodyHandler.class));
        var json = JsonMapper.shared();
        var service = new CustomRunService(
                profiles,
                router,
                mock(FormalProperties.class),
                new CustomRunProperties(Duration.ofSeconds(180)),
                json,
                http,
                new LanguageCatalog(json));
        try {
            var request = new CustomRunDtos.Request(
                    UUID.randomUUID(), "cpp", "x", null, null, "", System.currentTimeMillis() + 180_000);
            assertEquals(
                    FailureKind.UNAVAILABLE,
                    assertThrows(JudgingApiException.class, () -> service.run(request, null))
                            .kind());
            verify(lease, times(cool ? 1 : 0)).markFailed();
            verify(lease, never()).markSucceeded();
            verify(lease).close();
        } finally {
            service.close();
        }
    }
}
