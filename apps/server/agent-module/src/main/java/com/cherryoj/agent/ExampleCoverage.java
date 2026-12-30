package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.VerificationCoverage;
import com.cherryoj.agent.AgentDtos.VerificationResult;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import tools.jackson.databind.JsonNode;

/** 对照身份来自首次提交的原始输入，保留空白和顺序。子集中的重复输入无法唯一定位时不猜测原序号。 */
final class ExampleCoverage {
    private ExampleCoverage() {}

    static VerificationResult project(
            JsonNode original, JsonNode current, VerificationResult result, VerificationResult previous) {
        boolean full = original.size() == current.size()
                && IntStream.range(0, current.size())
                        .allMatch(i -> original.get(i)
                                .required("input")
                                .equals(current.get(i).required("input")));
        var ordinals = new ArrayList<Integer>();
        var changed = new ArrayList<Integer>();
        for (int i = 0; i < current.size(); i++) {
            var example = current.get(i);
            var input = example.required("input");
            int n = full ? i + 1 : uniqueOrdinal(current, input) == 0 ? 0 : uniqueOrdinal(original, input);
            ordinals.add(n);
            if (n > 0 && !original.get(n - 1).required("expected").equals(example.required("expected"))) changed.add(n);
        }
        var coverage = new VerificationCoverage(
                original.size(),
                ordinals,
                changed,
                result.coverage() == null ? Map.of() : result.coverage().verdictCounts(),
                unchangedRounds(result, previous, ordinals),
                full);
        if (full) return result.withCoverage(coverage);
        return new VerificationResult(
                result.runId(),
                result.kind(),
                result.target(),
                false,
                result.stale(),
                result.counts(),
                result.failedOrdinals(),
                (result.reason() == null ? "" : result.reason()) + "请按首批输入和顺序完整复验。",
                coverage);
    }

    private static int uniqueOrdinal(JsonNode cases, JsonNode input) {
        int ordinal = 0;
        for (int i = 0; i < cases.size(); i++) {
            if (!cases.get(i).required("input").equals(input)) continue;
            if (ordinal != 0) return 0;
            ordinal = i + 1;
        }
        return ordinal;
    }

    private static int unchangedRounds(
            VerificationResult current, VerificationResult previous, List<Integer> ordinals) {
        if (previous == null
                || previous.coverage() == null
                || current.kind() != previous.kind()
                || current.stale()
                || previous.stale()
                || ordinals.contains(0)
                || !ordinals.equals(previous.coverage().originalOrdinals())
                || current.counts().executed() != current.counts().total()
                || previous.counts().executed() != previous.counts().total()
                || current.counts().successful()
                || current.counts().passed() > previous.counts().passed()) return 0;
        return previous.coverage().unchangedRounds() + 1;
    }
}
