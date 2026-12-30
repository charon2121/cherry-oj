package com.cherryoj.judging.trial;

import static com.cherryoj.contract.States.VerificationKind.*;
import static com.cherryoj.contract.States.VerificationVerdict.*;
import static org.assertj.core.api.Assertions.*;

import com.cherryoj.contract.judging.VerificationTrial;
import com.cherryoj.judging.api.JudgingApiException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

class VerificationTrialsTests {
    final JsonMapper json = JsonMapper.builder().build();
    final VerificationTrial pair = new VerificationTrial("test", "树\n", "满 🌟");

    @Test
    void byteFramingIsUnambiguousEvenWithUtf8OrAnEmptyAnswer() {
        assertThat(VerificationTrials.trial(CUSTOM, pair).input()).isEqualTo("4 8\n树\n满 🌟");
        assertThat(VerificationTrials.trial(INPUT, pair).expected()).isNull();
        assertThat(VerificationTrials.trial(ORACLE, new VerificationTrial("empty", "", ""))
                        .expected())
                .isEmpty();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"excerpt\":\"OK\",\"bytes\":5,\"truncated\":true}",
                "{\"excerpt\":\"OK\",\"bytes\":3}",
                "{\"excerpt\":\"OK\\nFAIL\",\"bytes\":7}",
                "{\"excerpt\":\"OKAY\",\"bytes\":4}",
                "{\"excerpt\":\"\",\"bytes\":0}"
            })
    void invalidOrIncompleteResponsesCannotPass(String output) {
        var reply = json.readTree("""
            {"verdict":"RAN","testcaseResults":[{"idx":1,"verdict":"RAN","output":%s}]}
            """.formatted(output));
        assertThat(VerificationTrials.read(INPUT, List.of(pair), reply)
                        .getFirst()
                        .verdict())
                .isEqualTo(PROTOCOL_ERROR);
    }

    @Test
    void partialOrBrokenReceiptsDoNotHideAnUnconfirmedCase() {
        var reply = json.readTree("""
            {"verdict":"TLE","testcaseResults":[{"idx":1,"verdict":"TLE"}]}
            """);
        assertThat(VerificationTrials.read(ORACLE, List.of(pair, pair), reply))
                .extracting("verdict")
                .containsExactly(TIMEOUT, NODE_ERROR);
        var invalid = json.readTree("""
            {"verdict":"AC","testcaseResults":[{"idx":1,"verdict":"TLE"}]}
            """);
        assertThatThrownBy(() -> VerificationTrials.read(ORACLE, List.of(pair), invalid))
                .isInstanceOf(JudgingApiException.class);
        assertThatThrownBy(() -> VerificationTrials.read(
                        ORACLE, List.of(pair), json.createObjectNode().put("verdict", "SE")))
                .isInstanceOf(JudgingApiException.class);
    }

    @Test
    void compilationIsNotARejectedTestOrAValidOracle() {
        var reply = json.readTree("""
            {"verdict":"CE","message":"Main.cpp:8: error"}
            """);
        assertThat(VerificationTrials.read(CUSTOM, List.of(pair), reply)
                        .getFirst()
                        .verdict())
                .isEqualTo(COMPILE_ERROR);
    }
}
