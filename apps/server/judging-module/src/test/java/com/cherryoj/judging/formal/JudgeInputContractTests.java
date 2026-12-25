package com.cherryoj.judging.formal;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.contract.judging.JudgeInput;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class JudgeInputContractTests {
    @Test
    void readsTheFrozenDigestAndBothCoreSourceFiles() throws Exception {
        var json = JsonMapper.builder().build();
        JsonNode schema = json.readTree(Files.readString(Path.of("../../../contracts/judge-input.schema.json")));
        var acm = schema.get("examples").get(0);
        assertThat(json.treeToValue(acm, JudgeInput.class).testDataDigest())
                .isEqualTo(acm.get("testDataDigest").asString());
        var example = schema.get("examples").get(1);
        var judgeInput = json.treeToValue(example, JudgeInput.class);
        assertThat(judgeInput.testDataDigest())
                .isEqualTo(example.get("testDataDigest").asString());
        assertThat(judgeInput.completeSource())
                .isEqualTo(example.path("completeSource").asString());
        assertThat(judgeInput.sourceSha256())
                .isEqualTo(example.path("sourceSha256").asString());
        assertThat(judgeInput.solutionSource())
                .isEqualTo(example.path("solutionSource").asString());
        assertThat(judgeInput.solutionSha256())
                .isEqualTo(example.path("solutionSha256").asString());
        assertThat(judgeInput.solutionPrefixLineCount()).isEqualTo(2);
        assertThat(judgeInput.effectiveLimits().clockNs()).isNull();
    }
}
