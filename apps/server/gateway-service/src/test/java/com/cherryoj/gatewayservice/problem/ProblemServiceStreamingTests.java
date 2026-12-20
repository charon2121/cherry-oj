package com.cherryoj.gatewayservice.problem;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.gatewayservice.TestCalls;
import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.identity.token.testing.TestCallTokens;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.core.io.buffer.DefaultDataBufferFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.reactive.MockClientHttpRequest;
import org.springframework.web.reactive.function.client.ClientRequest;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.ExchangeStrategies;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

class ProblemServiceStreamingTests {

    private static final DefaultDataBufferFactory BUFFERS = new DefaultDataBufferFactory();
    private static final String PROBLEM_ID = "019c8e42-7f70-7000-8000-000000000101";
    private static final String TEST_DATA_PATH = "/internal/admin/problems/" + PROBLEM_ID + "/test-data";

    private static HttpHeaders confirmation() {
        var headers = new HttpHeaders();
        headers.set("X-Test-Data-Base", "a".repeat(64));
        headers.set("X-Reuse-Limits", PROBLEM_ID + ",019c8e42-7f70-7000-8000-000000000102");
        return headers;
    }

    @Test
    void multipartUploadConsumesFilePublisherWithoutJoiningItInGatewayCode() throws IOException {
        AtomicInteger subscriptions = new AtomicInteger();
        AtomicReference<String> outgoingBody = new AtomicReference<>();
        AtomicReference<ClientRequest> outgoingRequest = new AtomicReference<>();
        ExchangeStrategies strategies = ExchangeStrategies.withDefaults();
        WebClient.Builder webClient = WebClient.builder()
                .exchangeStrategies(strategies)
                .exchangeFunction(request -> {
                    outgoingRequest.set(request);
                    MockClientHttpRequest sink = new MockClientHttpRequest(HttpMethod.PUT, request.url());
                    return request.writeTo(sink, strategies)
                            .then(Mono.defer(sink::getBodyAsString))
                            .doOnNext(outgoingBody::set)
                            .thenReturn(ClientResponse.create(HttpStatus.OK)
                                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                                    .body(testDataJson())
                                    .build());
                });
        ProblemServiceClient client = new ProblemServiceClient(webClient, properties(), TestCalls.SIGNER);
        byte[] zip = zipBytes();
        Flux<DataBuffer> content = Flux.defer(() -> {
            subscriptions.incrementAndGet();
            return Flux.just(
                    BUFFERS.wrap(java.util.Arrays.copyOfRange(zip, 0, zip.length / 2)),
                    BUFFERS.wrap(java.util.Arrays.copyOfRange(zip, zip.length / 2, zip.length)));
        });

        ProblemDtos.TestData result = client.replaceTestData(identity(), PROBLEM_ID, content, confirmation())
                .block();

        assertThat(result).isNotNull();
        assertThat(subscriptions).hasValue(1);
        confirmation()
                .forEach((name, values) ->
                        assertThat(outgoingRequest.get().headers().get(name)).isEqualTo(values));
        var call = TestCalls.verify(
                outgoingRequest.get().headers().getFirst(HttpHeaders.AUTHORIZATION), ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);
        assertThat(outgoingBody.get())
                .contains("1.in", "1.out", "name=\"file\"")
                .doesNotContain("Bearer");
    }

    @Test
    void fileDownloadExposesHeadersBeforeSubscribingToTheBodyAndHandlesCancellation() {
        var subscriptions = new AtomicInteger();
        var cancelled = new AtomicBoolean();
        var outgoing = new AtomicReference<ClientRequest>();
        byte[] first = {(byte) 0xff, 'a', '\r', '\n'};
        Flux<DataBuffer> content = Flux.defer(() -> {
                    subscriptions.incrementAndGet();
                    return Flux.concat(Flux.<DataBuffer>just(BUFFERS.wrap(first)), Flux.never());
                })
                .doOnCancel(() -> cancelled.set(true));
        var builder = WebClient.builder().exchangeFunction(request -> {
            outgoing.set(request);
            return Mono.just(ClientResponse.create(HttpStatus.OK)
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_OCTET_STREAM_VALUE)
                    .header(HttpHeaders.CONTENT_LENGTH, "67108864")
                    .body(content)
                    .build());
        });
        var client = new ProblemServiceClient(builder, properties(), TestCalls.SIGNER);
        String digest = "b".repeat(64);

        var file =
                client.getTestDataFile(identity(), PROBLEM_ID, "01.out", digest).block(Duration.ofSeconds(5));

        assertThat(file).isNotNull();
        assertThat(file.sizeBytes()).isEqualTo(67108864);
        assertThat(subscriptions).hasValue(0);
        var request = outgoing.get();
        assertThat(request.method()).isEqualTo(HttpMethod.GET);
        assertThat(request.url().getPath()).isEqualTo(TEST_DATA_PATH + "/files/01.out");
        assertThat(request.url().getQuery()).isEqualTo("digest=" + digest);
        var call = TestCalls.verify(request.headers().getFirst(HttpHeaders.AUTHORIZATION), ServiceNames.PROBLEM);
        assertThat(call.user()).contains(TestCallTokens.ADMIN);

        byte[] downloaded = file.content()
                .take(1)
                .map(ProblemServiceStreamingTests::copyBytes)
                .blockLast(Duration.ofSeconds(5));

        assertThat(downloaded).containsExactly(first);
        assertThat(subscriptions).hasValue(1);
        assertThat(cancelled).isTrue();
    }

    @Test
    void fileEditForwardsTheJsonBytesWithoutCoercingOmittedNullOrEmptyFields() {
        var outgoing = new AtomicReference<ClientRequest>();
        var bodyText = new AtomicReference<String>();
        var strategies = ExchangeStrategies.withDefaults();
        var builder = WebClient.builder().exchangeStrategies(strategies).exchangeFunction(request -> {
            outgoing.set(request);
            var sink = new MockClientHttpRequest(request.method(), request.url());
            return request.writeTo(sink, strategies)
                    .then(Mono.defer(sink::getBodyAsString))
                    .doOnNext(bodyText::set)
                    .thenReturn(ClientResponse.create(HttpStatus.OK)
                            .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                            .body(testDataJson())
                            .build());
        });
        String body = """
                {"baseDigest":null,"testcases":[{"name":"01","input":""},{"name":"02","sourceName":"002","output":" \\r\\n"}]}
                """;

        var result = new ProblemServiceClient(builder, properties(), TestCalls.SIGNER)
                .editTestData(identity(), PROBLEM_ID, body.getBytes(StandardCharsets.UTF_8), confirmation())
                .block(Duration.ofSeconds(5));

        assertThat(result).isNotNull();
        assertThat(outgoing.get().method()).isEqualTo(HttpMethod.PATCH);
        confirmation()
                .forEach((name, values) ->
                        assertThat(outgoing.get().headers().get(name)).isEqualTo(values));
        assertThat(outgoing.get().url().getPath()).isEqualTo(TEST_DATA_PATH);
        assertThat(outgoing.get().headers().getContentType()).isEqualTo(MediaType.APPLICATION_JSON);
        assertThat(bodyText).hasValue(body);
    }

    @Test
    void upstreamClientErrorKeepsOnlyBoundedControlFreeDetail() {
        WebClient.Builder safeUpstream = WebClient.builder()
                .exchangeFunction(request -> Mono.just(ClientResponse.create(HttpStatus.UNPROCESSABLE_CONTENT)
                        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_PROBLEM_JSON_VALUE)
                        .body("{\"code\":\"INVALID_TEST_DATA_ARCHIVE\","
                                + "\"detail\":\"每个测试点都必须同时包含同名的 .in 和 .out 文件。\"}")
                        .build()));
        ProblemServiceClient safe = new ProblemServiceClient(safeUpstream, properties(), TestCalls.SIGNER);

        assertThatThrownBy(() -> safe.getTestData(identity(), "019c8e42-7f70-7000-8000-000000000101")
                        .block())
                .isInstanceOfSatisfying(
                        ProblemServiceClientException.class,
                        error -> assertThat(error.detail()).isEqualTo("每个测试点都必须同时包含同名的 .in 和 .out 文件。"));

        WebClient.Builder unsafeUpstream = WebClient.builder()
                .exchangeFunction(request -> Mono.just(ClientResponse.create(HttpStatus.UNPROCESSABLE_CONTENT)
                        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_PROBLEM_JSON_VALUE)
                        .body("{\"code\":\"INVALID_TEST_DATA_ARCHIVE\",\"detail\":\"line one\\nline two\"}")
                        .build()));
        ProblemServiceClient unsafe = new ProblemServiceClient(unsafeUpstream, properties(), TestCalls.SIGNER);

        assertThatThrownBy(() -> unsafe.getTestData(identity(), "019c8e42-7f70-7000-8000-000000000101")
                        .block())
                .isInstanceOfSatisfying(
                        ProblemServiceClientException.class,
                        error -> assertThat(error.detail()).isNull());
    }

    private static ProblemServiceProperties properties() {
        return new ProblemServiceProperties(
                URI.create("http://problem-service.test"), Duration.ofSeconds(2), Duration.ofSeconds(3), 1_048_576);
    }

    private static ActingUser identity() {
        return new ActingUser(TestCallTokens.ADMIN, "req_0123456789abcdef0123456789abcdef");
    }

    private static byte[] copyBytes(DataBuffer buffer) {
        try {
            byte[] data = new byte[buffer.readableByteCount()];
            buffer.read(data);
            return data;
        } finally {
            DataBufferUtils.release(buffer);
        }
    }

    private static byte[] zipBytes() throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry("1.in"));
            zip.write("1 2\n".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("1.out"));
            zip.write("3\n".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return bytes.toByteArray();
    }

    private static String testDataJson() {
        return """
				{"digest":"6c67e6d15542f93808352ac2b692f3772e1243d09bd34b2366b9b212345a07e4",
				 "testcaseCount":1,"totalBytes":6,"updatedAt":"2026-08-30T00:00:00",
				 "manifest":{"testcaseCount":1,"totalBytes":6,"files":[
				   {"name":"1.in","sizeBytes":4,"sha256":"%s"},{"name":"1.out","sizeBytes":2,"sha256":"%s"}]}}
				""".formatted("a".repeat(64), "b".repeat(64));
    }
}
