package com.cherryoj.agent;

import static com.cherryoj.contract.States.AgentActionStatus.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import com.cherryoj.agent.AgentDtos.DriverVerification;
import com.cherryoj.agent.AgentDtos.VerificationCoverage;
import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.agent.persistence.WorkHistory;
import com.cherryoj.agent.persistence.WorkHistory.Activity;
import com.cherryoj.agent.persistence.WorkHistory.Entry;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.AgentRunStatus;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.States.VerificationTarget;
import com.cherryoj.contract.judging.VerificationCounts;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class WorkEvidenceTests {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Instant REVISION = Instant.parse("2025-09-21T18:00:01Z");

    private static Work run(String id) {
        return run(id, null);
    }

    private static Work run(String id, Workspace workspace) {
        return new Work(
                id,
                "chat",
                null,
                id,
                1,
                "objective",
                AgentRunStatus.RUNNING,
                3,
                0,
                0,
                REVISION,
                REVISION,
                false,
                1L,
                workspace == null ? null : JSON.writeValueAsString(workspace),
                0,
                null,
                false,
                REVISION,
                false);
    }

    private static WorkEvidence evidence(Entry... entries) {
        return WorkEvidence.project(JSON, run("run"), List.of(entries), null, ignored -> false);
    }

    private static Entry examples(String id, String selection, int passed, boolean stale) {
        return examples(id, selection, passed, stale, null);
    }

    private static Entry examples(String id, String selection, int passed, boolean stale, Entry previous) {
        var result = new VerificationResult(
                id,
                VerificationKind.ORACLE,
                VerificationTarget.EXAMPLES,
                !stale && passed == 2,
                stale,
                VerificationCounts.finished(2, 2, passed, 0),
                List.of(),
                "private-reason",
                new VerificationCoverage(2, List.of(1, 2), List.of(), Map.of(), 0, true));
        if (previous != null) {
            var cases = JSON.readTree("""
                    [{"input":"a","expected":"b"},{"input":"c","expected":"d"}]
                    """);
            result = ExampleCoverage.project(
                    cases, cases, result, JSON.readValue(previous.receipt(), VerificationResult.class));
        }
        return new Entry(
                "run",
                REVISION,
                id,
                DataChecks.TOOL,
                result.passed() ? SUCCEEDED : FAILED,
                "problem",
                null,
                null,
                null,
                selection,
                "{\"rowVersion\":4,\"version\":null,\"testDataDigest\":\"" + id + "\"}",
                JSON.writeValueAsString(result));
    }

    private static Entry trial(String id, boolean matches) {
        return new Entry(
                "run",
                REVISION,
                id,
                "code_run",
                SUCCEEDED,
                "problem",
                "cpp",
                null,
                null,
                "input-and-target",
                "profile",
                "{\"status\":\"COMPLETED\",\"outputMatches\":" + matches + "}");
    }

    private static Entry probe(String name, String problem, String version) {
        return new Entry(
                "run",
                REVISION,
                "probe",
                name,
                SUCCEEDED,
                problem,
                null,
                null,
                "VERIFICATION_PROGRAM",
                "request-digest",
                null,
                version);
    }

    @Test
    void aRegressionKeepsTheActualBestEvenWhenTheLatestStepsAreOnlyObservations() {
        var history = new ArrayList<Entry>();
        history.add(examples("first", "all", 1, false));
        history.add(examples("best", "all", 2, false));
        history.add(examples("regressed", "all", 1, false, history.getLast()));
        history.add(examples("again", "all", 1, false, history.getLast()));
        for (int i = 0; i < 20; i++) history.add(probe(EnvironmentTools.DESCRIBE, "problem", "v"));
        var evidence = WorkEvidence.project(JSON, run("run"), history, null, ignored -> false);
        assertThat(evidence.bestActionId()).isEqualTo("best");
        assertThat(evidence.latestTool()).isEqualTo(DataChecks.TOOL);
        assertThat(evidence.regressed()).isTrue();
        assertThat(evidence.investigated()).isFalse();
        assertThat(evidence.stagnant()).isEqualTo(2);
        assertThat(evidence.summary())
                .contains("第 1 轮 1/2", "第 2 轮 2/2（历史最佳）", "第 3 轮 1/2", "第 4 轮 1/2（最新）", "退步")
                .containsOnlyOnce("2/2")
                .doesNotContain("private-reason", "request-digest");
    }

    @Test
    void returningToAnEarlierScopeKeepsTheBestButDoesNotAccumulateUnrelatedRounds() {
        var first = examples("all-1", "all", 1, false);
        var second = examples("all-2", "all", 1, false, first);
        var third = examples("all-3", "all", 1, false, second);
        assertThat(evidence(first, second, third).stagnant()).isEqualTo(2);
        var subset = examples("subset", "subset", 0, false);
        var resumed = examples("all-4", "all", 1, false);
        var history = evidence(first, second, third, subset, resumed);
        assertThat(history.bestActionId()).isEqualTo("all-1");
        assertThat(history.stagnant()).isZero();
        assertThat(history.summary()).doesNotContain("无改善");
        assertThat(history.problemId()).isEqualTo("problem");
        assertThat(history.readableReceipt()).isTrue();
    }

    @Test
    void sameCountDifferentInputsAndExpiredResultsCannotProvideTheBestAction() {
        var initial = examples("original", "a", 2, false);
        var other = examples("other", "b", 1, false);
        var separated = evidence(initial, other);
        assertThat(separated.regressed()).isFalse();
        assertThat(separated.stagnant()).isZero();
        assertThat(separated.bestActionId()).isEqualTo("other");
        var expired = evidence(initial, examples("stale", "a", 2, true));
        assertThat(expired.bestActionId()).isNull();
        assertThat(expired.summary()).contains("已失效").doesNotContain("历史最佳");
    }

    @Test
    void repeatedReadsDoNotResetStagnationAndOnlyNewRelatedEvidenceCounts() {
        var first = examples("first", "a", 0, false);
        var second = examples("second", "a", 0, false);
        var read = probe("resource_list", "problem", "v1");
        assertThat(evidence(first, second, read).investigated()).isTrue();
        assertThat(evidence(
                                first,
                                read,
                                second,
                                read,
                                probe("resource_list", "other", "v2"),
                                probe(EnvironmentTools.WAIT, "problem", "v2"))
                        .investigated())
                .isFalse();
        assertThat(evidence(first, read, second, probe("resource_list", "problem", "v2"))
                        .investigated())
                .isTrue();
        var readWithoutVersion = probe("resource_list", "problem", null);
        assertThat(evidence(first, second, readWithoutVersion).investigated()).isTrue();
        assertThat(evidence(first, readWithoutVersion, second, readWithoutVersion)
                        .investigated())
                .isFalse();
        var inspect = new Entry(
                "run",
                REVISION,
                "inspect",
                EnvironmentTools.EVIDENCE,
                SUCCEEDED,
                null,
                null,
                "first",
                null,
                "evidence-request",
                null,
                null);
        assertThat(evidence(first, second, inspect).investigated()).isTrue();
    }

    @Test
    void selfTestToolSuccessDoesNotMeanOutputMatchesAndDriversKeepSeparateMeasures() {
        var proof = new DriverVerification(
                AgentDriverStatus.PASSED,
                1,
                6,
                6,
                null,
                VerificationCounts.finished(4, 4, 4, 0),
                VerificationCounts.finished(2, 2, 2, 0));
        var driver = new Entry(
                "run",
                REVISION,
                "driver",
                DriverChecks.TOOL,
                SUCCEEDED,
                "problem",
                "cpp",
                null,
                null,
                "examples",
                "{\"fingerprint\":\"driver-v1\"}",
                JSON.writeValueAsString(proof));
        var result = evidence(driver, trial("a", true), trial("b", false));
        assertThat(result.regressed()).isTrue();
        assertThat(result.bestActionId()).isEqualTo("a");
        assertThat(result.summary()).contains("6/6", "第 1 轮 1/1", "第 2 轮 0/1（最新）");
    }

    @Test
    void onlyTheExactWorkspaceReceiptIsFoldedIntoTheMainResult() {
        var previous = examples("first", "all", 1, false);
        var verified = examples("second", "all", 2, false);
        var other = examples("unrelated", "subset", 2, false);
        var proof = JSON.readValue(verified.receipt(), VerificationResult.class);
        var ws = new Workspace(
                1,
                "plan",
                List.of(),
                "",
                AgentDelivery.READY,
                "problem",
                2,
                true,
                false,
                false,
                REVISION,
                List.of("cpp"),
                List.of(),
                proof,
                List.of(1L),
                null);
        var alone = WorkEvidence.project(JSON, run("run"), List.of(verified), ws, ignored -> false);
        assertThat(alone.summary()).isEmpty();
        assertThat(alone.bestActionId()).isEqualTo("second");
        var history = WorkEvidence.project(JSON, run("run"), List.of(previous, verified), ws, ignored -> false);
        assertThat(WorkReview.summarize(VerificationReceipt.text(ws), history))
                .containsOnlyOnce("2/2")
                .containsOnlyOnce("1/2")
                .contains("第 2 轮达到历史最佳");
        var independent = WorkEvidence.project(JSON, run("run"), List.of(other, verified), ws, ignored -> false);
        assertThat(independent.summary()).containsOnlyOnce("2/2");
    }

    @Test
    void revokedPolicyRejectsTheWholeReferenceSetBeforeAnyStepReads() {
        var db = mock(AgentMapper.class);
        var store = new AgentStore(db, null, null, JSON, Clock.fixed(REVISION, ZoneOffset.UTC), null);
        var scope = new Tools.Scope("owner", mock(AgentDtos.Bot.class), run("question"));
        var previous = mock(Work.class);
        when(previous.id()).thenReturn("old");
        when(previous.conversationId()).thenReturn("chat");
        when(previous.botVersion()).thenReturn(0L);
        var ids = List.of("run", "old");
        when(db.referencedWork("chat", ids)).thenReturn(List.of(run("run"), previous));
        var replies = new WorkReplies(store, mock(Tools.class));
        assertThatThrownBy(() -> replies.answer(scope, JSON.valueToTree(Map.of("evidenceRunIds", ids))))
                .isInstanceOf(AgentException.class);
        verify(db).referencedWork("chat", ids);
        verifyNoMoreInteractions(db);
    }

    @Test
    void domainReadsPreserveAnUnresolvedRegressionWithoutPretendingToBeDiagnostics() {
        var history = WorkEvidence.project(
                JSON,
                run("run"),
                List.of(trial("ok", true), trial("wrong", false), probe("domain_read", "problem", "v1")),
                null,
                "domain_read"::equals);
        assertThat(history.regressed()).isTrue();
        assertThat(history.latestTool()).isEqualTo("code_run");
        assertThat(history.investigated()).isFalse();
        assertThat(history.readableReceipt()).isTrue();
    }

    @Test
    void oneBatchedFollowUpRetainsTheConditionAndOnlyCountsTheVerificationOnce() {
        var db = mock(AgentMapper.class);
        var tools = mock(Tools.class);
        var store = new AgentStore(db, null, null, JSON, Clock.fixed(REVISION, ZoneOffset.UTC), null);
        var scope = new Tools.Scope("owner", mock(AgentDtos.Bot.class), run("question"));
        when(tools.allowed(scope.bot(), DataChecks.TOOL)).thenReturn(true);
        when(tools.allowed(scope.bot(), EnvironmentTools.WAIT)).thenReturn(true);
        when(tools.policy(DataChecks.TOOL)).thenReturn(Tools.Policy.of());
        var verified = examples("verified", "all", 2, false);
        var ws = new Workspace(
                1,
                "plan",
                List.of(),
                "",
                AgentDelivery.GENERAL,
                "problem",
                2,
                true,
                false,
                false,
                REVISION,
                List.of("cpp"),
                List.of(),
                JSON.readValue(verified.receipt(), VerificationResult.class),
                List.of(1L),
                new AgentDtos.Waiting("正在等候节点上线。", REVISION.plusSeconds(60)));
        var ids = List.of("run", "other");
        when(db.referencedWork("chat", ids)).thenReturn(List.of(run("other"), run("run", ws)));
        when(db.workHistory(eq("chat"), anyList())).thenReturn(List.of(verified));
        when(db.workActivity(eq("chat"), anyList()))
                .thenReturn(List.of(
                        new Activity("run", REVISION, EnvironmentTools.WAIT, WAITING, null, REVISION),
                        new Activity(
                                "other", REVISION.minusSeconds(1), EnvironmentTools.WAIT, FAILED, "过时回执", REVISION),
                        new Activity("other", REVISION, EnvironmentTools.WAIT, FAILED, "等待已超时。", REVISION)));
        var reply = new WorkReplies(store, tools)
                .answer(scope, JSON.valueToTree(Map.of("evidenceRunIds", ids, "text", "9/9")));
        assertThat(reply)
                .containsSubsequence(ws.waiting().reason(), "2/2", "等待已超时。")
                .containsOnlyOnce("2/2")
                .doesNotContain("9/9", "过时回执", "private-reason");
        verify(db).referencedWork("chat", ids);
        verify(db).workHistory(eq("chat"), anyList());
        verify(db).workActivity(eq("chat"), anyList());
        verifyNoMoreInteractions(db);
    }

    @Test
    void aReplyBeforeTheNextInspectionSeesTheJustRecordedBatch() {
        var db = mock(AgentMapper.class);
        var store = new AgentStore(db, null, null, JSON, Clock.fixed(REVISION, ZoneOffset.UTC), null);
        var coordinator = new AgentWork(store, mock(Tools.class), mock(ProblemDelivery.class));
        var step = mock(Step.class);
        when(step.conversationId()).thenReturn("chat");
        when(step.runId()).thenReturn("run");
        when(step.tool()).thenReturn(DataChecks.TOOL);
        var previous = JSON.readValue(examples("first", "all", 1, false).receipt(), VerificationResult.class);
        var ws = new Workspace(
                1,
                "plan",
                List.of(),
                "",
                AgentDelivery.READY,
                "problem",
                2,
                true,
                false,
                false,
                REVISION,
                List.of("cpp"),
                List.of(),
                previous,
                List.of(1L),
                null);
        var work = mock(Work.class);
        when(work.id()).thenReturn("run");
        when(work.workspace(JSON)).thenReturn(ws);
        when(db.run("chat", "run")).thenReturn(work);
        coordinator.recorded(
                step, "problem", examples("second", "all", 2, false).receipt());
        verify(db)
                .workspace(
                        eq("run"),
                        argThat(raw -> {
                            var saved = JSON.readValue(raw, Workspace.class);
                            return saved.checkedAt() == null
                                    && saved.dataVerification().runId().equals("second")
                                    && saved.dataVerification().counts().passed() == 2;
                        }),
                        eq(REVISION));
    }

    @Test
    void aMissingReceiptCannotHideBehindAnEarlierPassingTrial() {
        for (var state : List.of("FAILED", "REJECTED")) {
            var missing = new Entry(
                    "run",
                    REVISION,
                    "next",
                    "code_run",
                    com.cherryoj.contract.States.AgentActionStatus.valueOf(state),
                    "problem",
                    "cpp",
                    null,
                    null,
                    "input-and-target",
                    "profile",
                    null);
            var result = evidence(trial("old", true), missing);
            assertThat(result.summary())
                    .startsWith("cpp 自测（本次" + (state.equals("FAILED") ? "未确认执行结果" : "已拒绝，未执行"))
                    .contains("无完整回执", "1/1");
        }
    }

    @Test
    void batchReadIsBoundToTheConversationRevisionAndAllowedTools() {
        var old = new Entry(
                "run",
                REVISION.minusSeconds(1),
                "old",
                "code_run",
                SUCCEEDED,
                "problem",
                "cpp",
                null,
                null,
                "input-and-target",
                "profile",
                trial("a", true).receipt());
        var db = mock(WorkHistory.class);
        when(db.workHistory("chat", List.of("run", "other")))
                .thenReturn(List.of(old, examples("restricted", "all", 2, false), trial("live", false)));
        var result = WorkEvidence.batch(
                db, JSON, List.of(run("run"), run("other")), "code_run"::equals, ignored -> false, ignored -> null);
        assertThat(result.get("run").summary()).contains("0/1").doesNotContain("1/1", "2/2");
        assertThat(result.get("other")).isEqualTo(WorkEvidence.empty());
        verify(db).workHistory("chat", List.of("run", "other"));
        verifyNoMoreInteractions(db);
    }

    @Test
    void failedActionsWithoutAScoreCanTriggerInvestigationButSuccessDoesNotClutterReceipts() {
        var failed =
                new Entry("run", REVISION, "a", "task_cancel", FAILED, null, null, "other", null, "target", null, null);
        var success = new Entry(
                "run", REVISION, "b", "task_cancel", SUCCEEDED, null, null, "other", null, "target", null, null);
        var attempt = evidence(failed, failed, failed);
        assertThat(attempt.stagnant()).isEqualTo(2);
        assertThat(attempt.summary()).contains("连续失败 3 次");
        assertThat(attempt.bestActionId()).isNull();
        assertThat(evidence(failed, success).summary()).isEmpty();
        var regression = evidence(success, failed);
        assertThat(regression.regressed()).isTrue();
        assertThat(regression.bestActionId()).isEqualTo("b");
        assertThat(regression.summary()).contains("第 1 次曾成功，本次失败").doesNotContain("other", "target");
    }

    @Test
    void onlyIdenticalOperationsCanUseAnEarlierSuccessAndMissingScoresAreNeverSuccesses() {
        var success = new Entry(
                "run",
                REVISION,
                "a",
                "task_cancel",
                SUCCEEDED,
                null,
                null,
                "other",
                null,
                "target",
                "previous-state",
                null);
        var differentArgs = new Entry(
                "run",
                REVISION,
                "b",
                "task_cancel",
                FAILED,
                null,
                null,
                "other",
                null,
                "other-target",
                "previous-state",
                null);
        var changed = new Entry(
                "run", REVISION, "c", "task_cancel", FAILED, null, null, "other", null, "target", "new-state", null);
        assertThat(evidence(success, differentArgs).bestActionId()).isNull();
        assertThat(evidence(success, changed).bestActionId()).isNull();
        for (String tool : List.of("code_run", DataChecks.TOOL, DriverChecks.TOOL)) {
            var incomplete = new Entry(
                    "run", REVISION, "d", tool, SUCCEEDED, "problem", "cpp", null, null, "examples", "profile", "{}");
            assertThat(evidence(incomplete).bestActionId()).isNull();
        }
    }

    @Test
    void failedLastConditionCannotBeHiddenByAnEarlierVerification() {
        var previous = JSON.readValue(examples("first", "all", 1, false).receipt(), VerificationResult.class);
        var ws = Workspace.start(1, "plan", AgentDelivery.GENERAL, null, List.of(1L))
                .recorded(AgentDelivery.GENERAL, "p", List.of("c"), "已核对", previous);
        var run = run("run", ws);
        var db = mock(AgentMapper.class);
        var verified = mock(Step.class);
        when(verified.tool()).thenReturn(DataChecks.TOOL);
        when(verified.jobId()).thenReturn(previous.runId());
        when(verified.status()).thenReturn(SUCCEEDED);
        when(verified.result()).thenReturn(JSON.writeValueAsString(previous));
        when(db.lastVerification("run", REVISION)).thenReturn(verified);
        var service = new AgentWork(
                new AgentStore(db, null, null, JSON, Clock.systemUTC(), null),
                mock(Tools.class),
                mock(ProblemDelivery.class));
        assertThat(service.missingReceipt(run, ws)).isNull();
        when(db.lastWaitFailure("run", REVISION)).thenReturn("等待超时");
        assertThat(service.missingReceipt(run, ws)).isEqualTo("等待超时");
    }
}
