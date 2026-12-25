package com.cherryoj.judging.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.contract.States.ReadinessCode;
import com.cherryoj.contract.judging.JudgingDtos;
import com.cherryoj.contract.judging.ResolvedLanguageLimits;
import com.cherryoj.judging.formal.FormalProperties;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 题目与判题共用标定 DTO，字段与校验以 contracts/calibration.schema.json 为准。 */
class CalibrationContractTests {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void calibrationDriverAndMergedSolutionRespectUtf8Limits() throws Exception {
        var schema = json.readTree(Files.readString(Path.of("../../../contracts/calibration.schema.json")));
        var example = (tools.jackson.databind.node.ObjectNode) schema.at("/definitions/CalibrationRequest/examples/0");
        try (var factory = jakarta.validation.Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            var main = "🍒".repeat(1 << 18);
            var solution = "图".repeat(21845) + "\n" + "a".repeat(256 << 10);
            example.put("referenceSource", main).put("referenceSolutionSource", solution);
            assertThat(validator.validate(json.treeToValue(example, JudgingDtos.CalibrationRequest.class)))
                    .isEmpty();
            example.put("referenceSource", main + "a").put("referenceSolutionSource", solution + "a");
            assertThat(validator.validate(json.treeToValue(example, JudgingDtos.CalibrationRequest.class)))
                    .hasSize(2);
        }
    }

    @Test
    void budgetChecksUseTheSameRequiredCountInEachContractExample() throws Exception {
        JsonNode definitions = json.readTree(Files.readString(Path.of("../../../contracts/calibration.schema.json")))
                .get("definitions");
        for (var type : List.of(
                JudgingDtos.ProblemReadinessRequest.class,
                JudgingDtos.CalibrationRequest.class,
                JudgingDtos.SetProblemLimitsRequest.class,
                JudgingDtos.PrepareLimitsRequest.class)) {
            var schema = definitions.required(type.getSimpleName());
            assertThat(schema.required("required").valueStream().map(JsonNode::stringValue))
                    .contains("testcaseCount");
            var example = schema.required("examples").required(0);
            var request = json.treeToValue(example, type);
            assertThat(json.valueToTree(request).required("testcaseCount").intValue())
                    .isEqualTo(2);
        }
        var codes = definitions.at("/ReadinessCheck/properties/code/enum");
        assertThat(codes.valueStream().map(JsonNode::stringValue))
                .containsExactlyInAnyOrderElementsOf(
                        Arrays.stream(ReadinessCode.values()).map(Enum::name).toList());
        for (String response : List.of("Readiness", "ProblemLanguageReadiness")) {
            var checks = definitions.at("/" + response + "/properties/checks");
            assertThat(checks.required("minItems").intValue()).isEqualTo(codes.size());
            assertThat(checks.required("maxItems").intValue()).isEqualTo(codes.size());
        }
    }

    @Test
    void singleAttemptCeilingMatchesSubmissionProfile() throws Exception {
        JsonNode schema = json.readTree(Files.readString(Path.of("../../../contracts/execution-profile.schema.json")));
        assertThat(schema.at("/properties/executionBudgetNs/maximum").longValue())
                .isEqualTo(FormalProperties.MAX_EXECUTION_BUDGET.toNanos());
    }

    @Test
    void publicReadinessOmitsTheAdminProfileAndItsDerivation() {
        var limits = new ResolvedLanguageLimits(
                "private-calibration", 1, 1, null, "BASE", null, java.time.LocalDateTime.now());
        var checks = Arrays.stream(ReadinessCode.values())
                .map(code -> new JudgingDtos.ReadinessCheck(code, true, "ready"))
                .toList();
        var batch = new JudgingDtos.AdminReadinessBatch(List.of(
                new JudgingDtos.AdminLanguageReadiness("cpp", new JudgingDtos.Readiness(true, checks, limits))));
        var view = batch.publicView();
        assertThat(view.languages().getFirst().consistent()).isTrue();
        assertThat(json.valueToTree(view).requiredAt("/languages/0").propertyNames())
                .containsExactlyInAnyOrder("languageId", "ready", "checks");
        assertThat(json.writeValueAsString(view))
                .doesNotContain("private-calibration", "calibratedAt", "limitDerivation");
        assertThat(batch.languages().getFirst().readiness().executionProfile()).isSameAs(limits);
    }

    @Test
    void calibrationDtosHaveExactlyTheContractFields() throws Exception {
        JsonNode definitions = json.readTree(Files.readString(Path.of("../../../contracts/calibration.schema.json")))
                .get("definitions");

        assertThat(components(JudgingDtos.ProblemReadinessRequest.class))
                .isEqualTo(properties(definitions, "ProblemReadinessRequest"));
        assertThat(components(JudgingDtos.PrepareLimitsRequest.class))
                .isEqualTo(properties(definitions, "PrepareLimitsRequest"));
        var prepared = JsonMapper.builder()
                .build()
                .treeToValue(
                        definitions.get("PrepareLimitsRequest").get("examples").get(0),
                        JudgingDtos.PrepareLimitsRequest.class);
        assertThat(prepared.languageIds()).containsExactly("cpp", "c");
        assertThat(prepared.testcaseCount()).isEqualTo(2);
        assertThat(prepared.previousLimitSetId()).isNull();
        assertThat(components(JudgingDtos.CalibrationRequest.class))
                .isEqualTo(properties(definitions, "CalibrationRequest"));
        assertThat(components(JudgingDtos.Calibration.class)).isEqualTo(properties(definitions, "Calibration"));
        assertThat(components(JudgingDtos.OverrideRemoval.class)).isEqualTo(properties(definitions, "OverrideRemoval"));
        assertThat(components(JudgingDtos.SetProblemLimitsRequest.class))
                .isEqualTo(properties(definitions, "SetProblemLimitsRequest"));
        assertThat(components(JudgingDtos.BenchmarkSummary.class))
                .isEqualTo(properties(definitions, "BenchmarkSummary"));
        assertThat(components(JudgingDtos.Readiness.class)).isEqualTo(properties(definitions, "Readiness"));
        assertThat(components(JudgingDtos.ReadinessCheck.class)).isEqualTo(properties(definitions, "ReadinessCheck"));
        assertThat(components(ResolvedLanguageLimits.class)).isEqualTo(properties(definitions, "ExecutionProfile"));
        assertThat(components(JudgingDtos.LanguageLimits.class)).isEqualTo(properties(definitions, "LanguageLimits"));
        assertThat(components(JudgingDtos.PreviousLanguageLimits.class))
                .isEqualTo(properties(definitions, "PreviousLanguageLimits"));
        assertThat(components(JudgingDtos.LanguageLimitsList.class))
                .isEqualTo(properties(definitions, "LanguageLimitsList"));

        // 推导依据与参数快照定义在 execution-profile.schema.json，judge-input 与 calibration 都引用它
        JsonNode profileDefinitions = JsonMapper.builder()
                .build()
                .readTree(Files.readString(Path.of("../../../contracts/execution-profile.schema.json")))
                .get("definitions");
        assertThat(components(ResolvedLanguageLimits.Derivation.class))
                .isEqualTo(properties(profileDefinitions, "LimitDerivation"));
        assertThat(components(ResolvedLanguageLimits.ModelSnapshot.class))
                .isEqualTo(properties(profileDefinitions, "LimitModel"));
    }

    private static Set<String> components(Class<? extends Record> type) {
        return Arrays.stream(type.getRecordComponents())
                .map(RecordComponent::getName)
                .collect(Collectors.toSet());
    }

    private static Set<String> properties(JsonNode definitions, String name) {
        return definitions.get(name).get("properties").propertyNames().stream().collect(Collectors.toSet());
    }
}
