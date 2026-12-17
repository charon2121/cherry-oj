package com.cherryoj.gatewayservice.submission;

import static com.cherryoj.identity.token.testing.TestCallTokens.USER;
import static org.mockito.Mockito.*;

import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.gatewayservice.auth.SubmissionGatewayAccess;
import com.cherryoj.gatewayservice.submission.SubmissionController.ProblemProgress;
import com.cherryoj.gatewayservice.submission.SubmissionController.Progress;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.reactive.server.WebTestClient;
import reactor.core.publisher.Mono;

@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SubmissionProgressControllerTests {
    private static final String PATH = "/api/submissions/progress";
    private static final String EXPECTED_USER = "X-Expected-User-Id";
    private static final String UNEVEN_UUID = "019c8e4-27f70-7000-8000-000000000001";
    private static final List<UUID> IDS =
            IntStream.range(0, 101).mapToObj(i -> new UUID(0, i)).toList();

    @MockitoBean
    SubmissionGatewayAccess access;

    @MockitoBean
    SubmissionServiceClient submissions;

    private WebTestClient browser;

    @BeforeEach
    void setUp(@LocalServerPort int port) {
        browser =
                WebTestClient.bindToServer().baseUrl("http://127.0.0.1:" + port).build();
    }

    @Test
    void historyUsesExpectedAccountAndOnlyExplicitScopeAcrossProblems() {
        var identity = new ActingUser(USER, "req_" + "a".repeat(32));
        when(access.identity(any(), anyString(), eq(UUID.fromString(USER.id()))))
                .thenReturn(Mono.just(identity));
        var query = new SubmissionController.HistoryQuery(
                null, "ALL", "A+B %_题", "cpp", "2026-10-01T00:00:00Z", "2026-10-05T00:00:00Z", "WA", 2, 20);
        when(submissions.history(identity, query))
                .thenReturn(Mono.just(new SubmissionController.HistoryPage(List.of(), 2, 20, 6, 1)));
        browser.get()
                .uri(uri -> uri.path("/api/submissions")
                        .queryParam("scope", "ALL")
                        .queryParam("q", "{q}")
                        .queryParam("languageId", query.languageId())
                        .queryParam("createdFrom", query.createdFrom())
                        .queryParam("createdBefore", query.createdBefore())
                        .queryParam("verdict", "WA")
                        .queryParam("page", 2)
                        .build(query.q()))
                .header(EXPECTED_USER, USER.id())
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectBody()
                .jsonPath("$.data.length()")
                .isEqualTo(0)
                .jsonPath("$.meta.pagination.totalElements")
                .isEqualTo(6)
                .jsonPath("$.meta.pagination.page")
                .isEqualTo(2);
    }

    @Test
    void historyRejectsAmbiguousScopesAndInvalidFiltersBeforeResolvingAccount() {
        String path = "/api/submissions?";
        browser.get().uri(path + "scope=ALL").exchange().expectStatus().isBadRequest();
        browser.get()
                .uri(path + "scope=ALL")
                .header(EXPECTED_USER, UNEVEN_UUID)
                .exchange()
                .expectStatus()
                .isBadRequest();
        for (String query : List.of(
                "",
                "problemId=" + UNEVEN_UUID,
                "scope=ALL&problemId=" + IDS.getFirst(),
                "scope=ALL&problemId=",
                "scope=ALL&scope=ALL",
                "scope=all",
                "scope=ALL&languageId=C++",
                "scope=ALL&q=",
                "scope=ALL&q=" + "x".repeat(101),
                "scope=ALL&createdFrom=2026-02-30T00:00:00Z",
                "scope=ALL&createdBefore=2026-01-01T12:12:12",
                "scope=ALL&createdFrom=2026-01-01T12:12Z",
                "scope=ALL&createdFrom=2026-01-01T00:00:00Z&createdBefore=2026-01-01T00:00:00Z")) {
            browser.get()
                    .uri(path + query)
                    .header(EXPECTED_USER, USER.id())
                    .exchange()
                    .expectStatus()
                    .isBadRequest()
                    .expectBody()
                    .jsonPath("$.code")
                    .isEqualTo("INVALID_HISTORY_QUERY");
        }
        verifyNoInteractions(access, submissions);
    }

    @Test
    void fullPageFitsTheNettyRequestLineAndReturnsOnlyAccountScopedProgress() {
        var ids = IDS.subList(0, 100);
        var identity = new ActingUser(USER, "req_" + "a".repeat(32));
        when(access.identity(any(), anyString(), eq(UUID.fromString(USER.id()))))
                .thenReturn(Mono.just(identity));
        var result = new Progress(
                ids.stream().map(id -> new ProblemProgress(id, "UNATTEMPTED")).toList());
        when(submissions.progress(identity, ids)).thenReturn(Mono.just(result));

        browser.get()
                .uri(uri -> uri.path(PATH).queryParam("problemId", ids).build())
                .header(EXPECTED_USER, USER.id())
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectBody()
                .jsonPath("$.data.items.length()")
                .isEqualTo(100)
                .jsonPath("$.data.items[99].problemId")
                .isEqualTo(ids.getLast().toString())
                .jsonPath("$.data.items[99].status")
                .isEqualTo("UNATTEMPTED")
                .jsonPath("$.meta.requestId")
                .isNotEmpty();
    }

    @Test
    void rejectsMissingAndNonCanonicalAccountBeforeCallingDownstream() {
        String path = PATH + "?problemId=" + IDS.getFirst();
        browser.get().uri(path).exchange().expectStatus().isBadRequest();
        browser.get()
                .uri(path)
                .header(EXPECTED_USER, UNEVEN_UUID)
                .exchange()
                .expectStatus()
                .isBadRequest();
        browser.get()
                .uri(path)
                .header(EXPECTED_USER, USER.id(), USER.id())
                .exchange()
                .expectStatus()
                .isBadRequest();
        verifyNoInteractions(access, submissions);
    }

    @Test
    void onlyDistinctRepeatedUuidParametersAreAccepted() {
        for (var ids : List.of(
                List.of(),
                List.of(""),
                List.of(UNEVEN_UUID),
                List.of(USER.id(), USER.id().toUpperCase(Locale.ROOT)),
                List.of(IDS.getFirst() + "," + IDS.getLast()),
                IDS)) {
            browser.get()
                    .uri(uri -> uri.path(PATH).queryParam("problemId", ids).build())
                    .header(EXPECTED_USER, USER.id())
                    .exchange()
                    .expectStatus()
                    .isBadRequest()
                    .expectBody()
                    .jsonPath("$.code")
                    .isEqualTo("INVALID_PROGRESS_QUERY");
        }
        verifyNoInteractions(access, submissions);
    }
}
