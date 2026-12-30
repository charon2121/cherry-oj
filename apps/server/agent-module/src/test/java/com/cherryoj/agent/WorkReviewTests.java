package com.cherryoj.agent;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.agent.model.AgentModel.Function;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class WorkReviewTests {
    private static boolean investigate(String name) {
        return name.equals("resource_list") || name.equals("resource_inspect") || name.equals("evidence_read");
    }

    private static List<Function> offer(String... names) {
        return java.util.Arrays.stream(names)
                .map(n -> new Function(n, "", null))
                .toList();
    }

    @Test
    void aRegressionRequiresEvidenceBeforeReplayingTheSameOperation() {
        var offered = offer("code_run", "environment_describe", "evidence_read", "condition_wait", "resource_list");
        var review = new WorkReview(
                new WorkEvidence("最新 0/1，历史最佳 1/1", "code_run", 1, false, true, "first", null, true), Map.of());
        assertThat(review.available(offered, WorkReviewTests::investigate))
                .extracting(Function::name)
                .containsExactly("evidence_read", "condition_wait", "resource_list");
        assertThat(review.rejection("code_run")).isNotBlank();
        assertThat(WorkReview.summarize("上次操作尚未达到目标。", review.evidence())).contains("最新 0/1", "历史最佳 1/1");
        var investigated =
                new WorkReview(new WorkEvidence("", "code_run", 1, true, true, "first", null, true), Map.of());
        assertThat(investigated.available(offered, WorkReviewTests::investigate))
                .containsExactlyElementsOf(offered);
    }

    @Test
    void investigationDoesNotGrantToolsOrPreventIndependentWork() {
        var review = new WorkReview(
                new WorkEvidence("", "publish", 2, false, false, null, null, false), Map.of("write", "done"));
        var limited = offer("publish", "write", "inspect");
        assertThat(review.available(limited, WorkReviewTests::investigate))
                .extracting(Function::name)
                .containsExactly("publish", "inspect");
        assertThat(review.available(
                        offer("publish", "resource_inspect", "inspect", "write"), WorkReviewTests::investigate))
                .extracting(Function::name)
                .containsExactly("resource_inspect", "inspect");
    }

    @Test
    void anUnrelatedOrUnavailableQueryCannotForceADetour() {
        var blocked = new WorkReview(new WorkEvidence("", "operation", 2, false, false, null, null, false), Map.of());
        var options = offer("operation", "resource_list", "evidence_read", "condition_wait");
        assertThat(blocked.available(options, ignored -> false)).containsExactlyElementsOf(options);
        var finished = new WorkReview(blocked.evidence(), Map.of("evidence_read", "done"));
        assertThat(finished.available(options, "evidence_read"::equals))
                .extracting(Function::name)
                .containsExactly("operation", "resource_list", "condition_wait");
    }

    @Test
    void aCompletedPrerequisiteDoesNotBecomeAvailableAfterDiagnostics() {
        var review = new WorkReview(
                new WorkEvidence("", "trial", 3, true, false, null, null, false), Map.of("prerequisite", "done"));
        assertThat(review.available(offer("trial", "prerequisite", "evidence_read"), WorkReviewTests::investigate))
                .extracting(Function::name)
                .containsExactly("trial", "evidence_read");
        assertThat(review.rejection("prerequisite")).isNotBlank();
    }
}
