package com.cherryoj.contract.judging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import com.cherryoj.contract.JudgeVerdict;
import java.lang.reflect.RecordComponent;
import org.junit.jupiter.api.Test;

class FormalResultContractTests {
    @Test
    void deliveryOnlyCarriesThePublicSummary() {
        assertThat(FormalResult.class.getRecordComponents())
                .extracting(RecordComponent::getName)
                .containsExactly(
                        "verdict",
                        "cpuNs",
                        "memoryBytes",
                        "passedTestcaseCount",
                        "executedTestcaseCount",
                        "testcaseCount",
                        "message");
        assertThatIllegalArgumentException().isThrownBy(() -> JudgeVerdict.valueOf("RAN"));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(null, null, null, null, null, null, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.WA, null, null, 1, 3, 3, "hidden output"));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.CE, null, null, null, null, null, "x".repeat(8193)));
        assertThat(new FormalResult(JudgeVerdict.CE, null, null, null, null, null, "private").toString())
                .doesNotContain("private");
    }

    @Test
    void invalidCountsOrUsageNeverReachSubmissionStorage() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.AC, null, null, 1, 3, 3, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.CE, null, null, 1, 3, 3, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.WA, null, null, 3, 3, 3, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.WA, null, null, 1, null, 3, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.WA, null, null, -1, 2, 3, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.WA, null, null, 0, 2, 1, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.WA, null, null, 0, 2, 1001, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.AC, -1L, null, null, null, null, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new FormalResult(JudgeVerdict.AC, null, -1L, null, null, null, null));
    }
}
