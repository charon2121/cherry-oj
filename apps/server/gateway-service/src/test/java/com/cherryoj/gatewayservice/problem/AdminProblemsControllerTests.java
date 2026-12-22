package com.cherryoj.gatewayservice.problem;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.gatewayservice.auth.AdminGatewayAccess;
import com.cherryoj.identity.token.testing.TestCallTokens;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DefaultDataBufferFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import tools.jackson.databind.json.JsonMapper;

class AdminProblemsControllerTests {
    private static final String PROBLEM_ID = "019c8e42-7f70-7000-8000-000000000101";
    private static final String TEST_DATA_PATH = "/api/admin/problems/" + PROBLEM_ID + "/test-data";
    private static final String DIGEST = "a".repeat(64);

    @Test
    void answerGenerationForwardsExactInputsAndReturnsTheJobLocation() {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        String path = "/api/admin/problems/" + PROBLEM_ID + "/authoring/jobs";
        String payload = """
                {"kind":"BUILD","rowVersion":0,"input":{"mode":"ANSWERS_ONLY","languageId":"cpp",
                "referenceSource":"ref","cases":[{"name":"01","input":" \\n"}],
                "limits":{"cpuNs":1000,"clockNs":1000,"memoryBytes":1000}}}
                """;
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.post(path)
                .contentType(MediaType.APPLICATION_JSON)
                .body(payload));
        var actor = identity(requestId(exchange));
        when(access.actingUser(exchange, requestId(exchange))).thenReturn(Mono.just(actor));
        var result = JsonMapper.builder().build().createObjectNode();
        String jobId = "019c8e42-7f70-7000-8000-000000000102";
        result.putObject("job").put("id", jobId).put("mode", "ANSWERS_ONLY");
        when(service.authoring(
                        actor, HttpMethod.POST, PROBLEM_ID, null, null, payload.getBytes(StandardCharsets.UTF_8)))
                .thenReturn(Mono.just(result));
        var response = new AdminAuthoringController(access, service)
                .create(PROBLEM_ID, exchange)
                .block();
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
        assertThat(response.getHeaders().getLocation().getPath()).isEqualTo(path + "/" + jobId);
        assertThat(response.getBody().data()).isEqualTo(result);
    }

    @ParameterizedTest
    @ValueSource(strings = {"APPEND", "UPDATE_OUTPUTS"})
    void applyingAMergeForwardsTheCandidateFingerprintAndReturnsTheMergedData(String mode) {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        String jobId = "019c8e42-7f70-7000-8000-000000000102";
        String path = "/api/admin/problems/" + PROBLEM_ID + "/authoring/jobs/" + jobId + "/apply";
        String payload = """
                {"rowVersion":3,"testDataDigest":"%s","mode":"%s"}
                """.formatted(DIGEST, mode);
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.post(path)
                .contentType(MediaType.APPLICATION_JSON)
                .body(payload));
        var actor = identity(requestId(exchange));
        when(access.actingUser(exchange, requestId(exchange))).thenReturn(Mono.just(actor));
        var result = JsonMapper.builder()
                .build()
                .createObjectNode()
                .put("digest", "b".repeat(64))
                .put("testcaseCount", 3);
        when(service.authoring(
                        actor, HttpMethod.POST, PROBLEM_ID, jobId, "apply", payload.getBytes(StandardCharsets.UTF_8)))
                .thenReturn(Mono.just(result));
        var response = new AdminAuthoringController(access, service)
                .apply(PROBLEM_ID, jobId, exchange)
                .block();
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().data()).isEqualTo(result);
    }

    @Test
    void jobQueriesPreserveCapabilitiesAndTheAppliedDigestWithoutCaching() {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        var identity = identity("req_0123456789abcdef0123456789abcdef");
        when(access.actingUser(any(ServerWebExchange.class), anyString())).thenReturn(Mono.just(identity));
        var mapper = JsonMapper.builder().build();
        var list = mapper.readTree("""
                {"items":[],"capabilities":{"build":true,"ai":false}}
                """);
        var detail = mapper.createObjectNode().put("appliedTestDataDigest", DIGEST);
        String jobId = "019c8e42-7f70-7000-8000-000000000102";
        when(service.authoring(identity, HttpMethod.GET, PROBLEM_ID, null, null, new byte[0]))
                .thenReturn(Mono.just(list));
        when(service.authoring(identity, HttpMethod.GET, PROBLEM_ID, jobId, null, new byte[0]))
                .thenReturn(Mono.just(detail));
        String path = "/api/admin/problems/" + PROBLEM_ID + "/authoring/jobs";
        var browser = WebTestClient.bindToController(new AdminAuthoringController(access, service))
                .build();
        browser.get()
                .uri(path)
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectBody()
                .jsonPath("$.data.capabilities.build")
                .isEqualTo(true)
                .jsonPath("$.data.capabilities.ai")
                .isEqualTo(false);
        browser.get()
                .uri(path + "/" + jobId)
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectBody()
                .jsonPath("$.data.appliedTestDataDigest")
                .isEqualTo(DIGEST);
    }

    @Test
    void candidatePreviewUsesAdminIdentityAndReturnsOnlyTheRequestedPairWithoutCaching() {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        var identity = identity("req_0123456789abcdef0123456789abcdef");
        when(access.actingUser(any(ServerWebExchange.class), anyString())).thenReturn(Mono.just(identity));
        String jobId = "019c8e42-7f70-7000-8000-000000000102";
        var mapper = JsonMapper.builder().build();
        for (int ordinal : List.of(1, 2)) {
            var pair = mapper.createObjectNode()
                    .put("testDataDigest", DIGEST)
                    .put("ordinal", ordinal)
                    .put("input", " 1 2\r\n")
                    .put("output", "");
            pair.putArray("names").add("b").add("a");
            when(service.authoringCandidate(identity, PROBLEM_ID, jobId, DIGEST, ordinal))
                    .thenReturn(Mono.just(pair));
        }
        var browser = WebTestClient.bindToController(new AdminAuthoringController(access, service))
                .build();
        String path = "/api/admin/problems/" + PROBLEM_ID + "/authoring/jobs/" + jobId + "/candidate?testDataDigest="
                + DIGEST;
        browser.get()
                .uri(path)
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectBody()
                .jsonPath("$.data.ordinal")
                .isEqualTo(1);
        browser.get()
                .uri(path + "&ordinal=2")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.data.ordinal")
                .isEqualTo(2)
                .jsonPath("$.data.names[1]")
                .isEqualTo("a")
                .jsonPath("$.data.input")
                .isEqualTo(" 1 2\r\n")
                .jsonPath("$.data.output")
                .isEqualTo("");
    }

    @Test
    void readUsesExactlyOneActingUserAndNeverOwnsRecovery() {
        AdminGatewayAccess adminAccess = mock(AdminGatewayAccess.class);
        ProblemServiceClient problemService = mock(ProblemServiceClient.class);
        MockServerWebExchange exchange = exchange();
        String requestId = requestId(exchange);
        ActingUser identity = identity(requestId);
        when(adminAccess.actingUser(exchange, requestId)).thenReturn(Mono.just(identity));
        when(problemService.listAdmin(identity, "sum", "ACTIVE", "PRIVATE", 1, 20))
                .thenReturn(Mono.just(page()));

        var response = new AdminProblemsController(adminAccess, problemService)
                .list("sum", "ACTIVE", "PRIVATE", 1, 20, exchange)
                .block();

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        verify(adminAccess, times(1)).actingUser(exchange, requestId);
        verify(problemService, times(1)).listAdmin(identity, "sum", "ACTIVE", "PRIVATE", 1, 20);
    }

    @Test
    void resource401Becomes503AndActionIsNotReplayed() {
        AdminGatewayAccess adminAccess = mock(AdminGatewayAccess.class);
        ProblemServiceClient problemService = mock(ProblemServiceClient.class);
        MockServerWebExchange exchange = exchange();
        String requestId = requestId(exchange);
        ActingUser identity = identity(requestId);
        var request = new AdminProblemsController.CreateProblemRequest("a-plus-b", "A+B", "EASY", "ACM", "cpp");
        when(adminAccess.actingUser(exchange, requestId)).thenReturn(Mono.just(identity));
        when(problemService.createProblem(identity, request))
                .thenReturn(Mono.error(problemError(HttpStatus.UNAUTHORIZED)));

        assertThatThrownBy(() -> new AdminProblemsController(adminAccess, problemService)
                        .create(request, exchange)
                        .block())
                .isInstanceOfSatisfying(ApiProblemException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(error.code()).isEqualTo("SERVICE_UNAVAILABLE");
                });
        verify(problemService, times(1)).createProblem(identity, request);
    }

    @Test
    void fileResponsePreservesOriginalBytesAndIsAnUncachedAttachment() {
        var adminAccess = mock(AdminGatewayAccess.class);
        var problemService = mock(ProblemServiceClient.class);
        var identity = identity("req_0123456789abcdef0123456789abcdef");
        byte[] bytes = {(byte) 0xef, (byte) 0xbb, (byte) 0xbf, 'a', '\r', '\n', ' '};
        when(adminAccess.actingUser(any(ServerWebExchange.class), anyString())).thenReturn(Mono.just(identity));
        when(problemService.getTestDataFile(identity, PROBLEM_ID, "01.in", DIGEST))
                .thenReturn(Mono.just(new ProblemServiceClient.DownloadedTestDataFile(
                        bytes.length, Flux.just(DefaultDataBufferFactory.sharedInstance.wrap(bytes)))));
        var browser = WebTestClient.bindToController(new AdminProblemsController(adminAccess, problemService))
                .build();

        browser.get()
                .uri(TEST_DATA_PATH + "/files/01.in?digest=" + DIGEST)
                .accept(MediaType.APPLICATION_OCTET_STREAM)
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .expectHeader()
                .contentLength(bytes.length)
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectHeader()
                .valueEquals(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"01.in\"")
                .expectBody(byte[].class)
                .isEqualTo(bytes);
    }

    @Test
    void fileReadAndSaveRequireAdminBeforeContactingProblemService() {
        var adminAccess = mock(AdminGatewayAccess.class);
        var problemService = mock(ProblemServiceClient.class);
        var controller = new AdminProblemsController(adminAccess, problemService);
        var exchange = exchange();
        when(adminAccess.actingUser(exchange, requestId(exchange)))
                .thenReturn(Mono.error(new ApiProblemException(HttpStatus.FORBIDDEN, "FORBIDDEN", "无权访问", "需要管理员权限。")));

        for (var action : List.of(
                controller.getTestDataFile(PROBLEM_ID, "01.in", DIGEST, exchange),
                controller.editTestData(PROBLEM_ID, exchange))) {
            assertThatThrownBy(action::block)
                    .isInstanceOfSatisfying(
                            ApiProblemException.class,
                            error -> assertThat(error.code()).isEqualTo("FORBIDDEN"));
        }
        verifyNoInteractions(problemService);
    }

    @Test
    void onlyThePairedConfirmationHeadersArePassedToTheTestDataClient() {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.patch(TEST_DATA_PATH)
                .header("X-Test-Data-Base", DIGEST)
                .header("X-Reuse-Limits", PROBLEM_ID)
                .header(HttpHeaders.AUTHORIZATION, "ignored")
                .body("{}"));
        var actor = identity(requestId(exchange));
        when(access.actingUser(exchange, requestId(exchange))).thenReturn(Mono.just(actor));
        var confirmation = new HttpHeaders();
        confirmation.set("X-Test-Data-Base", DIGEST);
        confirmation.set("X-Reuse-Limits", PROBLEM_ID);
        byte[] body = "{}".getBytes(StandardCharsets.UTF_8);
        when(service.editTestData(actor, PROBLEM_ID, body, confirmation)).thenReturn(Mono.empty());
        new AdminProblemsController(access, service)
                .editTestData(PROBLEM_ID, exchange)
                .block();
        verify(service).editTestData(actor, PROBLEM_ID, body, confirmation);
    }

    @ParameterizedTest
    @ValueSource(strings = {"NONE", "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"})
    void onlyZipAllowsAStandalonePrivateBaseline(String base) {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.put(TEST_DATA_PATH)
                .header("X-Test-Data-Base", base)
                .header(HttpHeaders.AUTHORIZATION, "ignored")
                .build());
        var actor = identity(requestId(exchange));
        when(access.actingUser(exchange, requestId(exchange))).thenReturn(Mono.just(actor));
        var controller = new AdminProblemsController(access, service);
        var expected = new HttpHeaders();
        expected.set("X-Test-Data-Base", base);
        when(service.replaceTestData(eq(actor), eq(PROBLEM_ID), any(), eq(expected)))
                .thenReturn(Mono.empty());
        controller.replaceTestData(PROBLEM_ID, Flux.empty(), exchange).block();
        verify(service).replaceTestData(eq(actor), eq(PROBLEM_ID), any(), eq(expected));
        assertThatThrownBy(() -> controller.editTestData(PROBLEM_ID, exchange).block())
                .isInstanceOfSatisfying(
                        ApiProblemException.class,
                        error -> assertThat(error.status()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void zipRejectsMalformedDuplicateOrMixedBaselinesBeforeForwarding() {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        var controller = new AdminProblemsController(access, service);
        for (var request : List.of(
                MockServerHttpRequest.put(TEST_DATA_PATH).header("X-Test-Data-Base", "none"),
                MockServerHttpRequest.put(TEST_DATA_PATH).header("X-Test-Data-Base", "A".repeat(64)),
                MockServerHttpRequest.put(TEST_DATA_PATH).header("X-Test-Data-Base", DIGEST, DIGEST),
                MockServerHttpRequest.put(TEST_DATA_PATH).header("X-Reuse-Limits", PROBLEM_ID),
                MockServerHttpRequest.put(TEST_DATA_PATH)
                        .header("X-Test-Data-Base", "NONE")
                        .header("X-Reuse-Limits", PROBLEM_ID))) {
            var exchange = MockServerWebExchange.from(request.build());
            when(access.actingUser(exchange, requestId(exchange))).thenReturn(Mono.just(identity(requestId(exchange))));
            assertThatThrownBy(() -> controller
                            .replaceTestData(PROBLEM_ID, Flux.empty(), exchange)
                            .block())
                    .isInstanceOfSatisfying(
                            ApiProblemException.class,
                            error -> assertThat(error.status()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
        verifyNoInteractions(service);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "invalid", PROBLEM_ID + ",", PROBLEM_ID + "," + PROBLEM_ID})
    void invalidLimitIdsFailBeforeEitherUploadIsSent(String ids) {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.patch(TEST_DATA_PATH)
                .header("X-Test-Data-Base", DIGEST)
                .header("X-Reuse-Limits", ids)
                .body("{}"));
        when(access.actingUser(exchange, requestId(exchange))).thenReturn(Mono.just(identity(requestId(exchange))));
        var controller = new AdminProblemsController(access, service);
        for (var result : List.of(
                controller.editTestData(PROBLEM_ID, exchange),
                controller.replaceTestData(PROBLEM_ID, Flux.empty(), exchange))) {
            assertThatThrownBy(result::block)
                    .isInstanceOfSatisfying(
                            ApiProblemException.class,
                            error -> assertThat(error.status()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
        verifyNoInteractions(service);
    }

    @Test
    void fileEditRejectsOversizedChunkedBodiesBeforeContactingProblemService() {
        var adminAccess = mock(AdminGatewayAccess.class);
        var problemService = mock(ProblemServiceClient.class);
        var buffers = DefaultDataBufferFactory.sharedInstance;
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.patch(TEST_DATA_PATH)
                .header(HttpHeaders.TRANSFER_ENCODING, "chunked")
                .body(Flux.just(buffers.wrap(new byte[1 << 20]), buffers.wrap(new byte[(1 << 20) + 1]))));
        String requestId = requestId(exchange);
        when(adminAccess.actingUser(exchange, requestId)).thenReturn(Mono.just(identity(requestId)));

        assertThatThrownBy(() -> new AdminProblemsController(adminAccess, problemService)
                        .editTestData(PROBLEM_ID, exchange)
                        .block())
                .isInstanceOfSatisfying(ApiProblemException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONTENT_TOO_LARGE);
                    assertThat(error.code()).isEqualTo("PAYLOAD_TOO_LARGE");
                });
        verifyNoInteractions(problemService);
    }

    @Test
    void packageDownloadsAreRawButMaterialsPreserveNumbersInsideTheBrowserEnvelope() {
        var access = mock(AdminGatewayAccess.class);
        var service = mock(ProblemServiceClient.class);
        var actor = identity("req_0123456789abcdef0123456789abcdef");
        when(access.actingUser(any(ServerWebExchange.class), anyString())).thenReturn(Mono.just(actor));
        var browser = WebTestClient.bindToController(new AdminProblemPackageController(
                        access, service, JsonMapper.builder().build()))
                .build();
        String path = "/" + PROBLEM_ID + "/package";
        byte[] data = "{\"limitHints\":[{\"cpuNs\":9223372036854775807}]}".getBytes(StandardCharsets.UTF_8);
        var buffers = DefaultDataBufferFactory.sharedInstance;
        var upstream =
                ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).contentLength(data.length);
        when(service.packageStream(actor, HttpMethod.GET, path, null))
                .thenReturn(Mono.just(upstream.header(
                                HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=problem.cherry-problem.json")
                        .body(Flux.<DataBuffer>just(buffers.wrap(data)))));
        browser.get()
                .uri("/api/admin/problems" + path)
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectHeader()
                .valueEquals(HttpHeaders.CONTENT_LENGTH, String.valueOf(data.length))
                .expectBody()
                .consumeWith(result -> assertThat(result.getResponseBody()).containsExactly(data));

        when(service.packageStream(actor, HttpMethod.GET, path + "/materials", null))
                .thenReturn(Mono.just(ResponseEntity.ok()
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(Flux.<DataBuffer>just(buffers.wrap(data)))));
        var response = browser.get()
                .uri("/api/admin/problems" + path + "/materials")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody(String.class)
                .returnResult();
        String id = response.getResponseHeaders().getFirst("X-Request-Id");
        assertThat(response.getResponseBody())
                .isEqualTo("{\"data\":" + new String(data, StandardCharsets.UTF_8) + ",\"meta\":{\"requestId\":\"" + id
                        + "\"}}");
    }

    private static MockServerWebExchange exchange() {
        return MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/admin/problems?page=1&size=20").build());
    }

    private static String requestId(MockServerWebExchange exchange) {
        return com.cherryoj.gatewayservice.api.ApiRequestContext.requestId(exchange);
    }

    private static ActingUser identity(String requestId) {
        return new ActingUser(TestCallTokens.ADMIN, requestId);
    }

    private static ProblemDtos.AdminProblemPage page() {
        return new ProblemDtos.AdminProblemPage(List.of(), 1, 20, 0, 0);
    }

    private static ProblemServiceClientException problemError(HttpStatus status) {
        return new ProblemServiceClientException(status, "INVALID_ACCESS_TOKEN");
    }
}
