package com.cherryoj.problemservice.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.contract.States.ApplyMode;
import com.cherryoj.contract.States.ReadinessCode;
import com.cherryoj.problemservice.application.AuthoringService;
import com.cherryoj.problemservice.application.ProblemJudgeSnapshotService;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import com.cherryoj.problemservice.storage.TestDataStore.EditedCase;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** contracts/ 是跨服务字段的唯一真源：schema 里的示例必须能落进这里的 DTO，字段名不能各写各的。 */
class ContractAlignmentTests {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void authoringAdvertisesOnlyConfiguredFeaturesAndReturnsTheAppliedDigestWhenAvailable() throws Exception {
        var schemas = schema("web-api.openapi.json").get("components").get("schemas");
        var list = schemas.get("ProblemAuthoringJobList");
        var detail = schemas.get("ProblemAuthoringJobDetail");
        var capabilities = list.at("/properties/capabilities");
        assertThat(components(AuthoringService.JobList.class)).isEqualTo(fieldNames(list.get("properties")));
        assertThat(components(AuthoringService.Capabilities.class))
                .isEqualTo(fieldNames(capabilities.get("properties")))
                .isEqualTo(required(capabilities));
        assertThat(components(AuthoringService.JobDetail.class)).isEqualTo(fieldNames(detail.get("properties")));
        assertThat(required(list)).doesNotContain("capabilities");
        assertThat(required(detail)).doesNotContain("appliedTestDataDigest");
        assertThat(schemas.at("/ProblemAuthoringApplyRequest/properties/mode/enum")
                        .valueStream()
                        .map(JsonNode::asString)
                        .collect(Collectors.toSet()))
                .isEqualTo(Arrays.stream(ApplyMode.values()).map(Enum::name).collect(Collectors.toSet()));
    }

    @Test
    void problemTestDataExampleDecodesIntoTheDto() throws Exception {
        JsonNode schema = schema("problem-test-data.schema.json");

        var decoded = JSON.treeToValue(schema.get("examples").get(0), TestDataDtos.ProblemTestData.class);

        assertThat(decoded.location()).startsWith("/");
        assertThat(decoded.digest()).matches("[a-f0-9]{64}");
        assertThat(decoded.testcaseCount()).isEqualTo(2);
        assertThat(decoded.totalBytes()).isEqualTo(16);
        assertThat(fieldNames(schema.get("properties"))).isEqualTo(components(TestDataDtos.ProblemTestData.class));
        assertThat(decoded.limitSetId()).matches(AdminProblemDtos.UUID_PATTERN);
        assertThat(required(schema))
                .containsExactlyInAnyOrder("location", "digest", "testcaseCount", "totalBytes", "maxTestcaseIoBytes");
        var prepare = schema("calibration.schema.json").at("/definitions/PrepareLimitsRequest");
        assertThat(components(JudgingDtos.PrepareLimitsRequest.class)).isEqualTo(fieldNames(prepare.get("properties")));
        var request = JSON.treeToValue(prepare.at("/examples/0"), JudgingDtos.PrepareLimitsRequest.class);
        assertThat(request.previousLimitSetId()).isNull();
        assertThat(request.testcaseCount()).isEqualTo(2);
        assertThat(request.maxTestcaseIoBytes()).isEqualTo(9);
        assertThat(JSON.valueToTree(request).has("previousLimitSetId")).isFalse();
    }

    @Test
    void problemJudgeSnapshotHasExactlyTheContractFieldsAndNoVersionOrAddress() throws Exception {
        JsonNode schema = schema("problem-judge-snapshot.schema.json");

        Set<String> contract = fieldNames(schema.get("properties"));
        Set<String> dto = components(ProblemJudgeSnapshotService.ProblemJudgeSnapshot.class);

        assertThat(dto).isEqualTo(contract);
        assertThat(contract).noneMatch(name -> name.contains("ersion") || name.startsWith("testData"));
    }

    @Test
    void testDataEditorKeepsEmptyTextSeparateFromAnOmittedSourceFile() throws Exception {
        var schemas = schema("web-api.openapi.json").get("components").get("schemas");
        assertThat(components(TestDataDtos.EditTestDataRequest.class))
                .isEqualTo(fieldNames(schemas.get("EditTestDataRequest").get("properties")));
        assertThat(components(EditedCase.class))
                .isEqualTo(fieldNames(schemas.get("EditTestDataTestcase").get("properties")));

        var edit = TestDataDtos.EditTestDataRequest.parse(JSON.readTree("""
                {"baseDigest":null,"testcases":[{"name":"01","input":"","output":""}]}
                """));
        assertThat(edit.baseDigest()).isNull();
        assertThat(edit.testcases()).containsExactly(new EditedCase("01", null, "", ""));
        assertThatThrownBy(() -> TestDataDtos.EditTestDataRequest.parse(JSON.readTree("""
                {"testcases":[{"name":"01","input":"","output":""}]}
                """)))
                .isInstanceOf(ProblemApiException.class);
        assertThatThrownBy(() -> TestDataDtos.EditTestDataRequest.parse(JSON.readTree("""
                {"baseDigest":null,"testcases":[{"name":"01","input":null,"output":""}]}
                """)))
                .isInstanceOf(ProblemApiException.class);
    }

    @Test
    void sampleContractsContainOnlySampleContent() throws Exception {
        var schemas = schema("web-api.openapi.json").get("components").get("schemas");
        var adminSample = schemas.get("AdminProblemSample");
        assertThat(fieldNames(adminSample.get("properties"))).doesNotContain("intentionallyEmpty");
        assertThat(components(AdminProblemDtos.SampleInput.class)).isEqualTo(fieldNames(adminSample.get("properties")));
        assertThat(components(AdminProblemDtos.AdminProblemSample.class))
                .isEqualTo(fieldNames(adminSample.get("properties")));
        assertThat(components(PublicProblemDtos.ProblemSample.class))
                .isEqualTo(fieldNames(schemas.get("ProblemSample").get("properties")))
                .doesNotContain("intentionallyEmpty");
    }

    @Test
    void budgetInputsCarryTheContractTestcaseCountAndOnlyRecognizedReadinessChecks() throws Exception {
        var internal = schema("calibration.schema.json").get("definitions");
        var calibration = internal.get("CalibrationRequest");
        var manual = internal.get("SetProblemLimitsRequest");
        var readiness = internal.get("ProblemReadinessRequest");
        assertThat(components(JudgingDtos.ProblemReadinessRequest.class))
                .isEqualTo(fieldNames(readiness.get("properties")))
                .isEqualTo(required(readiness));
        assertThat(required(calibration)).contains("testcaseCount");
        var data = JSON.treeToValue(
                schema("problem-test-data.schema.json").at("/examples/0"), TestDataDtos.ProblemTestData.class);
        var benchmark = JSON.treeToValue(calibration.at("/examples/0"), JudgingDtos.CalibrationRequest.class);
        var setting = JSON.treeToValue(manual.at("/examples/0"), JudgingDtos.SetProblemLimitsRequest.class);
        var decoded = JSON.treeToValue(readiness.at("/examples/0"), JudgingDtos.ProblemReadinessRequest.class);
        assertThat(benchmark.testDataDigest()).isEqualTo(data.digest());
        assertThat(benchmark.testcaseCount()).isEqualTo(data.testcaseCount());
        assertThat(setting.testDataDigest()).isEqualTo(data.digest());
        assertThat(setting.testcaseCount()).isEqualTo(data.testcaseCount());
        assertThat(setting.maxTestcaseIoBytes()).isEqualTo(data.maxTestcaseIoBytes());
        assertThat(decoded.testDataDigest()).isEqualTo(data.digest());
        assertThat(decoded.testcaseCount()).isEqualTo(data.testcaseCount());
        assertThat(decoded.maxTestcaseIoBytes()).isEqualTo(data.maxTestcaseIoBytes());
        assertThat(decoded.languageIds()).containsExactly("cpp", "java");
        assertThat(internal.at("/ReadinessCheck/properties/code/enum")
                        .valueStream()
                        .map(JsonNode::asString))
                .containsExactlyInAnyOrderElementsOf(
                        Arrays.stream(ReadinessCode.values()).map(Enum::name).toList());
    }

    @Test
    void manualLimitFieldsMatchBothContracts() throws Exception {
        var web = schema("web-api.openapi.json").at("/components/schemas");
        var internal = schema("calibration.schema.json").get("definitions");
        var request = web.get("SetProblemLimitsRequest");
        var forwarded = internal.get("SetProblemLimitsRequest");
        assertThat(components(LimitRequests.CalibrateProblemRequest.class))
                .isEqualTo(fieldNames(web.at("/CalibrateProblemRequest/properties")));
        assertThat(components(LimitRequests.SetProblemLimitsRequest.class))
                .isEqualTo(fieldNames(request.get("properties")))
                .isEqualTo(required(request));
        assertThat(components(JudgingDtos.SetProblemLimitsRequest.class))
                .isEqualTo(fieldNames(forwarded.get("properties")))
                .isEqualTo(required(forwarded));
        assertThat(components(JudgingDtos.LanguageLimits.class))
                .isEqualTo(fieldNames(internal.at("/LanguageLimits/properties")))
                .isEqualTo(fieldNames(web.at("/ProblemLanguageLimits/properties")));
        assertThat(components(JudgingDtos.PreviousLanguageLimits.class))
                .isEqualTo(fieldNames(internal.at("/PreviousLanguageLimits/properties")))
                .isEqualTo(required(web.get("PreviousLanguageLimits")));
    }

    /** problem-service 与 judging-service 各有一份标定 DTO：两份都以 calibration.schema.json 为准。 */
    @Test
    void calibrationDtosHaveExactlyTheContractFields() throws Exception {
        JsonNode definitions = schema("calibration.schema.json").get("definitions");

        assertThat(components(com.cherryoj.problemservice.integration.judging.JudgingDtos.CalibrationRequest.class))
                .isEqualTo(fieldNames(definitions.get("CalibrationRequest").get("properties")));
        assertThat(components(com.cherryoj.problemservice.integration.judging.JudgingDtos.OverrideRemoval.class))
                .isEqualTo(fieldNames(definitions.get("OverrideRemoval").get("properties")));
        assertThat(components(com.cherryoj.problemservice.integration.judging.JudgingDtos.Calibration.class))
                .isEqualTo(fieldNames(definitions.get("Calibration").get("properties")));
        assertThat(components(com.cherryoj.problemservice.integration.judging.JudgingDtos.BenchmarkSummary.class))
                .isEqualTo(fieldNames(definitions.get("BenchmarkSummary").get("properties")));
        assertThat(components(com.cherryoj.problemservice.integration.judging.JudgingDtos.Readiness.class))
                .isEqualTo(fieldNames(definitions.get("Readiness").get("properties")));
        assertThat(components(com.cherryoj.problemservice.integration.judging.JudgingDtos.ReadinessCheck.class))
                .isEqualTo(fieldNames(definitions.get("ReadinessCheck").get("properties")));
        assertThat(components(com.cherryoj.problemservice.integration.judging.JudgingDtos.ResolvedLanguageLimits.class))
                .isEqualTo(fieldNames(definitions.get("ExecutionProfile").get("properties")));
    }

    private static Set<String> components(Class<? extends Record> type) {
        return Arrays.stream(type.getRecordComponents())
                .map(RecordComponent::getName)
                .collect(Collectors.toSet());
    }

    private static Set<String> fieldNames(JsonNode object) {
        return object.propertyNames().stream().collect(Collectors.toSet());
    }

    private static Set<String> required(JsonNode schema) {
        return schema.get("required").valueStream().map(JsonNode::asString).collect(Collectors.toSet());
    }

    private static JsonNode schema(String name) throws Exception {
        return JSON.readTree(Files.readString(Path.of("../../../contracts").resolve(name)));
    }
}
