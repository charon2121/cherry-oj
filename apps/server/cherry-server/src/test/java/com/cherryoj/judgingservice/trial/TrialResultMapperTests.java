package com.cherryoj.judgingservice.trial;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cherryoj.judgingservice.api.JudgingApiException;
import com.cherryoj.judgingservice.trial.CustomRunDtos.EffectiveLimits;
import com.cherryoj.judgingservice.trial.CustomRunDtos.Output;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;

class TrialResultMapperTests {
    private static final EffectiveLimits LIMITS = new EffectiveLimits(1000, 2048, 3000);

    @ParameterizedTest
    @ValueSource(strings = {"AC", "WA", "PE", "SE", "UNKNOWN"})
    void aRunWithoutAnAnswerCannotReturnAComparisonOrUnknownVerdict(String verdict) {
        var tree = new ObjectMapper().readTree("""
                {"verdict":"%1$s","testcaseResults":[{"idx":1,"verdict":"%1$s",
                  "output":{"excerpt":"","bytes":0},"stderr":{"excerpt":"","bytes":0}}]}
                """.formatted(verdict));
        assertThatThrownBy(() -> TrialResultMapper.fromJudge(tree, LIMITS, null, null))
                .isInstanceOf(JudgingApiException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "/testcaseResults/0", "/testcaseResults/0/output", "/testcaseResults/0/stderr"})
    void refusesUndeclaredFieldsEvenWhenVerdictIsValid(String path) {
        var tree = new ObjectMapper().readTree("""
                {"verdict":"RAN","testcaseResults":[{"idx":1,"verdict":"RAN",
                  "output":{"excerpt":"","bytes":0},"stderr":{"excerpt":"","bytes":0}}]}
                """);
        ((tools.jackson.databind.node.ObjectNode) tree.at(path)).put("unexpected", true);
        assertThatThrownBy(() -> TrialResultMapper.fromJudge(tree, LIMITS, null, null))
                .isInstanceOf(JudgingApiException.class);
    }

    @Test
    void preservesTheRawByteCountsWhenTheJudgeStoppedAtAnInvalidByte() {
        // 对应 Go TestTrialOutputPreservesRawByteCountsAcrossJSON。标准输出首字节非法，错误流保留合法替代字符。
        var result = TrialResultMapper.fromJudge(new ObjectMapper().readTree("""
                        {"verdict":"RAN","testcaseResults":[{"idx":1,"verdict":"RAN",
                          "output":{"excerpt":"","bytes":1,"truncated":true},
                          "stderr":{"excerpt":"好\uFFFD","bytes":11,"truncated":true}}]}
                        """), LIMITS, null, null);
        assertThat(result.status()).isEqualTo("COMPLETED");
        assertThat(result.stdout()).isEqualTo(new Output("", 1, true));
        assertThat(result.stderr()).isEqualTo(new Output("好\uFFFD", 11, true));
    }

    @Test
    void aReplacementCharacterCannotFitInOneByte() {
        var invalid = new ObjectMapper().readTree("""
                {"verdict":"RAN","testcaseResults":[{"idx":1,"verdict":"RAN",
                  "output":{"excerpt":"\uFFFD","bytes":1,"truncated":true},
                  "stderr":{"excerpt":"","bytes":0}}]}
                """);
        assertThatThrownBy(() -> TrialResultMapper.fromJudge(invalid, LIMITS, null, null))
                .isInstanceOf(JudgingApiException.class);
    }

    @Test
    void clippingALongValidStreamMarksOnlyThatStreamAsTruncated() {
        String prefix = "a".repeat(16383);
        var tree = new ObjectMapper().readTree("""
                {"verdict":"RAN","testcaseResults":[{"idx":1,"verdict":"RAN",
                  "output":{"excerpt":"%s🌸","bytes":16387},
                  "stderr":{"excerpt":"","bytes":0}}]}
                """.formatted(prefix));
        var result = TrialResultMapper.fromJudge(tree, LIMITS, null, null);
        assertThat(result.stdout()).isEqualTo(new Output(prefix, 16387, true));
        assertThat(result.stderr()).isEqualTo(new Output("", 0, false));
    }

    @Test
    void stderrIsMeasuredBeforeRewritingAndBoundedAgainAfterwards() {
        var mapped = coreError("solution.cpp:1\n", 15);
        assertThat(mapped).isEqualTo(new Output("[预置代码]:1\n", 15, false));
        assertThatThrownBy(() -> coreError("solution.cpp:1\n", 14)).isInstanceOf(JudgingApiException.class);

        String raw = "solution.cpp:1\n".repeat(1000);
        var clipped = coreError(raw, raw.length());
        assertThat(clipped.capturedBytes()).isEqualTo(raw.length());
        assertThat(clipped.truncated()).isTrue();
        assertThat(clipped.text()).isEqualTo("[预置代码]:1\n".repeat(963) + "[预置代码");
    }

    private static Output coreError(String stderr, int bytes) {
        var json = new ObjectMapper();
        var tree = json.readTree("""
                {"verdict":"RE","testcaseResults":[{"idx":1,"verdict":"RE",
                  "output":{"excerpt":"","bytes":0},
                  "stderr":{"excerpt":%s,"bytes":%d}}]}
                """.formatted(json.writeValueAsString(stderr), bytes));
        return TrialResultMapper.fromJudge(tree, LIMITS, "solution.cpp", 1).stderr();
    }
}
