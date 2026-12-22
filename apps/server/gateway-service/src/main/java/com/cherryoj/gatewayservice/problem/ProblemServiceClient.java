package com.cherryoj.gatewayservice.problem;

import com.cherryoj.contract.States;
import com.cherryoj.gatewayservice.api.QueryParameters;
import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.gatewayservice.auth.InternalRequests;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.ServiceNames;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;
import org.springframework.core.codec.DecodingException;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.codec.multipart.FilePartEvent;
import org.springframework.http.codec.multipart.PartEvent;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.BodyInserters;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.util.UriBuilder;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import tools.jackson.databind.JsonNode;

@Component
final class ProblemServiceClient {
    private static final String PROBLEMS = "/internal/admin/problems";
    private static final String PROBLEM = PROBLEMS + "/{problemId}";

    private static final MediaType APPLICATION_ZIP = MediaType.parseMediaType("application/zip");

    private final WebClient client;
    private final WebClient authoringClient;
    private final ProblemServiceProperties properties;
    private final InternalRequests requests;

    ProblemServiceClient(WebClient.Builder builder, ProblemServiceProperties properties, CallTokenSigner calls) {
        this.client = builder.clone()
                .baseUrl(properties.baseUrl().toString())
                .codecs(codecs -> codecs.defaultCodecs().maxInMemorySize(properties.maxJsonBytes()))
                .build();
        this.properties = properties;
        this.authoringClient = builder.clone()
                .baseUrl(properties.baseUrl().toString())
                .codecs(codecs -> codecs.defaultCodecs().maxInMemorySize(9 << 20))
                .build();
        this.requests = new InternalRequests(calls, ServiceNames.PROBLEM);
    }

    private WebClient.RequestHeadersSpec<?> packageRequest(
            ActingUser identity, HttpMethod method, String path, String slug, String key, Flux<DataBuffer> body) {
        var request = requests.authenticated(
                client.method(method)
                        .uri(builder -> new QueryParameters(
                                        builder.path(PROBLEMS).path(path))
                                .add("slug", slug)
                                .build()),
                identity);
        if (key != null) request.header("Idempotency-Key", key);
        return body == null
                ? request
                : request.contentType(MediaType.APPLICATION_JSON).body(BodyInserters.fromDataBuffers(body));
    }

    Mono<JsonNode> packageAction(ActingUser identity, String path, String slug, String key, Flux<DataBuffer> body) {
        return streamingJson(packageRequest(identity, HttpMethod.POST, path, slug, key, body), JsonNode.class);
    }

    Mono<ResponseEntity<Flux<DataBuffer>>> packageStream(
            ActingUser identity, HttpMethod method, String path, Flux<DataBuffer> body) {
        return stream(
                () -> packageRequest(identity, method, path, null, null, body).accept(MediaType.APPLICATION_JSON));
    }

    /** 每次订阅现签调用令牌。响应头和完整内容共用同一份超时预算，取消时释放缓冲。 */
    private Mono<ResponseEntity<Flux<DataBuffer>>> stream(Supplier<WebClient.RequestHeadersSpec<?>> request) {
        return Mono.defer(() -> {
            long start = System.nanoTime();
            var timeout = properties.streamingTimeout();
            return request.get()
                    .retrieve()
                    .onStatus(
                            status -> status.value() != 200,
                            response -> error(response.statusCode(), response.bodyToMono(InternalError.class)))
                    .toEntityFlux(DataBuffer.class)
                    .timeout(timeout)
                    .map(response -> {
                        var remaining = Duration.ofNanos(Math.max(0, timeout.toNanos() - (System.nanoTime() - start)));
                        var chunks = response.getBody()
                                .takeUntilOther(Mono.delay(remaining).then(Mono.error(TimeoutException::new)))
                                .doOnDiscard(DataBuffer.class, DataBufferUtils::release);
                        return new ResponseEntity<>(chunks, response.getHeaders(), response.getStatusCode());
                    });
        });
    }

    Mono<JsonNode> authoring(
            ActingUser identity, HttpMethod method, String problemId, String jobId, String action, byte[] bytes) {
        var request = requests.authenticated(
                authoringClient
                        .method(method)
                        .uri(builder ->
                                authoringPath(builder, problemId, jobId, action).build()),
                identity);
        return streamingJson(
                bytes.length == 0
                        ? request
                        : request.contentType(MediaType.APPLICATION_JSON).bodyValue(bytes),
                JsonNode.class);
    }

    Mono<JsonNode> authoringCandidate(
            ActingUser identity, String problemId, String jobId, String testDataDigest, int ordinal) {
        return streamingJson(
                requests.authenticated(
                        authoringClient
                                .get()
                                .uri(builder -> authoringPath(builder, problemId, jobId, "candidate")
                                        .queryParam("testDataDigest", testDataDigest)
                                        .queryParam("ordinal", ordinal)
                                        .build()),
                        identity),
                JsonNode.class);
    }

    Mono<String> authoringReport(ActingUser identity, String problemId, String jobId) {
        return streamingJson(
                requests.authenticated(
                        authoringClient
                                .get()
                                .uri(builder -> authoringPath(builder, problemId, jobId, "report")
                                        .build()),
                        identity),
                String.class);
    }

    private static UriBuilder authoringPath(UriBuilder builder, String problemId, String jobId, String action) {
        builder.pathSegment("internal", "admin", "problems", problemId, "authoring", "jobs");
        if (jobId != null) builder.pathSegment(jobId);
        if (action != null) builder.pathSegment(action);
        return builder;
    }

    Mono<ProblemDtos.ProblemList> listPublic(
            String problemId,
            String q,
            String difficulty,
            List<String> tags,
            String codeMode,
            String language,
            String sort,
            String cursor,
            int size,
            String requestId) {
        return json(
                requests.request(
                        client.get().uri(builder -> {
                            var query = new QueryParameters(builder.path("/internal/public/problems"))
                                    .add("problemId", problemId)
                                    .add("difficulty", difficulty);
                            if (tags != null) tags.forEach(tag -> query.add("tag", tag));
                            return query.add("codeMode", codeMode)
                                    .add("language", language)
                                    .add("sort", sort)
                                    .add("cursor", cursor)
                                    .add("size", size)
                                    .add("q", q)
                                    .build();
                        }),
                        requestId),
                ProblemDtos.ProblemList.class);
    }

    Mono<ProblemDtos.ProblemDetail> getPublic(String slug, String requestId) {
        return json(
                requests.request(client.get().uri("/internal/public/problems/{slug}", slug), requestId),
                ProblemDtos.ProblemDetail.class);
    }

    Mono<ProblemDtos.PublicLanguageDirectory> languageDirectory(String requestId) {
        return json(
                requests.request(client.get().uri("/internal/public/languages"), requestId),
                ProblemDtos.PublicLanguageDirectory.class);
    }

    Mono<ProblemDtos.PublicProblemLanguages> readyLanguages(String slug, String requestId) {
        return json(
                requests.request(client.get().uri("/internal/public/problems/{slug}/languages", slug), requestId),
                ProblemDtos.PublicProblemLanguages.class);
    }

    Mono<ProblemDtos.AdminProblem> replaceLanguages(ActingUser identity, String problemId, Object body) {
        return writeProblem(identity, client.put().uri(PROBLEM + "/languages", problemId), body);
    }

    Mono<Void> setLimits(ActingUser identity, String problemId, LimitRequests.SetProblemLimitsRequest request) {
        return noContent(requests.authenticated(client.put().uri(PROBLEM + "/limits", problemId), identity)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(request));
    }

    Mono<ProblemDtos.ProblemLanguageLimitsList> limits(ActingUser identity, String problemId) {
        return adminGet(identity, PROBLEM + "/limits", ProblemDtos.ProblemLanguageLimitsList.class, problemId);
    }

    Mono<ProblemDtos.AdminProblemPage> listAdmin(
            ActingUser identity, String q, String status, String visibility, int page, int size) {
        var request = client.get()
                .uri(builder -> new QueryParameters(builder.path(PROBLEMS))
                        .add("q", q)
                        .add("status", status)
                        .add("visibility", visibility)
                        .add("page", page)
                        .add("size", size)
                        .build());
        return json(requests.authenticated(request, identity), ProblemDtos.AdminProblemPage.class);
    }

    Mono<ProblemDtos.AdminProblem> createProblem(ActingUser identity, Object body) {
        return writeProblem(identity, client.post().uri(PROBLEMS), body);
    }

    Mono<ProblemDtos.AdminLanguageSettingListData> listLanguageSettings(ActingUser identity) {
        return adminGet(identity, "/internal/admin/languages", ProblemDtos.AdminLanguageSettingListData.class);
    }

    Mono<ProblemDtos.AdminLanguageSetting> updateLanguageSetting(ActingUser identity, String languageId, Object body) {
        return json(
                requests.authenticated(client.put().uri("/internal/admin/languages/{languageId}", languageId), identity)
                        .bodyValue(body),
                ProblemDtos.AdminLanguageSetting.class);
    }

    Mono<ProblemDtos.AdminProblem> getProblem(ActingUser identity, String problemId) {
        return adminGet(identity, PROBLEM, ProblemDtos.AdminProblem.class, problemId);
    }

    Mono<ProblemDtos.AdminProblem> updateProblem(ActingUser identity, String problemId, Object body) {
        return writeProblem(identity, client.patch().uri(PROBLEM, problemId), body);
    }

    Mono<ProblemDtos.AdminProblem> archiveProblem(ActingUser identity, String problemId, Object body) {
        return writeProblem(identity, client.post().uri(PROBLEM + "/archive", problemId), body);
    }

    Mono<Void> deleteProblem(ActingUser identity, String problemId, long rowVersion) {
        return noContent(requests.authenticated(
                client.delete()
                        .uri(builder -> builder.path(PROBLEM)
                                .queryParam("rowVersion", rowVersion)
                                .build(problemId)),
                identity));
    }

    Mono<Void> revokeOverride(
            ActingUser identity, String problemId, String languageId, String calibrationId, String testDataDigest) {
        return noContent(requests.authenticated(
                client.delete()
                        .uri(builder -> builder.path(PROBLEM + "/calibration/overrides/{languageId}")
                                .queryParam("calibrationId", calibrationId)
                                .queryParam("testDataDigest", testDataDigest)
                                .build(problemId, languageId)),
                identity));
    }

    Mono<ProblemDtos.ProblemDetail> preview(ActingUser identity, String problemId) {
        return adminGet(identity, PROBLEM + "/preview", ProblemDtos.ProblemDetail.class, problemId);
    }

    Mono<ProblemDtos.TestData> getTestData(ActingUser identity, String problemId) {
        return adminGet(identity, PROBLEM + "/test-data", ProblemDtos.TestData.class, problemId);
    }

    Mono<DownloadedTestDataFile> getTestDataFile(
            ActingUser identity, String problemId, String fileName, String digest) {
        return stream(() -> requests.authenticated(
                                client.get()
                                        .uri(builder -> builder.path(PROBLEM + "/test-data/files/{fileName}")
                                                .queryParam("digest", digest)
                                                .build(problemId, fileName)),
                                identity)
                        .accept(MediaType.APPLICATION_OCTET_STREAM))
                .flatMap(response -> {
                    long sizeBytes = response.getHeaders().getContentLength();
                    Flux<DataBuffer> content = response.getBody();
                    if (sizeBytes < 0
                            || !MediaType.APPLICATION_OCTET_STREAM.equals(
                                    response.getHeaders().getContentType())) {
                        return content.take(1)
                                .doOnNext(DataBufferUtils::release)
                                .then(Mono.error(new DecodingException("invalid test data file headers")));
                    }
                    return Mono.just(new DownloadedTestDataFile(sizeBytes, content));
                });
    }

    Mono<ProblemDtos.TestData> editTestData(
            ActingUser identity, String problemId, byte[] body, HttpHeaders confirmation) {
        return streamingJson(
                requests.authenticated(client.patch().uri(PROBLEM + "/test-data", problemId), identity)
                        .headers(headers -> headers.addAll(confirmation))
                        .contentType(MediaType.APPLICATION_JSON)
                        .bodyValue(body),
                ProblemDtos.TestData.class);
    }

    Mono<ProblemDtos.TestData> replaceTestData(
            ActingUser identity, String problemId, Flux<DataBuffer> content, HttpHeaders confirmation) {
        Flux<PartEvent> parts = FilePartEvent.create("file", "test-data.zip", APPLICATION_ZIP, content)
                .cast(PartEvent.class);
        return streamingJson(
                requests.authenticated(client.put().uri(PROBLEM + "/test-data", problemId), identity)
                        .headers(headers -> headers.addAll(confirmation))
                        .contentType(MediaType.MULTIPART_FORM_DATA)
                        .body(parts, PartEvent.class),
                ProblemDtos.TestData.class);
    }

    Mono<ProblemDtos.LanguageCalibration> calibrate(
            ActingUser identity, String problemId, LimitRequests.CalibrateProblemRequest body) {
        return streamingJson(
                requests.authenticated(client.post().uri(PROBLEM + "/calibration", problemId), identity)
                        .bodyValue(body),
                ProblemDtos.LanguageCalibration.class);
    }

    Mono<ProblemDtos.PublishCheck> publishCheck(ActingUser identity, String problemId) {
        return adminGet(identity, PROBLEM + "/publish-check", ProblemDtos.PublishCheck.class, problemId);
    }

    Mono<ProblemDtos.AdminProblem> publish(ActingUser identity, String problemId, Object body) {
        return streamingJson(
                requests.authenticated(client.post().uri(PROBLEM + "/publish", problemId), identity)
                        .bodyValue(body),
                ProblemDtos.AdminProblem.class);
    }

    Mono<ProblemDtos.AdminProblem> unpublish(ActingUser identity, String problemId, Object body) {
        return writeProblem(identity, client.post().uri(PROBLEM + "/unpublish", problemId), body);
    }

    private Mono<ProblemDtos.AdminProblem> writeProblem(
            ActingUser identity, WebClient.RequestBodySpec request, Object body) {
        return json(requests.authenticated(request, identity).bodyValue(body), ProblemDtos.AdminProblem.class);
    }

    private <T> Mono<T> adminGet(ActingUser identity, String path, Class<T> type, Object... ids) {
        return json(requests.authenticated(client.get().uri(path, ids), identity), type);
    }

    private <T> Mono<T> json(WebClient.RequestHeadersSpec<?> request, Class<T> type) {
        return response(request, type, properties.metadataTimeout());
    }

    private <T> Mono<T> streamingJson(WebClient.RequestHeadersSpec<?> request, Class<T> type) {
        return response(request, type, properties.streamingTimeout());
    }

    private <T> Mono<T> response(WebClient.RequestHeadersSpec<?> request, Class<T> type, Duration timeout) {
        return request.exchangeToMono(response -> response.statusCode().is2xxSuccessful()
                        ? response.bodyToMono(type)
                                .switchIfEmpty(Mono.error(new IllegalStateException("empty response")))
                        : error(response.statusCode(), response.bodyToMono(InternalError.class)))
                .timeout(timeout);
    }

    private Mono<Void> noContent(WebClient.RequestHeadersSpec<?> request) {
        return request.exchangeToMono(response -> response.statusCode().value() == 204
                        ? response.releaseBody()
                        : error(response.statusCode(), response.bodyToMono(InternalError.class)))
                .timeout(properties.metadataTimeout());
    }

    private static <T> Mono<T> error(HttpStatusCode status, Mono<InternalError> body) {
        return body.onErrorReturn(new InternalError("UPSTREAM_ERROR"))
                .defaultIfEmpty(new InternalError("UPSTREAM_ERROR"))
                .flatMap(error -> Mono.error(
                        new ProblemServiceClientException(status, safeCode(error.code()), safeDetail(error.detail()))));
    }

    private static String safeCode(String code) {
        return code != null && code.matches(States.ERROR_CODE_PATTERN) ? code : "UPSTREAM_ERROR";
    }

    private static String safeDetail(String detail) {
        if (detail == null) return null;
        String candidate = detail.strip();
        if (candidate.isEmpty() || candidate.length() > 512 || candidate.chars().anyMatch(Character::isISOControl)) {
            return null;
        }
        return candidate;
    }

    record DownloadedTestDataFile(long sizeBytes, Flux<DataBuffer> content) {}

    private record InternalError(String code, String detail) {
        private InternalError(String code) {
            this(code, null);
        }
    }
}
