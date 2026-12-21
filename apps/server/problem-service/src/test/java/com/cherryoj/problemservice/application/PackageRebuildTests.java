package com.cherryoj.problemservice.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.cherryoj.contract.States.ComparisonStatus;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.storage.TestDataMetadata;
import com.cherryoj.problemservice.storage.TestDataMetadata.FileEntry;
import com.cherryoj.problemservice.storage.TestDataMetadata.TestcaseEntry;
import com.cherryoj.problemservice.storage.TestDataStore.Info;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class PackageRebuildTests {
    private final ObjectMapper json = new ObjectMapper();
    private final AuthoringInput inputs = new AuthoringInput(mock(AdminProblemMapper.class), json);

    @Test
    void freezesOnlyRawMaterialsWithSourcePrefixAndDeclaredCaseOrder() {
        var materials = example();
        var runner = PackageBuildInput.runner(materials, inputs, json);
        assertThat(runner.path("languages")
                        .get(0)
                        .path("reference")
                        .path("solutionSource")
                        .asString())
                .isEqualTo("source-site prefix\nreference");
        assertThat(runner.path("cases").get(0).path("name").asString()).isEqualTo("sample");
        assertThat(runner.path("cases").get(1).path("name").asString()).isEqualTo("negative");
        assertThat(runner.path("cases").get(0).path("expectedOutput").asString())
                .isEqualTo("5\r\n");
        assertThat(runner.toString()).doesNotContain("private-existing-answer", "sourceName", "sampleOrdinal");
        assertThat(materials.path("authoring").path("languages").get(0).has("solutionPrefix"))
                .isTrue();
    }

    @Test
    void unsupportedCaseAndIncompleteMaterialsExplainWhyRebuildIsBlocked() {
        var materials = example();
        var config = (ObjectNode) materials.at("/authoring/languages/0");
        config.putNull("solutionPrefix");
        config.putNull("limits");
        ((ObjectNode) materials.at("/authoring/cases/1")).put("name", "2");
        var issues = PackageBuildInput.warnings(materials.get("problem"), materials.get("authoring"));
        assertThat(issues)
                .anyMatch(s -> s.contains("测试点名"))
                .anyMatch(s -> s.contains("前缀"))
                .anyMatch(s -> s.contains("预算"))
                .anyMatch(s -> s.contains("见证点"));
        assertThatThrownBy(() -> PackageBuildInput.runner(materials, inputs, json))
                .isInstanceOf(ProblemApiException.class);
    }

    @Test
    void reportsIndependentOrderInputOutputAddAndRemoveDifferences() {
        Info baseline = info(entry("a", "1", "2"), entry("b", "3", "4"), entry("d", "5", "6"));
        Info candidate = info(entry("b", "7", "4"), entry("a", "1", "8"), entry("c", "9", "0"));
        var diff = PackageComparison.between(baseline, candidate);
        assertThat(diff.status()).isEqualTo(ComparisonStatus.DIFFERENT);
        assertThat(diff.expectedDigest()).isEqualTo(baseline.digest());
        assertThat(diff.actualDigest()).isEqualTo(candidate.digest());
        assertThat(diff.changes())
                .containsExactly(
                        new PackageComparison.Change("b", 2, 1, true, false),
                        new PackageComparison.Change("a", 1, 2, false, true),
                        new PackageComparison.Change("c", null, 3, false, false),
                        new PackageComparison.Change("d", 3, null, false, false));
        assertThat(PackageComparison.between(null, candidate).status()).isEqualTo(ComparisonStatus.NO_BASELINE);
        assertThat(PackageComparison.between(candidate, candidate).status()).isEqualTo(ComparisonStatus.MATCH);
    }

    private ObjectNode example() {
        return (ObjectNode) json.readTree("""
                {"problem":{"codeMode":"CORE","samples":[{"ordinal":1,"input":"2 3\\r\\n","output":"5\\r\\n"}],
                    "languages":[{"id":"cpp","allowed":true,"starterCode":"starter","judgeTemplate":"driver","referenceSource":"reference"}]},
                 "authoring":{"generatorSource":"generator","validatorSource":"validator","oracleSource":"independent","answerLanguageId":"cpp",
                    "cases":[{"name":"sample","generatorInput":"recipe","oracle":true,"sampleOrdinal":1},{"name":"negative","generatorInput":"","oracle":true}],
                    "languages":[{"languageId":"cpp","solutionPrefix":"source-site prefix\\n","limits":{"cpuNs":100,"clockNs":100,"memoryBytes":100},
                        "wrongSolutions":[{"source":"wrong","witnessCaseName":"negative"}]}]},
                 "testData":{"testcases":[{"name":"sample","input":"","output":"private-existing-answer"}]}}
                """);
    }

    private Info info(TestcaseEntry... entries) {
        var list = List.of(entries);
        return new Info(TestDataMetadata.digestOf(list), list.size(), 0, 0, list);
    }

    private TestcaseEntry entry(String name, String input, String output) {
        return new TestcaseEntry(name, new FileEntry(1, input.repeat(64)), new FileEntry(1, output.repeat(64)));
    }
}
