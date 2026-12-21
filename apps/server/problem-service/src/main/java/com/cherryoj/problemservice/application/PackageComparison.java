package com.cherryoj.problemservice.application;

import com.cherryoj.contract.States.ComparisonStatus;
import com.cherryoj.problemservice.storage.TestDataMetadata.TestcaseEntry;
import com.cherryoj.problemservice.storage.TestDataStore.Info;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public record PackageComparison(
        ComparisonStatus status, String expectedDigest, String actualDigest, List<Change> changes) {
    public record Change(
            String name, Integer expectedOrdinal, Integer actualOrdinal, boolean inputChanged, boolean outputChanged) {}

    static PackageComparison between(Info baseline, Info candidate) {
        if (baseline == null)
            return new PackageComparison(ComparisonStatus.NO_BASELINE, null, candidate.digest(), List.of());
        if (baseline.digest().equals(candidate.digest())) {
            return new PackageComparison(ComparisonStatus.MATCH, baseline.digest(), candidate.digest(), List.of());
        }
        Map<String, Integer> ordinals = new HashMap<>();
        for (int i = 0; i < baseline.testcases().size(); i++)
            ordinals.put(baseline.testcases().get(i).name(), i + 1);
        var changes = new ArrayList<Change>();
        for (int i = 0; i < candidate.testcases().size(); i++) {
            TestcaseEntry next = candidate.testcases().get(i);
            Integer ordinal = ordinals.remove(next.name());
            if (ordinal == null) {
                changes.add(new Change(next.name(), null, i + 1, false, false));
            } else {
                TestcaseEntry original = baseline.testcases().get(ordinal - 1);
                boolean input = !original.input().equals(next.input());
                boolean output = !original.output().equals(next.output());
                if (ordinal != i + 1 || input || output)
                    changes.add(new Change(next.name(), ordinal, i + 1, input, output));
            }
        }
        for (var original : baseline.testcases()) {
            Integer ordinal = ordinals.get(original.name());
            if (ordinal != null) changes.add(new Change(original.name(), ordinal, null, false, false));
        }
        return new PackageComparison(
                ComparisonStatus.DIFFERENT, baseline.digest(), candidate.digest(), List.copyOf(changes));
    }
}
