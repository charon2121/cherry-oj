package com.cherryoj.agent;

import static org.junit.jupiter.api.Assertions.*;

import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.States.VerificationTarget;
import com.cherryoj.contract.judging.VerificationCounts;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class ExampleCoverageTests {
    private static JsonNode cases(String... inputs) {
        var examples = JsonMapper.builder().build().createArrayNode();
        for (String input : inputs) examples.addObject().put("input", input).put("expected", "");
        return examples;
    }

    private static VerificationResult verified(int n) {
        return new VerificationResult(
                "id",
                VerificationKind.ORACLE,
                VerificationTarget.EXAMPLES,
                true,
                false,
                VerificationCounts.finished(n, n, n, 0),
                List.of(),
                null);
    }

    @Test
    void repeatedInputsRetainPositionsOnlyWhenTheWholeBatchMatchesExactly() {
        var first = cases("a", "a", "b\n");
        var complete = ExampleCoverage.project(first, first, verified(3), null);
        assertTrue(complete.passed());
        assertEquals(List.of(1, 2, 3), complete.coverage().originalOrdinals());
        var subset = ExampleCoverage.project(first, cases("a", "b\n"), verified(2), complete);
        assertFalse(subset.passed());
        assertEquals(List.of(0, 3), subset.coverage().originalOrdinals());
        assertTrue(VerificationReceipt.data(subset).contains("无法定位"));
        var repeated = ExampleCoverage.project(first, cases("b\n", "b\n"), verified(2), subset);
        assertEquals(List.of(0, 0), repeated.coverage().originalOrdinals());
        assertFalse(repeated.passed());
    }

    @Test
    void evenSameSizeAndAllPassCannotReplaceReorderedOrEditedInputs() {
        var first = cases("a", "b\n");
        var reordered = ExampleCoverage.project(first, cases("b\n", "a"), verified(2), null);
        assertEquals(List.of(2, 1), reordered.coverage().originalOrdinals());
        assertFalse(reordered.passed());
        var trimmed = ExampleCoverage.project(first, cases("a", "b"), verified(2), null);
        assertEquals(List.of(1, 0), trimmed.coverage().originalOrdinals());
        assertFalse(trimmed.passed());
        assertFalse(trimmed.coverage().fullBatch());
    }
}
