package com.cherryoj.contract;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class JudgeVerdictTests {
    @Test
    void formalAndProgramResultsHaveDifferentBoundaries() {
        for (JudgeVerdict verdict : JudgeVerdict.values()) {
            String name = verdict.name();
            assertThat(JudgeVerdict.isFormal(name)).isTrue();
            assertThat(JudgeVerdict.isProgram(name)).isEqualTo(verdict != JudgeVerdict.SE);
            assertThat(JudgeVerdict.testcaseSeverity(name) >= 0)
                    .isEqualTo(verdict != JudgeVerdict.SE && verdict != JudgeVerdict.CE);
        }
        for (String invalid : new String[] {null, "", "RAN", "FUTURE"}) {
            assertThat(JudgeVerdict.isFormal(invalid)).isFalse();
            assertThat(JudgeVerdict.testcaseSeverity(invalid)).isNegative();
        }
        assertThat(JudgeVerdict.testcaseSeverity("WA")).isGreaterThan(JudgeVerdict.testcaseSeverity("PE"));
    }
}
