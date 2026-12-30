package com.cherryoj.server.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.agent.AgentDtos.Bot;
import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.agent.AgentEvents;
import com.cherryoj.agent.AgentException;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.DataChecks;
import com.cherryoj.agent.Tools;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.States.VerificationTarget;
import com.cherryoj.contract.States.VerificationVerdict;
import com.cherryoj.contract.judging.VerificationCounts;
import com.cherryoj.contract.judging.VerificationTrial.Point;
import com.cherryoj.problem.application.VerificationService.Report;
import com.cherryoj.problem.application.VerificationService.Run;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import tools.jackson.databind.json.JsonMapper;

class DataVerificationToolsTests {
    @Test
    void passingSubsetCannotAuthorizeTheDriverEvenWithAnExactMatchToThatLocalReceipt() {
        var json = JsonMapper.builder().build();
        var db = mock(AgentMapper.class);
        var events = mock(AgentEvents.class);
        var bot = mock(Bot.class);
        var run = mock(Work.class);
        var step = mock(Step.class);
        var args = json.readTree("""
                {"problemId":"p","cases":[{"input":"b","expected":"B"}]}
                """);
        when(bot.tools()).thenReturn(List.of(DataChecks.TOOL));
        when(run.id()).thenReturn("run");
        when(step.runId()).thenReturn("run");
        when(step.status()).thenReturn(AgentActionStatus.SUCCEEDED);
        when(step.jobId()).thenReturn("job");
        when(step.problemId()).thenReturn("p");
        when(step.arguments()).thenReturn(args.toString());
        when(db.lastExampleCheck("run", "p", null)).thenReturn(step);
        when(db.firstExampleCases("run", "p", null)).thenReturn("""
                [{"input":"a","expected":"A"},{"input":"b","expected":"wrong"}]
                """);
        var proof = new VerificationResult(
                "job",
                VerificationKind.ORACLE,
                VerificationTarget.EXAMPLES,
                true,
                false,
                VerificationCounts.finished(1, 1, 1, 0),
                List.of(),
                null);
        when(events.jobResult(DataChecks.TOOL, "p", "job"))
                .thenReturn(Tools.Outcome.done("", json.writeValueAsString(proof)));
        var input = new Tools.Input(new Tools.Scope("owner", bot, run), args, null);
        var checks = new DataChecks(db, events, json);
        assertThatThrownBy(() -> checks.requireExamples(input))
                .isInstanceOf(AgentException.class)
                .hasMessageContaining("完整复验");
    }

    @ParameterizedTest
    @EnumSource(VerificationTarget.class)
    void reportsAllCategoriesWithoutHiddenOrdinalsOutputsOrDiagnostics(VerificationTarget target) {
        var run = new Run(
                "id",
                VerificationKind.ORACLE,
                1,
                target,
                null,
                "hidden-digest",
                JobStatus.FAILED,
                new VerificationCounts(6, 3, 0, 1, 2),
                false,
                "hidden-error",
                Instant.now());
        var points = List.of(
                new Point("hidden-name", VerificationVerdict.MISMATCH, null, "hidden-answer", "hidden-output", false),
                new Point("b", VerificationVerdict.FORMAT_ERROR, "hidden-detail", null, null, false),
                new Point("c", VerificationVerdict.MISMATCH, null, null, null, false),
                new Point("d", VerificationVerdict.COMPILE_ERROR, "hidden-log", null, null, false),
                Point.uncertain("e"),
                Point.skipped("f", "hidden-reason"));
        var safe = DataVerificationTools.safe(new Report(run, "hidden-source", points));
        assertThat(safe.coverage().verdictCounts())
                .isEqualTo(Map.of("MISMATCH", 2, "FORMAT_ERROR", 1, "COMPILE_ERROR", 1, "NODE_ERROR", 1, "SKIPPED", 1));
        assertThat(safe.reason()).contains("不一致 2 组", "格式不符 1 组", "编译失败 1 组");
        assertThat(safe.failedOrdinals())
                .isEqualTo(target == VerificationTarget.EXAMPLES ? List.of(1, 2, 3) : List.of());
        assertThat(JsonMapper.builder().build().writeValueAsString(safe)).doesNotContain("hidden-");
    }
}
