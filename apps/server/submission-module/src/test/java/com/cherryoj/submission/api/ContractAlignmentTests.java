package com.cherryoj.submission.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.JudgeInput;
import com.cherryoj.contract.judging.ProblemJudgeSnapshot;
import com.cherryoj.id.UuidV7;
import com.cherryoj.submission.application.SubmissionDispatch;
import com.cherryoj.submission.application.SubmissionService;
import com.cherryoj.submission.integration.SubmissionPrerequisites;
import com.cherryoj.submission.persistence.SubmissionRecords;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** 提交模块使用的请求参数和内部判题模型必须与 contracts/ 中的字段一一对应。 */
class ContractAlignmentTests {

    @Test
    void historyQueryHasExactlyThePublicQueryParameters() throws Exception {
        JsonNode parameters = schema("web-api.openapi.json")
                .get("paths")
                .get("/api/submissions")
                .get("get")
                .get("parameters");
        var names = new HashSet<String>();
        for (JsonNode parameter : parameters) {
            if ("query".equals(parameter.get("in").asString()))
                names.add(parameter.get("name").asString());
        }
        assertThat(components(SubmissionDtos.HistoryQuery.class)).isEqualTo(names);
    }

    @Test
    void judgingModelsHaveExactlyTheContractFields() throws Exception {
        assertThat(components(JudgeInput.class)).isEqualTo(properties("judge-input.schema.json"));
        assertThat(components(ProblemJudgeSnapshot.class)).isEqualTo(properties("problem-judge-snapshot.schema.json"));
        assertThat(components(ExecutionProfile.class)).isEqualTo(properties("execution-profile.schema.json"));
    }

    @Test
    void acmAndCoreInputsCarryTheFrozenDigest() throws Exception {
        JsonNode examples = schema("judge-input.schema.json").get("examples");
        var json = JsonMapper.builder().build();
        var core = json.treeToValue(examples.get(1), JudgeInput.class);
        var pinned = json.treeToValue(examples.get(0), JudgeInput.class);
        var profile = json.treeToValue(
                schema("execution-profile.schema.json").get("examples").get(0), ExecutionProfile.class);
        assertThat(pinned.testDataDigest()).matches("[a-f0-9]{64}").isEqualTo(profile.testDataDigest());
        assertThat(core.testDataDigest()).matches("[a-f0-9]{64}");
        assertThat(json.valueToTree(core).path("testDataDigest").stringValue()).isEqualTo(core.testDataDigest());

        assertThat(core.solutionSource()).startsWith("#include <bits/stdc++.h>");
        assertThat(core.solutionPrefixLineCount()).isEqualTo(2);
    }

    @Test
    void incompleteDerivationIsRejectedBeforeFreezingSubmission() throws Exception {
        var json = JsonMapper.shared();
        var example = (ObjectNode) schema("execution-profile.schema.json").requiredAt("/examples/0");
        example.put("limitSource", "DERIVED");
        example.putObject("limitDerivation")
                .put("baseLanguageId", "java")
                .put(
                        "baseCalibrationId",
                        example.required("languageCalibrationId").asString());
        var profile = json.treeToValue(example, ExecutionProfile.class);
        var snapshot = new ProblemJudgeSnapshot(profile.problemId(), "A+B", profile.languageId(), "ACM", null, null);
        var prerequisites = mock(SubmissionPrerequisites.class);
        when(prerequisites.resolveProblemJudgeSnapshot(snapshot.problemId(), snapshot.languageId()))
                .thenReturn(snapshot);
        when(prerequisites.resolveExecutionProfile(snapshot)).thenReturn(profile);
        var transactions = mock(PlatformTransactionManager.class);
        var dispatch = mock(SubmissionDispatch.class);
        var service = new SubmissionService(
                mock(UuidV7.class),
                mock(SubmissionRecords.class),
                prerequisites,
                json,
                transactions,
                true,
                true,
                dispatch);
        var request = new SubmissionDtos.Create(
                UUID.fromString(snapshot.problemId()), snapshot.languageId(), "int main() {}");
        assertThatThrownBy(() -> service.create(
                        "0198cafe-0000-7000-8000-000000000003", "0198cafe-0000-7000-8000-000000000001", request))
                .isInstanceOfSatisfying(
                        SubmissionException.class,
                        error -> assertThat(error.code()).isEqualTo("INVALID_JUDGE_SNAPSHOT"));
        verifyNoInteractions(transactions, dispatch);
    }

    @Test
    void executionBudgetIsRequiredAndCannotBeCoerced() throws Exception {
        var json = JsonMapper.builder().build();
        var schema = schema("execution-profile.schema.json");
        assertThat(schema.path("required").toString()).contains("\"executionBudgetNs\"");
        assertThat(schema.at("/properties/executionBudgetNs/maximum").longValue())
                .isEqualTo(ExecutionProfile.MAX_EXECUTION_BUDGET_NS);
        var example = (ObjectNode) schema.at("/examples/0");
        var missing = example.deepCopy();
        missing.remove("limitDerivation");
        assertThatThrownBy(() -> json.treeToValue(missing, ExecutionProfile.class))
                .hasMessageContaining("limitDerivation");
        example.remove("executionBudgetNs");
        assertThatThrownBy(() -> json.treeToValue(example, ExecutionProfile.class))
                .isInstanceOf(tools.jackson.core.JacksonException.class);
        for (String bad : new String[] {"1.2", "\"100\"", "9223372036854775808"}) {
            example.set("executionBudgetNs", json.readTree(bad));
            assertThatThrownBy(() -> json.treeToValue(example, ExecutionProfile.class))
                    .hasMessageContaining("executionBudgetNs");
        }
    }

    @Test
    void aNumberCannotSupplyAnExecutionProfileDigest() throws Exception {
        var json = JsonMapper.builder().build();
        var example = schema("execution-profile.schema.json").path("examples").get(0);
        var profile = (ObjectNode) example;
        profile.set("testDataDigest", json.readTree("1".repeat(64)));
        assertThat(json.treeToValue(profile, ExecutionProfile.class).testDataDigest())
                .isNull();
    }

    private static Set<String> components(Class<? extends Record> type) {
        return Arrays.stream(type.getRecordComponents())
                .map(RecordComponent::getName)
                .collect(Collectors.toSet());
    }

    private static Set<String> properties(String name) throws Exception {
        return schema(name).get("properties").propertyNames().stream().collect(Collectors.toSet());
    }

    private static JsonNode schema(String name) throws Exception {
        return JsonMapper.builder()
                .build()
                .readTree(Files.readString(Path.of("../../../contracts").resolve(name)));
    }
}
