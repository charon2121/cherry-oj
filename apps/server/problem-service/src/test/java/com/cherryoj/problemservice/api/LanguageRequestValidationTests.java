package com.cherryoj.problemservice.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Difficulty;
import jakarta.validation.Validation;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class LanguageRequestValidationTests {

    @Test
    void everyRegisteredLanguageCanReachCreationAndCalibration() throws Exception {
        var catalog =
                JsonMapper.builder().build().readTree(Files.readString(Path.of("../../../contracts/languages.json")));
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            for (String languageId : catalog.get("languages").propertyNames()) {
                assertThat(validator.validate(create(languageId)))
                        .as(languageId)
                        .isEmpty();
                assertThat(validator.validate(calibrate(languageId)))
                        .as(languageId)
                        .isEmpty();
            }
        }
    }

    @Test
    void malformedLanguageIdsAreRejectedAtTheServiceBoundary() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            for (String languageId : List.of("", "C", "../c", "c/../cpp", "c\n", "a".repeat(33))) {
                assertThat(validator.validate(create(languageId)))
                        .as(languageId)
                        .anyMatch(violation ->
                                violation.getPropertyPath().toString().equals("languageId"));
                assertThat(validator.validate(calibrate(languageId)))
                        .as(languageId)
                        .anyMatch(violation ->
                                violation.getPropertyPath().toString().equals("languageId"));
            }
        }
    }

    @Test
    void titleLimitCountsSupplementaryCodePointsOnce() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            var request = new AdminProblemDtos.CreateProblemRequest(
                    "a-plus-b", "🍒".repeat(512), Difficulty.EASY, CodeMode.ACM, "cpp");
            assertThat(validator.validate(request)).isEmpty();
            var invalid = new AdminProblemDtos.CreateProblemRequest(
                    "a-plus-b", request.title() + "a", Difficulty.EASY, CodeMode.ACM, "cpp");
            assertThat(validator.validate(invalid))
                    .anyMatch(v -> v.getPropertyPath().toString().equals("title"));
        }
    }

    @Test
    void samplesAndStarterCodeCountUnicodeCodePoints() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            var text = "a".repeat(1_048_575) + "🍒";
            assertThat(validator.validate(new AdminProblemDtos.SampleInput(1, text, text, text)))
                    .isEmpty();
            assertThat(validator.validate(new AdminProblemDtos.SampleInput(1, text + "a", "", null)))
                    .hasSize(1);
            assertThat(validator.validate(new AdminProblemDtos.ProblemLanguageInput("cpp", text, null)))
                    .isEmpty();
            assertThat(validator.validate(new AdminProblemDtos.ProblemLanguageInput("cpp", text + "a", null)))
                    .hasSize(1);
        }
    }

    @Test
    void onlyMissingCalibrationKindDefaultsToBase() throws Exception {
        var json = JsonMapper.builder().build();
        var request = LimitRequests.CalibrateProblemRequest.class;
        String body = """
                {"languageId":"c","cpuNs":1,"memoryBytes":1,"clockNs":null,"referenceSource":"reference"}
                """;
        assertThat(json.readValue(body, request).kind()).isEqualTo("BASE");
        String withKind = body.replace("}", ",\"kind\":%s}");
        assertThat(json.readValue(withKind.formatted("\"OVERRIDE\""), request).kind())
                .isEqualTo("OVERRIDE");
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            for (String invalid : List.of("null", "1", "false", "{}", "\"OTHER\"")) {
                var value = json.readValue(withKind.formatted(invalid), request);
                assertThat(factory.getValidator().validate(value))
                        .anyMatch(violation ->
                                violation.getPropertyPath().toString().equals("kind"));
            }
        }
    }

    @Test
    void replacementRequiresAVersionAndRejectsNullLanguageEntries() throws Exception {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            var withoutVersion = new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                    null, List.of(new AdminProblemDtos.ProblemLanguageInput("c", "", null)));
            assertThat(validator.validate(withoutVersion))
                    .anyMatch(
                            violation -> violation.getPropertyPath().toString().equals("rowVersion"));
            var nullEntry = new AdminProblemDtos.ReplaceProblemLanguagesRequest(
                    0L, java.util.Arrays.asList((AdminProblemDtos.ProblemLanguageInput) null));
            assertThat(validator.validate(nullEntry))
                    .anyMatch(
                            violation -> violation.getPropertyPath().toString().startsWith("allowedLanguages"));
        }
        var json = JsonMapper.builder().build();
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> json.readValue(
                        "{\"id\":\"c\",\"starterCode\":\"\"}", AdminProblemDtos.ProblemLanguageInput.class))
                .isInstanceOf(RuntimeException.class);
        assertThat(json.readValue(
                                "{\"id\":\"c\",\"starterCode\":\"\",\"judgeTemplate\":null}",
                                AdminProblemDtos.ProblemLanguageInput.class)
                        .judgeTemplate())
                .isNull();
    }

    private static AdminProblemDtos.CreateProblemRequest create(String languageId) {
        return new AdminProblemDtos.CreateProblemRequest("a-plus-b", "A+B", Difficulty.EASY, CodeMode.ACM, languageId);
    }

    private static LimitRequests.CalibrateProblemRequest calibrate(String languageId) {
        return new LimitRequests.CalibrateProblemRequest(languageId, 1_000_000L, 64_000_000L, null, "reference");
    }
}
