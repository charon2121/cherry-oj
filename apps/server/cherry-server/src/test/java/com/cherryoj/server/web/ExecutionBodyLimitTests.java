package com.cherryoj.server.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.MethodParameter;
import org.springframework.mock.http.MockHttpInputMessage;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.bind.annotation.RequestBody;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class ExecutionBodyLimitTests {
    @Test
    void invalidLimitsCannotOverflowOrConsumeTheRequest() throws IOException {
        byte[] data = {1, 2, 3};
        var request = new MockHttpInputMessage(data);
        for (int invalid : new int[] {-1, 0, Integer.MAX_VALUE}) {
            assertThatThrownBy(() -> new LimitedRequestBody(invalid, "LIMIT", "过大").buffer(request))
                    .isInstanceOf(IllegalArgumentException.class);
        }
        var exact = new LimitedRequestBody(data.length, "LIMIT", "过大").buffer(request);
        assertThat(exact.getBody().readAllBytes()).containsExactly(data);
    }

    @ParameterizedTest
    @ValueSource(classes = {CustomRunController.class, SubmissionsController.class, AgentController.class})
    void acceptsControllerLimitAndRejectsOneExtraByteEvenWithoutContentLength(Class<?> controller) throws IOException {
        var parameter = Arrays.stream(controller.getDeclaredMethods())
                .flatMap(method -> Arrays.stream(method.getParameters()))
                .filter(input -> input.isAnnotationPresent(RequestBody.class))
                .map(MethodParameter::forParameter)
                .findFirst()
                .orElseThrow();
        var advice = new ExecutionBodyLimit();
        boolean agent = controller == AgentController.class;
        int limit = agent ? 256 * 1024 : 2 * 1024 * 1024;
        var exact = new MockHttpInputMessage(new byte[limit]);
        var body = advice.beforeBodyRead(exact, parameter, null, null);
        assertThat(body.getBody().readAllBytes()).hasSize(limit);

        var oversized = new MockHttpInputMessage(new byte[limit + 1]);
        assertThatThrownBy(() -> advice.beforeBodyRead(oversized, parameter, null, null))
                .isInstanceOfSatisfying(
                        BrowserErrors.Rejection.class,
                        error -> assertRejection(error, 413, agent ? "AGENT_INPUT_TOO_LARGE" : "RUN_INPUT_TOO_LARGE"));
    }

    @Test
    void adminJsonLimitCountsUtf8BytesIncludingTrailingWhitespace() {
        var body = "{\"题\":1}";
        var reader = reader(body.getBytes(StandardCharsets.UTF_8).length);
        assertThat(reader.read(request(body)).required("题").asInt()).isOne();
        assertThatThrownBy(() -> reader.read(request(body + " ")))
                .isInstanceOfSatisfying(
                        BrowserErrors.Rejection.class, error -> assertRejection(error, 413, "PAYLOAD_TOO_LARGE"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "[]", "null", "{} {}", "{\"a\":1,\"a\":2}", "{"})
    void adminJsonNeedsOneUnambiguousObject(String body) {
        assertThatThrownBy(() -> reader(64).read(request(body)))
                .isInstanceOfSatisfying(
                        BrowserErrors.Rejection.class, error -> assertRejection(error, 400, "VALIDATION_FAILED"));
    }

    private static JsonObjectRequest<JsonNode> reader(int limit) {
        return new JsonObjectRequest<>(JsonMapper.shared(), limit, "正文过大", "格式错误", body -> body);
    }

    private static MockHttpServletRequest request(String body) {
        var request = new MockHttpServletRequest();
        request.setContent(body.getBytes(StandardCharsets.UTF_8));
        return request;
    }

    private static void assertRejection(BrowserErrors.Rejection error, int status, String code) {
        var request = new MockHttpServletRequest();
        request.addHeader(BrowserRequests.HEADER, "req_0123456789abcdef");
        var problem = new BrowserErrors().error(error, request);
        assertThat(problem.getStatus()).isEqualTo(status);
        assertThat(problem.getProperties()).containsEntry("code", code);
    }
}
