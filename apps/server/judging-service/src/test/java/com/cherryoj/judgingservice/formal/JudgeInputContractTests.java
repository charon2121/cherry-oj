package com.cherryoj.judgingservice.formal;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class JudgeInputContractTests {
    @Test
    void readsBothFrozenSourceFilesFromTheExistingCorePayload() throws Exception {
        var json = JsonMapper.builder().build();
        JsonNode example = json.readTree(Files.readString(Path.of("../../../contracts/judge-input.schema.json")))
                .path("examples")
                .get(1);

        JudgeInput judgeInput = json.treeToValue(example, JudgeInput.class);

        var formal = json.readTree(Files.readString(Path.of("../../../contracts/judge-input.schema.json")))
                .get("examples")
                .get(0);
        assertThat(json.treeToValue(formal, JudgeInput.class).testDataDigest())
                .isEqualTo(formal.get("testDataDigest").asString());
        assertThat(judgeInput.testDataDigest()).isNull();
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
