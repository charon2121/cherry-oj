package com.cherryoj.judgingservice.formal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.http.ExecutionJsonLimits;
import com.cherryoj.identity.token.CallToken;
import com.cherryoj.identity.token.CallTokenSigner;
import com.cherryoj.identity.token.PublicKeyDirectory;
import com.cherryoj.identity.token.ServiceKeys;
import com.cherryoj.identity.token.ServiceNames;
import com.cherryoj.judgingservice.api.JudgingApiException;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class HttpJudgeInputClientTests {
    private static final String PROBLEM = "019c8e42-7f70-7000-8000-000000000010";
    private static final String DIGEST = "a".repeat(64);
    private HttpServer server;
    private HttpJudgeInputClient client;
    private volatile int status = 200;
    private volatile String response;
    private volatile String authorization;
    private volatile String path;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            path = exchange.getRequestURI().toString();
            authorization = exchange.getRequestHeaders().getFirst("Authorization");
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            try (var out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
        var settings = mock(FormalProperties.class);
        when(settings.submissionUrl())
                .thenReturn("http://127.0.0.1:" + server.getAddress().getPort());
        client = new HttpJudgeInputClient(
                settings,
                JsonMapper.builder().build(),
                new CallTokenSigner(
                        ServiceNames.JUDGING,
                        ServiceKeys.privateKey("classpath:test-service-identity/judging-service-private.pem"),
                        Clock.systemUTC()));
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void queriesTheSubmissionServiceWithoutDelegation() {
        response = "{\"inUse\":true}";
        assertThat(client.testDataInUse(PROBLEM, DIGEST, null)).isTrue();
        assertThat(path)
                .isEqualTo("/internal/judging/test-data-in-use?problemId=" + PROBLEM + "&testDataDigest=" + DIGEST);
        var call = CallToken.verify(
                authorization.substring("Bearer ".length()),
                PublicKeyDirectory.load("classpath:test-service-identity"),
                ServiceNames.SUBMISSION,
                Instant.now());
        assertThat(call.caller()).isEqualTo(ServiceNames.JUDGING);
        assertThat(call.user()).isEmpty();
        response = "{\"inUse\":false}";
        assertThat(client.testDataInUse(PROBLEM, DIGEST, null)).isFalse();
    }

    @Test
    void acmAndCoreInputsPreserveTheirFrozenDigest() throws Exception {
        var examples = JsonMapper.builder()
                .build()
                .readTree(java.nio.file.Files.readString(
                        java.nio.file.Path.of("../../../contracts/judge-input.schema.json")))
                .get("examples");
        assertThat(examples.size()).isGreaterThanOrEqualTo(2);
        for (var example : examples) {
            response = example.toString();
            assertThat(client.get(example.get("submissionId").asString(), null).testDataDigest())
                    .isEqualTo(example.get("testDataDigest").asString());
        }
    }

    @Test
    void missingNullNumericAndMalformedDigestsAreInvalidInputs() {
        for (String invalid : List.of(
                "{}",
                "{\"testDataDigest\":\"" + DIGEST + "\"}",
                "{\"testDataDigest\":null}",
                "{\"testDataDigest\":" + "1".repeat(64) + "}",
                "{\"testDataDigest\":\"bad\"}",
                "{\"testDataDigest\":\"" + "A".repeat(64) + "\"}")) {
            response = invalid;
            assertThatThrownBy(() -> client.get(PROBLEM, null)).hasMessage("INVALID_JUDGE_INPUT");
        }
    }

    @Test
    void uncertainResponsesCannotAuthorizeCollection() {
        for (String bad : List.of(
                "{}",
                "{\"inUse\":\"false\"}",
                "{\"inUse\":null}",
                "{\"inUse\":true,\"inUse\":false}",
                "{\"inUse\":false} {}",
                "{\"inUse\":false,\"extra\":1}")) {
            response = bad;
            assertThatThrownBy(() -> client.testDataInUse(PROBLEM, DIGEST, null))
                    .isInstanceOfSatisfying(
                            JudgingApiException.class,
                            error -> assertThat(error.status().value()).isEqualTo(503));
        }
        status = 503;
        response = "{\"inUse\":false}";
        assertThatThrownBy(() -> client.testDataInUse(PROBLEM, DIGEST, null)).isInstanceOf(JudgingApiException.class);
    }

    @Test
    void readsBothCoreFilesEvenWhenEveryByteRequiresJsonEscaping() {
        String driver = "\001".repeat(ExecutionLimits.MAX_DRIVER_BYTES);
        String solution = "\002".repeat(ExecutionLimits.MAX_SOLUTION_BYTES);
        response = JsonMapper.builder()
                .build()
                .createObjectNode()
                .put("testDataDigest", DIGEST)
                .putNull("limitDerivation")
                .put("completeSource", driver)
                .put("solutionSource", solution)
                .toString();
        var input = client.get(PROBLEM, null);
        assertThat(input.completeSource()).isEqualTo(driver);
        assertThat(input.solutionSource()).isEqualTo(solution);

        response += " ".repeat(ExecutionJsonLimits.JUDGE_INPUT_BYTES - response.length() + 1);
        assertThatThrownBy(() -> client.get(PROBLEM, null)).hasMessage("JUDGE_INPUT_UNAVAILABLE");
    }
}
