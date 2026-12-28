package com.cherryoj.problem.application;

import static com.cherryoj.contract.AuthoringLimits.MAX_BUILD_CASES;
import static com.cherryoj.contract.AuthoringLimits.MAX_TRIAL_BYTES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.persistence.AdminProblemMapper;
import com.cherryoj.problem.persistence.AdminProblemRows.LanguageRow;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class AuthoringGenerationTests {
    private static final JsonMapper JSON = JsonMapper.shared();
    private final AuthoringInput inputs = new AuthoringInput(mock(AdminProblemMapper.class), JSON);

    private static AuthoringInput.Snapshot snapshot(String prefix) {
        var language = new LanguageRow("cpp", "C++", 0, "starter", "driver", null);
        return new AuthoringInput.Snapshot(
                CodeMode.CORE,
                "0".repeat(64),
                "1".repeat(64),
                List.of(),
                Map.of("cpp", new AuthoringInput.Language(language, prefix)));
    }

    private static ObjectNode request() {
        return (ObjectNode) JSON.readTree("""
                {"kind":"BUILD","rowVersion":1,"input":{
                  "mode":"GENERATE_CASES","languageId":"cpp","referenceSource":"solution","generatorSource":"generator",
                  "limits":{"cpuNs":1000,"clockNs":2000,"memoryBytes":4096},
                  "cases":[{"name":"Z-1.5","generatorInput":" 7\\r\\n"},{"name":"01","generatorInput":""}]
                }}
                """);
    }

    @Test
    void freezesGeneratorAndSeedsInOrderButOnlyWrapsTheCoreSolution() {
        var body = request();
        var snapshot = snapshot("prefix\n");
        var frozen = inputs.build(body, snapshot);
        var runner = JSON.readTree(frozen.json());
        assertThat(runner.path("mode").asString()).isEqualTo("GENERATE_CASES");
        assertThat(runner.path("cases")).isEqualTo(body.at("/input/cases"));
        assertThat(runner.path("generatorSource").asString()).isEqualTo("generator");
        assertThat(runner.has("referenceSource")).isFalse();
        assertThat(runner.at("/reference/source").asString()).isEqualTo("driver");
        assertThat(runner.at("/reference/solutionSource").asString()).isEqualTo("prefix\nsolution");
        assertThat(inputs.build(body, snapshot("other\n")).requestDigest()).isNotEqualTo(frozen.requestDigest());
        ((ObjectNode) body.at("/input/cases/0")).put("generatorInput", "7");
        assertThat(inputs.build(body, snapshot).requestDigest()).isNotEqualTo(frozen.requestDigest());
        ((ObjectNode) body.at("/input/cases/0")).put("generatorInput", " 7\r\n");
        ((ObjectNode) body.path("input")).put("generatorSource", "other");
        assertThat(inputs.build(body, snapshot).requestDigest()).isNotEqualTo(frozen.requestDigest());
        assertThatThrownBy(() -> inputs.build(body, snapshot(null))).isInstanceOf(ProblemApiException.class);
    }

    @Test
    void checksNamesShapeAndUtf8ByteLimitsBeforeEnqueueing() {
        String atLimit = "🍒".repeat(MAX_TRIAL_BYTES / 4);
        var body = request();
        var plan = (ObjectNode) body.path("input");
        plan.put("generatorSource", atLimit);
        var cases = plan.putArray("cases");
        for (int i = 0; i < MAX_BUILD_CASES; i++) {
            cases.addObject().put("name", Integer.toString(i)).put("generatorInput", i == 0 ? atLimit : "");
        }
        var snapshot = snapshot("prefix\n");
        assertThat(JSON.readTree(inputs.build(body, snapshot).json())
                        .path("cases")
                        .size())
                .isEqualTo(MAX_BUILD_CASES);
        cases.addObject().put("name", "extra").put("generatorInput", "");
        assertThatThrownBy(() -> inputs.build(body, snapshot)).isInstanceOf(ProblemApiException.class);

        invalid(input -> input.put("mode", "ANSWERS_ONLY"));
        invalid(input -> input.put("languageId", "unconfigured"));
        invalid(input -> input.put("validatorSource", "not accepted"));
        invalid(input -> input.remove("generatorSource"));
        invalid(input -> input.put("generatorSource", "  "));
        invalid(input -> input.put("generatorSource", atLimit + "x"));
        invalid(input -> input.put("referenceSource", atLimit + "x"));
        invalid(input -> input.putArray("cases"));
        invalid(input -> first(input).put("name", "../a"));
        invalid(input -> first(input).put("name", "01"));
        invalid(input -> first(input).put("input", "injected"));
        invalid(input -> first(input).remove("generatorInput"));
        invalid(input -> first(input).put("generatorInput", atLimit + "x"));
        invalid(input -> first(input).put("generatorInput", String.valueOf(Character.MIN_HIGH_SURROGATE)));
    }

    private static ObjectNode first(ObjectNode plan) {
        return (ObjectNode) plan.at("/cases/0");
    }

    private void invalid(Consumer<ObjectNode> mutation) {
        var body = request();
        mutation.accept((ObjectNode) body.path("input"));
        assertThatThrownBy(() -> inputs.build(body, snapshot("prefix\n")))
                .isInstanceOfSatisfying(
                        ProblemApiException.class,
                        failure -> assertThat(failure.code()).isEqualTo("VALIDATION_FAILED"));
    }

    @Test
    void generatedArtifactsRequireAnExactModeAndOneUnverifiedReferenceResult() {
        var runner = JSON.readTree(inputs.build(request(), snapshot("prefix\n")).json());
        String valid = """
                {"schemaVersion":1,"mode":"GENERATE_CASES","stage":"EXPORT","status":"SUCCEEDED",
                "testDataDigest":"%s","testcaseCount":2,"languages":[{"languageId":"cpp","status":"NOT_RUN","verdict":"RAN"}]}
                """.formatted("a".repeat(64));
        assertThat(AuthoringArtifact.from(runner, JSON.readTree(valid)).order()).containsExactly("Z-1.5", "01");
        for (var invalid : List.of(
                valid.replace("GENERATE_CASES", "ANSWERS_ONLY"),
                valid.replace("\"mode\":\"GENERATE_CASES\",", ""),
                valid.replace("cpp", "java"),
                valid.replace("NOT_RUN", "PASSED"),
                valid.replace("RAN", "AC"),
                valid.replace("SUCCEEDED", "FAILED"))) {
            assertThatThrownBy(() -> AuthoringArtifact.from(runner, JSON.readTree(invalid)))
                    .isInstanceOfSatisfying(
                            ProblemApiException.class,
                            failure -> assertThat(failure.code()).isEqualTo("AUTHORING_ARTIFACT_CHANGED"));
        }
    }
}
