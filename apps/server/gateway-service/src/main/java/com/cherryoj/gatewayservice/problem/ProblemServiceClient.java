package com.cherryoj.gatewayservice.problem;

import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.gatewayservice.auth.InternalRequests;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.ServiceNames;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeoutException;
import org.springframework.core.ParameterizedTypeReference;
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
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.util.UriBuilder;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import tools.jackson.databind.JsonNode;

@Component
final class ProblemServiceClient {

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
                client.method(method).uri(builder -> {
                    builder.path("/internal/admin/problems").path(path);
                    query(builder, "slug", slug);
                    return builder.build();
                }),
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
        return Mono.defer(() -> {
            long start = System.nanoTime();
            var timeout = properties.streamingTimeout();
            return packageRequest(identity, method, path, null, null, body)
                    .accept(MediaType.APPLICATION_JSON)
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
                            builder.path("/internal/public/problems");
                            query(builder, "problemId", problemId);
                            query(builder, "difficulty", difficulty);
                            if (tags != null) {
                                tags.forEach(tag -> builder.queryParam("tag", tag));
                            }
                            query(builder, "codeMode", codeMode);
                            query(builder, "language", language);
                            query(builder, "sort", sort);
                            query(builder, "cursor", cursor);
                            builder.queryParam("size", size);
                            return q == null
                                    ? builder.build()
                                    : builder.queryParam("q", "{q}").build(q);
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
        return json(
                requests.authenticated(
                                client.put().uri("/internal/admin/problems/{problemId}/languages", problemId), identity)
                        .bodyValue(body),
                ProblemDtos.AdminProblem.class);
    }

    Mono<Void> setLimits(
            ActingUser identity, String problemId, AdminProblemsController.SetProblemLimitsRequest request) {
        return noContent(requests.authenticated(
                        client.put().uri("/internal/admin/problems/{problemId}/limits", problemId), identity)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(request));
    }

    Mono<ProblemDtos.ProblemLanguageLimitsList> limits(ActingUser identity, String problemId) {
        return json(
                requests.authenticated(
                        client.get().uri("/internal/admin/problems/{problemId}/limits", problemId), identity),
                ProblemDtos.ProblemLanguageLimitsList.class);
    }

    Mono<ProblemDtos.AdminProblemPage> listAdmin(
            ActingUser identity, String q, String status, String visibility, int page, int size) {
        return json(
                requests.authenticated(
                        client.get().uri(builder -> {
                            builder.path("/internal/admin/problems");
                            query(builder, "q", q);
                            query(builder, "status", status);
                            query(builder, "visibility", visibility);
                            return builder.queryParam("page", page)
                                    .queryParam("size", size)
                                    .build();
                        }),
                        identity),
                ProblemDtos.AdminProblemPage.class);
    }

    Mono<ProblemDtos.AdminProblem> createProblem(ActingUser identity, Object body) {
        return json(
                requests.authenticated(client.post().uri("/internal/admin/problems"), identity)
                        .bodyValue(body),
                ProblemDtos.AdminProblem.class);
    }

    Mono<ProblemDtos.AdminLanguageSettingListData> listLanguageSettings(ActingUser identity) {
        return json(
                requests.authenticated(client.get().uri("/internal/admin/languages"), identity),
                ProblemDtos.AdminLanguageSettingListData.class);
    }

    Mono<ProblemDtos.AdminLanguageSetting> updateLanguageSetting(ActingUser identity, String languageId, Object body) {
        return json(
                requests.authenticated(client.put().uri("/internal/admin/languages/{languageId}", languageId), identity)
                        .bodyValue(body),
                ProblemDtos.AdminLanguageSetting.class);
    }

    Mono<ProblemDtos.AdminProblem> getProblem(ActingUser identity, String problemId) {
        return json(
                requests.authenticated(client.get().uri("/internal/admin/problems/{problemId}", problemId), identity),
                ProblemDtos.AdminProblem.class);
    }

    Mono<ProblemDtos.AdminProblem> updateProblem(ActingUser identity, String problemId, Object body) {
        return json(
                requests.authenticated(client.patch().uri("/internal/admin/problems/{problemId}", problemId), identity)
                        .bodyValue(body),
                ProblemDtos.AdminProblem.class);
    }

    Mono<ProblemDtos.AdminProblem> archiveProblem(ActingUser identity, String problemId, Object body) {
        return json(
                requests.authenticated(
                                client.post().uri("/internal/admin/problems/{problemId}/archive", problemId), identity)
                        .bodyValue(body),
                ProblemDtos.AdminProblem.class);
    }

    Mono<Void> deleteProblem(ActingUser identity, String problemId, long rowVersion) {
        return noContent(requests.authenticated(
                client.delete()
                        .uri(builder -> builder.path("/internal/admin/problems/{problemId}")
                                .queryParam("rowVersion", rowVersion)
                                .build(problemId)),
                identity));
    }

    Mono<Void> revokeOverride(
            ActingUser identity, String problemId, String languageId, String calibrationId, String testDataDigest) {
        return noContent(requests.authenticated(
                client.delete()
                        .uri(builder -> builder.path(
                                        "/internal/admin/problems/{problemId}/calibration/overrides/{languageId}")
                                .queryParam("calibrationId", calibrationId)
                                .queryParam("testDataDigest", testDataDigest)
                                .build(problemId, languageId)),
                identity));
    }

    Mono<ProblemDtos.ProblemDetail> preview(ActingUser identity, String problemId) {
        return json(
                requests.authenticated(
                        client.get().uri("/internal/admin/problems/{problemId}/preview", problemId), identity),
                ProblemDtos.ProblemDetail.class);
    }

    Mono<ProblemDtos.TestData> getTestData(ActingUser identity, String problemId) {
        return json(
                requests.authenticated(
                        client.get().uri("/internal/admin/problems/{problemId}/test-data", problemId), identity),
                ProblemDtos.TestData.class);
    }

    Mono<DownloadedTestDataFile> getTestDataFile(
            ActingUser identity, String problemId, String fileName, String digest) {
        return Mono.defer(() -> {
            long startedAt = System.nanoTime();
            Duration timeout = properties.streamingTimeout();
            return requests.authenticated(
                            client.get()
                                    .uri(builder -> builder.path(
                                                    "/internal/admin/problems/{problemId}/test-data/files/{fileName}")
                                            .queryParam("digest", digest)
                                            .build(problemId, fileName)),
                            identity)
                    .accept(MediaType.APPLICATION_OCTET_STREAM)
                    .retrieve()
                    .onStatus(
                            status -> status.value() != 200,
                            response -> error(response.statusCode(), response.bodyToMono(InternalError.class)))
                    .toEntityFlux(DataBuffer.class)
                    .timeout(timeout)
                    .flatMap(response -> {
                        long sizeBytes = response.getHeaders().getContentLength();
                        Flux<DataBuffer> content = response.getBody();
                        var remaining =
                                Duration.ofNanos(Math.max(0, timeout.toNanos() - (System.nanoTime() - startedAt)));
                        var deadline = Mono.delay(remaining).then(Mono.error(TimeoutException::new));
                        content = content.takeUntilOther(deadline)
                                .doOnDiscard(DataBuffer.class, DataBufferUtils::release);
                        if (sizeBytes < 0
                                || !MediaType.APPLICATION_OCTET_STREAM.equals(
                                        response.getHeaders().getContentType())) {
                            return content.take(1)
                                    .doOnNext(DataBufferUtils::release)
                                    .then(Mono.error(new DecodingException("invalid test data file headers")));
                        }
                        return Mono.just(new DownloadedTestDataFile(sizeBytes, content));
                    });
        });
    }

    Mono<ProblemDtos.TestData> editTestData(
            ActingUser identity, String problemId, byte[] body, HttpHeaders confirmation) {
        return streamingJson(
                requests.authenticated(
                                client.patch().uri("/internal/admin/problems/{problemId}/test-data", problemId),
                                identity)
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
                requests.authenticated(
                                client.put().uri("/internal/admin/problems/{problemId}/test-data", problemId), identity)
                        .headers(headers -> headers.addAll(confirmation))
                        .contentType(MediaType.MULTIPART_FORM_DATA)
                        .body(parts, PartEvent.class),
                ProblemDtos.TestData.class);
    }

    Mono<ProblemDtos.LanguageCalibration> calibrate(ActingUser identity, String problemId, Object body) {
        return streamingJson(
                requests.authenticated(
                                client.post().uri("/internal/admin/problems/{problemId}/calibration", problemId),
                                identity)
                        .bodyValue(body),
                ProblemDtos.LanguageCalibration.class);
    }

    Mono<ProblemDtos.PublishCheck> publishCheck(ActingUser identity, String problemId) {
        return json(
                requests.authenticated(
                        client.get().uri("/internal/admin/problems/{problemId}/publish-check", problemId), identity),
                ProblemDtos.PublishCheck.class);
    }

    Mono<ProblemDtos.AdminProblem> publish(ActingUser identity, String problemId, Object body) {
        return streamingJson(
                requests.authenticated(
                                client.post().uri("/internal/admin/problems/{problemId}/publish", problemId), identity)
                        .bodyValue(body),
                ProblemDtos.AdminProblem.class);
    }

    Mono<ProblemDtos.AdminProblem> unpublish(ActingUser identity, String problemId, Object body) {
        return json(
                requests.authenticated(
                                client.post().uri("/internal/admin/problems/{problemId}/unpublish", problemId),
                                identity)
                        .bodyValue(body),
                ProblemDtos.AdminProblem.class);
    }

    private <T> Mono<T> json(WebClient.RequestHeadersSpec<?> request, Class<T> type) {
        return response(request, response -> response.bodyToMono(type), properties.metadataTimeout());
    }

    private <T> Mono<T> json(WebClient.RequestHeadersSpec<?> request, ParameterizedTypeReference<T> type) {
        return response(request, response -> response.bodyToMono(type), properties.metadataTimeout());
    }

    private <T> Mono<T> streamingJson(WebClient.RequestHeadersSpec<?> request, Class<T> type) {
        return response(request, response -> response.bodyToMono(type), properties.streamingTimeout());
    }

    private <T> Mono<T> response(
            WebClient.RequestHeadersSpec<?> request,
            java.util.function.Function<ClientResponse, Mono<T>> decoder,
            java.time.Duration timeout) {
        return request.exchangeToMono(response -> response.statusCode().is2xxSuccessful()
                        ? decoder.apply(response).switchIfEmpty(Mono.error(new IllegalStateException("empty response")))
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

    private static void query(UriBuilder builder, String name, String value) {
        if (value != null) {
            builder.queryParam(name, value);
        }
    }

    private static String safeCode(String code) {
        return code != null && code.matches("^[A-Z][A-Z0-9_]{0,63}$") ? code : "UPSTREAM_ERROR";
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
