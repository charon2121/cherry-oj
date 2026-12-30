package com.cherryoj.judging.application;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.contract.judging.ProblemTestData;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.JudgeGateway.*;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.persistence.JudgeNodeRepository;
import com.cherryoj.judging.persistence.JudgeNodeRepository.Node;
import com.cherryoj.judging.persistence.StubJudgeNodes;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;

class DriverVerifierTests {
    private static final String DIGEST = "a".repeat(64);
    private static final ProblemTestData DATA = new ProblemTestData("/private-data", DIGEST, 2, 42, 30, null);
    private static final List<TrialCase> EDGES = List.of(new TrialCase("[]", "[]"));
    private static final JudgeLimits LIMITS = new JudgeLimits(1_000_000_000L, 268_435_456L, null);
    private static final ExecutionProfile PROFILE =
            new ExecutionProfile("problem", "cpp", "base", LIMITS, "BASE", null, 52_000_000_000L, DIGEST);
    private final JudgeNodeRepository nodes = mock(JudgeNodeRepository.class);
    private final JudgeGateway judge = mock(JudgeGateway.class);
    private final DriverVerifier verifier;

    DriverVerifierTests() {
        var clock = Clock.systemUTC();
        StubJudgeNodes.available(nodes, clock, "cpp", new Node("node", "session", "http://test", null));
        verifier = new DriverVerifier(
                StubJudgeNodes.router(nodes, clock),
                judge,
                new FormalProperties(
                        false, 1, 3, Duration.ofSeconds(30), Duration.ofSeconds(30), 10, Duration.ofSeconds(1)),
                new LanguageCatalog(new ObjectMapper()));
    }

    private JudgeResult reply(String verdict, String digest, String... results) {
        var details = new ArrayList<TestcaseResult>();
        for (var item : results) details.add(new TestcaseResult(details.size() + 1, item, 1L, 2L));
        return new JudgeResult(verdict, 1L, 2L, null, "secret compiler text", details, digest);
    }

    private DriverVerifier.Result run() {
        return verifier.verify(PROFILE, DATA, "driver", "reference", "wrong", EDGES, () -> {});
    }

    @Test
    void checksEveryResultAndUsesFormalLimitsAndTheTrialQuotaForBothSources() throws Exception {
        var seen = new ArrayList<JudgeRequest>();
        when(judge.judge(eq("http://test"), any(), isNull(), any())).thenAnswer(invocation -> {
            JudgeRequest request = invocation.getArgument(1);
            seen.add(request);
            boolean trial = request.mode().equals("trial");
            assertThat(request.source()).isEqualTo("driver");
            assertThat(request.limits()).isEqualTo(LIMITS);
            assertThat(request.testDataLocation()).isEqualTo(trial ? null : DATA.location());
            assertThat(request.testcases()).isEqualTo(trial ? EDGES : null);
            assertThat((Duration) invocation.getArgument(3)).isEqualTo(Duration.ofSeconds(trial ? 41 : 52));
            String code = request.solutionSource().equals("reference") ? "AC" : "WA";
            return trial ? reply(code, null, code) : reply(code, DIGEST, code, code);
        });
        var result = run();
        assertThat(result.success()).isTrue();
        assertThat(result.edge()).isEqualTo(new DriverVerifier.Counts(2, 2, 2, 0));
        assertThat(result.formal()).isEqualTo(new DriverVerifier.Counts(4, 4, 4, 0));
        assertThat(seen)
                .extracting(JudgeRequest::solutionSource)
                .containsExactly("reference", "wrong", "reference", "wrong");
        assertThat(seen).extracting(JudgeRequest::submissionId).doesNotHaveDuplicates();
        verify(nodes, times(4)).release(any(), eq(Duration.ZERO));
    }

    @Test
    void aggregateWaDoesNotHideAnAcceptedWrongSolution() throws Exception {
        when(judge.judge(any(), any(), isNull(), any()))
                .thenReturn(
                        reply("AC", null, "AC"),
                        reply("WA", null, "WA"),
                        reply("AC", DIGEST, "AC", "AC"),
                        reply("WA", DIGEST, "WA", "AC"));
        var result = run();
        assertThat(result.success()).isFalse();
        assertThat(result.passed()).isEqualTo(5);
        assertThat(result.reason()).contains("错解", "正式数据", "AC", "WA").doesNotContain("第 2", "secret");
        verify(nodes, times(4)).release(any(), eq(Duration.ZERO));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CE", "RE", "TLE", "OLE", "PE", "MLE", "AC"})
    void onlyWrongAnswerCountsAsARejection(String code) throws Exception {
        when(judge.judge(any(), any(), isNull(), any()))
                .thenReturn(reply("AC", null, "AC"), code.equals("CE") ? reply(code, null) : reply(code, null, code));
        var result = run();
        assertThat(result.success()).isFalse();
        assertThat(result.blocked()).isFalse();
        assertThat(result.edge()).isEqualTo(new DriverVerifier.Counts(1, code.equals("CE") ? 1 : 2, 2, 0));
        assertThat(result.formal()).isEqualTo(new DriverVerifier.Counts(0, 0, 4, 0));
        assertThat(result.reason()).contains("错解", "边界").doesNotContain("secret");
        verify(nodes, times(2)).release(any(), eq(Duration.ZERO));
    }

    @Test
    void rejectsMixedDigestMissingCasesAndUnknownVerdicts() throws Exception {
        var ac = reply("AC", null, "AC");
        var wa = reply("WA", null, "WA");
        when(judge.judge(any(), any(), isNull(), any()))
                .thenReturn(
                        ac,
                        wa,
                        reply("AC", "other", "AC", "AC"),
                        ac,
                        wa,
                        new JudgeResult("AC", 1L, 2L, 100, null, null, DIGEST),
                        ac,
                        wa,
                        reply("AC", DIGEST, "AC", "AC"),
                        reply("WA", DIGEST, "WA"),
                        reply("secret", null, "secret"));
        assertThat(run().reason()).contains("指纹");
        var missing = run();
        assertThat(missing.reason()).contains("不完整");
        assertThat(missing.formal()).isEqualTo(new DriverVerifier.Counts(0, 0, 4, 2));
        var partial = run();
        assertThat(partial.reason()).contains("不完整");
        assertThat(partial.formal()).isEqualTo(new DriverVerifier.Counts(3, 3, 4, 1));
        assertThat(partial.success()).isFalse();
        assertThat(run().reason()).contains("节点异常").doesNotContain("secret");
    }

    @Test
    void aCancelledActionNeverStartsTheNextRun() throws Exception {
        when(judge.judge(any(), any(), isNull(), any())).thenReturn(reply("AC", null, "AC"));
        var guards = new AtomicInteger();
        assertThatThrownBy(() -> verifier.verify(PROFILE, DATA, "driver", "reference", "wrong", EDGES, () -> {
                    if (guards.incrementAndGet() == 2) throw new IllegalStateException();
                }))
                .isInstanceOf(IllegalStateException.class);
        verify(nodes).release(any(), eq(Duration.ZERO));
    }

    @Test
    void infrastructureFailuresDoNotBecomeEvidence() throws Exception {
        when(judge.judge(any(), any(), isNull(), any()))
                .thenThrow(new JudgeCallException(503), new JudgeCallException(500));
        var busy = run();
        assertThat(busy.blocked()).isTrue();
        assertThat(busy.reason()).contains("繁忙");
        assertThat(busy.edge().unconfirmed()).isZero();
        var lost = run();
        assertThat(lost.reason()).contains("未完成");
        assertThat(lost.edge()).isEqualTo(new DriverVerifier.Counts(0, 0, 2, 1));
        assertThat(run().reason()).contains("没有空闲");
        verify(nodes, times(2)).release(any(), any());
    }
}
