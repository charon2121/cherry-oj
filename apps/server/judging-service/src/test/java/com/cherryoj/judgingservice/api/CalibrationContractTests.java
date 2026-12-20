package com.cherryoj.judgingservice.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.judgingservice.limits.ResolvedLanguageLimits;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** problem-service 与 judging-service 各有一份标定 DTO：两份都以 contracts/calibration.schema.json 为准。 */
class CalibrationContractTests {

    @Test
    void calibrationDtosHaveExactlyTheContractFields() throws Exception {
        JsonNode definitions = JsonMapper.builder()
                .build()
                .readTree(Files.readString(Path.of("../../../contracts/calibration.schema.json")))
                .get("definitions");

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
