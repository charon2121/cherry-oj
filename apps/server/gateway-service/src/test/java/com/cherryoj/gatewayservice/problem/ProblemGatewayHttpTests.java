package com.cherryoj.gatewayservice.problem;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.gatewayservice.TestCalls;
import com.cherryoj.gatewayservice.api.ApiProblemHandler;
import com.cherryoj.gatewayservice.api.RequestIdWebFilter;
import com.cherryoj.gatewayservice.api.RequestJsonConfig;
import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.gatewayservice.auth.AdminGatewayAccess;
import com.cherryoj.http.StrictJson;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.identity.token.testing.TestCallTokens;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.codec.json.JacksonJsonDecoder;
import org.springframework.mock.http.client.reactive.MockClientHttpRequest;
import org.springframework.test.web.reactive.server.EntityExchangeResult;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.reactive.function.client.ClientRequest;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.ExchangeStrategies;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;
import tools.jackson.databind.json.JsonMapper;

class ProblemGatewayHttpTests {

    private WebTestClient browser;
    private final AtomicInteger status = new AtomicInteger(200);
    private final AtomicReference<String> body = new AtomicReference<>();
    private final AtomicReference<ClientRequest> upstreamRequest = new AtomicReference<>();

    @BeforeEach
    void start() {
        body.set(publicListJson());
        ProblemServiceProperties properties = new ProblemServiceProperties(
                URI.create("http://problem-service.test"), Duration.ofMillis(300), Duration.ofSeconds(2), 32 << 20);
        WebClient.Builder upstream = WebClient.builder().exchangeFunction(request -> {
            upstreamRequest.set(request);
            return Mono.just(ClientResponse.create(HttpStatusCode.valueOf(status.get()))
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                    .body(body.get())
                    .build());
        });
        ProblemServiceClient client = new ProblemServiceClient(upstream, properties, TestCalls.SIGNER);
        var access = mock(AdminGatewayAccess.class);
        when(access.actingUser(any(), anyString()))
                .thenAnswer(invocation -> Mono.just(new ActingUser(TestCallTokens.ADMIN, invocation.getArgument(1))));
        var builder = JsonMapper.builder();
        new StrictJson().customize(builder);
        var mapper = builder.build();
        browser = WebTestClient.bindToController(
                        new ProblemsController(client), new AdminProblemsController(access, client))
                .httpMessageCodecs(codecs -> {
                    codecs.defaultCodecs().jacksonJsonDecoder(new JacksonJsonDecoder(mapper));
                    new RequestJsonConfig(mapper, properties).configureHttpMessageCodecs(codecs);
                })
                .controllerAdvice(new ApiProblemHandler())
                .webFilter(new RequestIdWebFilter())
                .build();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/publish", "/unpublish", "/archive", "/languages", ""})
    void rowVersionMustBeExplicitAndIntegralEvenAtVersionZero(String suffix) {
        HttpMethod method = switch (suffix) {
            case "" -> HttpMethod.PATCH;
            case "/languages" -> HttpMethod.PUT;
            default -> HttpMethod.POST;
        };
        String fields = switch (suffix) {
            case "" -> """
                    "slug":"sum","title":"A+B","difficulty":"EASY","statementMarkdown":"",
                    "inputDescriptionMarkdown":"","outputDescriptionMarkdown":"","starterCode":"",
                    "tags":[],"constraintsMarkdown":null,"hintMarkdown":null,
                    "samples":[{"ordinal":1,"input":"","output":"","explanationMarkdown":null}]""";
            case "/languages" -> """
                    "allowedLanguages":[{"id":"cpp","starterCode":"","judgeTemplate":null}]""";
            default -> "";
        };
        String path = "/api/admin/problems/019c8e42-7f70-7000-8000-000000000101" + suffix;
        String base = fields.isEmpty() ? "{" : "{" + fields + ",";
        for (var invalid : List.of("null", "false", "0.5", "\"0\"", "9223372036854775808", "0,\"rowVersion\":1")) {
            writeProblem(method, path, base + "\"rowVersion\":" + invalid + "}")
                    .expectStatus()
                    .isBadRequest();
        }
        writeProblem(method, path, "{" + fields + "}").expectStatus().isBadRequest();
        writeProblem(method, path, base + "\"rowVersion\":0,\"other\":1}")
                .expectStatus()
                .isBadRequest();
        writeProblem(method, path, base + "\"rowVersion\":-1}").expectStatus().isEqualTo(422);
        if (method == HttpMethod.PATCH) {
            String valid = base + "\"rowVersion\":0}";
            for (var invalid : List.of(
                    valid.replace("\"hintMarkdown\":null,", ""),
                    valid.replace("\"constraintsMarkdown\":null,", ""),
                    valid.replace(",\"explanationMarkdown\":null", ""),
                    valid.replace("\"ordinal\":1", "\"ordinal\":1.2"),
                    valid.replace("\"ordinal\":1", "\"ordinal\":1,\"other\":true"),
                    valid.replace("\"rowVersion\":0", "\"rowVersion\":0,\"judgeTemplate\":null"))) {
                writeProblem(method, path, invalid).expectStatus().isBadRequest();
            }
            writeProblem(method, path, valid.replace("\"EASY\"", "\" EASY \""))
                    .expectStatus()
                    .isEqualTo(422);
        }
        assertThat(upstreamRequest.get()).isNull();

        // 模拟题目服务拒绝旧版本，确认网关完整转发了 0 和必填的可空字段。
        status.set(409);
        body.set("{\"code\":\"ROW_VERSION_CONFLICT\"}");
        String valid = base + "\"rowVersion\":0}";
        writeProblem(method, path, valid).expectStatus().isEqualTo(409);
        assertForwardedJson(upstreamRequest.get(), valid);
    }

    private WebTestClient.ResponseSpec writeProblem(HttpMethod method, String path, String json) {
        return browser.method(method)
                .uri(path)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(json)
                .exchange();
    }

    private static void assertForwardedJson(ClientRequest request, String values) {
        var sink = new MockClientHttpRequest(request.method(), request.url());
        request.writeTo(sink, ExchangeStrategies.withDefaults()).block(Duration.ofSeconds(2));
        var json = JsonMapper.builder().build();
        assertThat(json.readTree(sink.getBodyAsString().block(Duration.ofSeconds(2))))
                .isEqualTo(json.readTree(values));
    }

    @Test
    void manualLimitsRequireAllFieldsAndForwardTheAdminWithoutStartingABenchmark() {
        String path = "/admin/problems/019c8e42-7f70-7000-8000-000000000101/limits";
        String values = """
                {"languageId":"cpp","kind":"BASE","cpuNs":1000000,"memoryBytes":64000000,"clockNs":null,
                 "testDataDigest":"%s","expectedCalibrationId":null}
                """.formatted("a".repeat(64));
        for (String invalid : new String[] {
            values.replace(",\"expectedCalibrationId\":null", ""),
            values.replace(",\"clockNs\":null", ""),
            values.replace("1000000", "1.5"),
            values.replace("1000000", "9223372036854775808"),
            values.replace("1000000", "null"),
            values.replace("\"BASE\"", "false"),
            values.replace("\"clockNs\":null", "\"clockNs\":\"3\""),
            values.replace("\"expectedCalibrationId\":null", "\"expectedCalibrationId\":42"),
            values.replace("64000000", "\"64000000\""),
            values.replace("}", ",\"referenceSource\":\"private\"}")
        }) {
            browser.put()
                    .uri("/api" + path)
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue(invalid)
                    .exchange()
                    .expectStatus()
                    .isBadRequest();
        }
        browser.put()
                .uri("/api" + path)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(values.replace("1000000", "0"))
                .exchange()
                .expectStatus()
                .isEqualTo(422);
        assertThat(upstreamRequest.get()).isNull();

        status.set(204);
        body.set("");
        browser.put()
                .uri("/api" + path)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(values)
                .exchange()
                .expectStatus()
                .isNoContent()
                .expectHeader()
                .valueEquals("Cache-Control", "no-store")
                .expectBody()
                .isEmpty();
        ClientRequest put = upstreamRequest.get();
        assertThat(put.method()).isEqualTo(HttpMethod.PUT);
        assertThat(put.url().getRawPath()).isEqualTo("/internal" + path);
        assertThat(put.url().getRawQuery()).isNull();
        assertForwardedJson(put, values);
        var call = TestCalls.verify(put.headers().getFirst(HttpHeaders.AUTHORIZATION), ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);

        status.set(409);
        body.set("{\"code\":\"JUDGING_STATE_CONFLICT\",\"detail\":\"运行限制已变化，请刷新后重试。\"}");
        browser.put()
                .uri("/api" + path)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(values)
                .exchange()
                .expectStatus()
                .isEqualTo(409)
                .expectBody()
                .jsonPath("$.code")
                .isEqualTo("JUDGING_STATE_CONFLICT")
                .jsonPath("$.detail")
                .isEqualTo("运行限制已变化，请刷新后重试。");

        status.set(200);
        body.set("""
                {"languages":[{"languageId":"cpp","limitSource":"BASE","method":"MANUAL",
                 "cpuNs":1000000,"memoryBytes":64000000,"clockNs":null,"cpuCapped":false,"memoryCapped":false,
                 "calibrationId":"019c8e42-7f70-7000-8000-000000000102","unavailableReason":null},
                 {"languageId":"c","limitSource":null,"method":null,"cpuNs":null,"memoryBytes":null,"clockNs":null,
                 "cpuCapped":false,"memoryCapped":false,"calibrationId":null,"unavailableReason":"NO_CALIBRATION",
                 "previous":{"kind":"OVERRIDE","method":"MANUAL","cpuNs":2000000,"memoryBytes":64000000,"clockNs":null}}]}
                """);
        browser.get()
                .uri("/api" + path)
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.data.languages[0].method")
                .isEqualTo("MANUAL")
                .jsonPath("$.data.languages[0].previous")
                .doesNotHaveJsonPath()
                .jsonPath("$.data.languages[1].previous.cpuNs")
                .isEqualTo(2000000)
                .jsonPath("$.data.languages[1].previous.clockNs")
                .hasJsonPath();
        browser.put()
                .uri("/api" + path)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(values)
                .exchange()
                .expectStatus()
                .isEqualTo(502);
    }

    @Test
    void revokingAnOverrideForwardsBothPreconditionsAndTheAdminAndKeepsConflictsVisible() {
        String path = "/admin/problems/019c8e42-7f70-7000-8000-000000000101/calibration/overrides/c";
        String query = "?calibrationId=019c8e42-7f70-7000-8000-000000000102&testDataDigest=" + "b".repeat(64);
        browser.delete().uri("/api" + path).exchange().expectStatus().isBadRequest();
        assertThat(upstreamRequest.get()).isNull();
        status.set(204);
        body.set("");
        browser.delete()
                .uri("/api" + path + query)
                .exchange()
                .expectStatus()
                .isNoContent()
                .expectHeader()
                .valueEquals("Cache-Control", "no-store")
                .expectHeader()
                .exists("X-Request-Id")
                .expectBody()
                .isEmpty();
        ClientRequest request = upstreamRequest.get();
        assertThat(request.method()).isEqualTo(HttpMethod.DELETE);
        assertThat(request.url().getRawPath()).isEqualTo("/internal" + path);
        assertThat(request.url().getRawQuery()).isEqualTo(query.substring(1));
        var call = TestCalls.verify(request.headers().getFirst(HttpHeaders.AUTHORIZATION), ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);
        status.set(409);
        body.set("{\"code\":\"JUDGING_STATE_CONFLICT\"}");
        browser.delete()
                .uri("/api" + path + query)
                .exchange()
                .expectStatus()
                .isEqualTo(409)
                .expectBody()
                .jsonPath("$.code")
                .isEqualTo("JUDGING_STATE_CONFLICT");
    }

    @Test
    void calibrationCanDecodeEscapedSourceAndStillChecksItsOriginalBytes() {
        var source = "int main() {} /*" + "\t".repeat((1 << 20) - 18) + "*/";
        assertThat(source.length()).isEqualTo(1 << 20);
        var json = JsonMapper.builder().build();
        String path = "/api/admin/problems/019c8e42-7f70-7000-8000-000000000101/calibration";
        for (var content : List.of(source + "x", source)) {
            String payload =
                    json.writeValueAsString(new LimitRequests.CalibrateProblemRequest("cpp", 1, 2, null, content));
            assertThat(payload.length()).isGreaterThan(2 << 20);
            status.set(409);
            body.set("{\"code\":\"JUDGING_STATE_CONFLICT\"}");
            browser.post()
                    .uri(path)
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue(payload)
                    .exchange()
                    .expectStatus()
                    .isEqualTo(content.equals(source) ? 409 : 422);
            assertThat(upstreamRequest.get() != null).isEqualTo(content.equals(source));
        }
    }

    @Test
    void calibrationRejectsMissingClockUnknownFieldsAndImplicitNumericConversions() {
        String values = """
                {"languageId":"cpp","cpuNs":1000000,"memoryBytes":64000000,"clockNs":null,"referenceSource":"main"}
                """;
        for (var invalid : List.of(
                values.replace(",\"clockNs\":null", ""),
                values.replace("1000000", "1.5"),
                values.replace("1000000", "9223372036854775808"),
                values.replace("1000000", "null"),
                values.replace("64000000", "\"64000000\""),
                values.replace("\"cpp\"", "false"),
                values.replace("null", "\"1\""),
                values.replace("\"main\"", "42"),
                values.replace("}", ",\"extra\":null}"))) {
            browser.post()
                    .uri("/api/admin/problems/019c8e42-7f70-7000-8000-000000000101/calibration")
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue(invalid)
                    .exchange()
                    .expectStatus()
                    .isBadRequest();
        }
        assertThat(upstreamRequest.get()).isNull();
    }

    @Test
    void adminSearchTreatsTheTitleAsOneLiteralQueryValue() {
        body.set("""
                {"items":[], "page":1, "size":20, "totalElements":0, "totalPages":0}
                """);
        browser.get()
                .uri("/api/admin/problems?q={q}&visibility=PRIVATE", "A+B {1}&q=value")
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store");
        assertThat(upstreamRequest.get().url().getRawQuery())
                .isEqualTo("q=A%2BB%20%7B1%7D%26q%3Dvalue&visibility=PRIVATE&page=1&size=20");
    }

    @Test
    void publicSearchTreatsSingleCommaTagsAndSupplementaryCharactersLiterally() {
        browser.get()
                .uri("/api/problems?tag={tag}", "a,b")
                .exchange()
                .expectStatus()
                .isOk();
        assertThat(upstreamRequest.get().url().getRawQuery()).contains("tag=a%2Cb&");
        browser.get()
                .uri("/api/problems?tag={tag}", "🍒".repeat(32))
                .exchange()
                .expectStatus()
                .isOk();
        for (var tag : List.of(" ", "🍒".repeat(33))) {
            browser.get()
                    .uri("/api/problems?tag={tag}", tag)
                    .exchange()
                    .expectStatus()
                    .isBadRequest();
        }
    }

    @Test
    void publicSearchPreservesRepeatedTagsAndOpaqueCursor() {
        browser.get()
                .uri("/api/problems?q={q}&tag={a}&tag={b}&cursor={cur}", "A+B", "C++", "a{1}", "x+{y}%&")
                .exchange()
                .expectStatus()
                .isOk();
        assertThat(upstreamRequest.get().url().getRawQuery())
                .contains("tag=C%2B%2B&tag=a%7B1%7D", "cursor=x%2B%7By%7D%25%26", "q=A%2BB");
    }

    @ParameterizedTest
    @ValueSource(strings = {"null", "42", "\"UNKNOWN\""})
    void invalidCalibrationKindsStayFieldErrors(String kind) {
        browser.post()
                .uri("/api/admin/problems/019c8e42-7f70-7000-8000-000000000101/calibration")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("""
                        {"languageId":"c","cpuNs":1,"memoryBytes":2,"clockNs":null,"referenceSource":"main","kind":%s}
                        """.formatted(kind))
                .exchange()
                .expectStatus()
                .isEqualTo(422);
        assertThat(upstreamRequest.get()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"PE", "OLE"})
    void calibrationReturnsTheBenchmarkVerdictUnchanged(String verdict) {
        body.set("""
                {"id":"019c8e42-7f70-7000-8000-000000000102","problemId":"019c8e42-7f70-7000-8000-000000000101",
                 "languageId":"cpp","kind":"BASE","status":"FAILED","cpuNs":null,"memoryBytes":null,"clockNs":null,
                 "testDataDigest":"%s","benchmarkSummary":{"sourceSha256":"%s","verdict":"%s",
                 "maxCpuNs":null,"maxMemoryBytes":null,"maxClockNs":null},"errorMessage":"reference failed",
                 "createdAt":"2026-09-01T00:00:00Z","updatedAt":"2026-09-01T00:00:01Z","rowVersion":1}
                """.formatted("a".repeat(64), "b".repeat(64), verdict));
        browser.post()
                .uri("/api/admin/problems/019c8e42-7f70-7000-8000-000000000101/calibration")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue("""
                        {"languageId":"cpp","cpuNs":1000000,"memoryBytes":64000000,"clockNs":null,"referenceSource":"int main(){}"}
                        """)
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueEquals(HttpHeaders.CACHE_CONTROL, "no-store")
                .expectBody()
                .jsonPath("$.data.benchmarkSummary.verdict")
                .isEqualTo(verdict);
    }

    @Test
    void anonymousLanguageDirectoryExposesOnlyIdsAndDisplayNames() {
        body.set("""
                {"items":[{"id":"c","displayName":"C","solutionPrefix":"secret"},
                          {"id":"cpp","displayName":"C++","problemId":"secret","starterCode":"secret"}]}
                """);
        var result = browser.get()
                .uri("/api/languages")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.data.items[0].id")
                .isEqualTo("c")
                .jsonPath("$.data.items[1].displayName")
                .isEqualTo("C++")
                .returnResult();
        String requestId = result.getResponseHeaders().getFirst("X-Request-Id");
        assertThat(new String(result.getResponseBody(), StandardCharsets.UTF_8))
                .contains(requestId)
                .doesNotContain("secret", "solutionPrefix", "problemId", "starterCode");
        var request = upstreamRequest.get();
        assertThat(request.url().getPath()).isEqualTo("/internal/public/languages");
        assertThat(request.headers().getFirst("X-Request-Id")).isEqualTo(requestId);
        var call = TestCalls.verify(request.headers().getFirst(HttpHeaders.AUTHORIZATION), ServiceNames.PROBLEM);
        assertThat(call.user()).isEmpty();
    }

    @Test
    void languageDirectoryRejectsMissingLabelsAndConflictingIds() {
        for (var invalid : new String[] {"""
            {"items":[{"id":"cpp"}]}
            """, """
            {"items":[{"id":"cpp","displayName":"C++"},{"id":"cpp","displayName":"C"}]}
            """}) {
            body.set(invalid);
            browser.get()
                    .uri("/api/languages")
                    .exchange()
                    .expectStatus()
                    .isEqualTo(502)
                    .expectBody()
                    .jsonPath("$.code")
                    .isEqualTo("BAD_GATEWAY");
        }
    }

    @Test
    void anonymousListForwardsOpaqueCursorAndWhitelistsResponse() {
        EntityExchangeResult<byte[]> result = browser.get()
                .uri(builder -> builder.path("/api/problems")
                        .queryParam("tag", "graph")
                        .queryParam("tag", "shortest-path")
                        .queryParam("cursor", "opaque.cursor-token")
                        .queryParam("size", 7)
                        .build())
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .valueMatches("X-Request-Id", "^req_[0-9a-f]{32}$")
                .expectBody()
                .jsonPath("$.data.items[0].slug")
                .isEqualTo("a-plus-b")
                .jsonPath("$.meta.pagination.kind")
                .isEqualTo("cursor")
                .jsonPath("$.meta.pagination.nextCursor")
                .isEqualTo("opaque.next-token")
                .jsonPath("$.secretCanary")
                .doesNotExist()
                .jsonPath("$.data.items[0].secretCanary")
                .doesNotExist()
                .returnResult();

        String requestId = result.getResponseHeaders().getFirst("X-Request-Id");
        assertThat(new String(result.getResponseBody(), StandardCharsets.UTF_8)).contains(requestId);
        assertThat(upstreamRequest.get().headers().getFirst("X-Request-Id")).isEqualTo(requestId);
        assertThat(upstreamRequest.get().url().getRawQuery())
                .contains("tag=graph", "tag=shortest-path", "cursor=opaque.cursor-token", "size=7");
    }

    @Test
    void exactIdLookupForwardsOtherFiltersAndRejectsMismatchedResults() {
        String id = "019c8e42-7f70-7000-8000-000000000101";
        body.set(publicListJson()
                .replace("\"opaque.next-token\"", "null")
                .replace("\"hasMore\":true", "\"hasMore\":false"));
        browser.get()
                .uri("/api/problems?problemId=" + id + "&language=cpp&q={q}", "A+B")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.data.items[0].problemId")
                .isEqualTo(id);
        assertThat(upstreamRequest.get().url().getRawQuery()).contains("problemId=" + id, "language=cpp", "q=A%2BB");

        browser.get()
                .uri("/api/problems?problemId=019c8e42-7f70-7000-8000-000000000102")
                .exchange()
                .expectStatus()
                .isEqualTo(502);
    }

    @Test
    void invalidIdCannotFallBackToUnfilteredPublicList() {
        String id = "019c8e42-7f70-7000-8000-000000000101";
        for (String arg : new String[] {"", "=", "=1-2-3-4-5", "=" + id + "&problemId=" + id}) {
            browser.get()
                    .uri("/api/problems?problemId" + arg)
                    .exchange()
                    .expectStatus()
                    .isBadRequest();
        }
        assertThat(upstreamRequest.get()).isNull();
    }

    @Test
    void onlyProblemNotFoundIsExposedAsPublic404() {
        status.set(404);
        body.set("{\"code\":\"TEST_DATA_NOT_FOUND\",\"message\":\"private path\"}");
        browser.get()
                .uri("/api/problems/missing")
                .exchange()
                .expectStatus()
                .isEqualTo(502)
                .expectBody()
                .jsonPath("$.code")
                .isEqualTo("BAD_GATEWAY")
                .jsonPath("$.detail")
                .value(value -> assertThat(value.toString()).doesNotContain("private path"));

        body.set("{\"code\":\"PROBLEM_NOT_FOUND\",\"message\":\"database canary\"}");
        browser.get()
                .uri("/api/problems/missing")
                .exchange()
                .expectStatus()
                .isNotFound()
                .expectBody()
                .jsonPath("$.code")
                .isEqualTo("PROBLEM_NOT_FOUND")
                .jsonPath("$.detail")
                .value(value -> assertThat(value.toString()).doesNotContain("database canary"));
    }

    @Test
    void malformedSuccessResponseIsBadGatewayRatherThanEmptyData() {
        body.set("{not-json");
        browser.get()
                .uri("/api/problems")
                .exchange()
                .expectStatus()
                .isEqualTo(502)
                .expectHeader()
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .expectBody()
                .jsonPath("$.code")
                .isEqualTo("BAD_GATEWAY");
    }

    @Test
    void slowProblemServiceIsGatewayTimeoutRatherThanNotFound() {
        ProblemServiceProperties properties = new ProblemServiceProperties(
                URI.create("http://problem-service.test"), Duration.ofMillis(20), Duration.ofSeconds(1), 1_048_576);
        ProblemServiceClient slow = new ProblemServiceClient(
                WebClient.builder().exchangeFunction(request -> Mono.never()), properties, TestCalls.SIGNER);
        WebTestClient timeoutBrowser = WebTestClient.bindToController(new ProblemsController(slow))
                .controllerAdvice(new ApiProblemHandler())
                .webFilter(new RequestIdWebFilter())
                .build();

        timeoutBrowser
                .get()
                .uri("/api/problems")
                .exchange()
                .expectStatus()
                .isEqualTo(504)
                .expectBody()
                .jsonPath("$.code")
                .isEqualTo("GATEWAY_TIMEOUT");
    }

    private static String publicListJson() {
        return """
				{
				  "items":[{"problemId":"019c8e42-7f70-7000-8000-000000000101",
				    "slug":"a-plus-b","title":"A+B","difficulty":"EASY","tags":["intro"],
				    "codeMode":"ACM","allowedLanguages":[{"id":"cpp","displayName":"C++"}],
				    "secretCanary":"must-not-leak"}],
				  "nextCursor":"opaque.next-token","hasMore":true,"secretCanary":"must-not-leak"
				}
				""";
    }
}
