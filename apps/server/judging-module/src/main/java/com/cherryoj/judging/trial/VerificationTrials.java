package com.cherryoj.judging.trial;

import static com.cherryoj.contract.States.VerificationVerdict.*;
import static com.cherryoj.judging.trial.CustomRunErrors.unavailable;
import static com.cherryoj.judging.trial.TrialResultMapper.*;

import com.cherryoj.contract.JudgeResultFields;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.States.VerificationVerdict;
import com.cherryoj.contract.TrialVerdict;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.contract.judging.VerificationTrial;
import com.cherryoj.contract.judging.VerificationTrial.Batch;
import com.cherryoj.contract.judging.VerificationTrial.Point;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.JudgeNodeRouter;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.JudgeDiagnostics;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.JudgeGateway.*;
import com.cherryoj.text.Utf8;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;

/** 独立 C++ 程序，不拼接题目驱动。判题机直接比对完整答案，回传的片段只用于展示。 */
public record VerificationTrials(JudgeNodeRouter nodes, JudgeGateway judge, FormalProperties budgets) {
    private static final JudgeLimits LIMITS = new JudgeLimits(2_000_000_000L, 256L << 20, 5_000_000_000L);
    private static final Pattern RESPONSE = Pattern.compile("(OK|FAIL)(?:[ \\t]+([^\\r\\n]+))?(?:\\r?\\n)?");

    public Batch run(
            String problemId, VerificationKind kind, String source, List<VerificationTrial> tests, Duration remaining) {
        var budget = budgets.executionBudget(true, LIMITS.cpuNs(), LIMITS.clockNs(), tests.size());
        if (budget.compareTo(CustomRunProperties.MAX_EXECUTION_BUDGET) > 0 || budget.compareTo(remaining) > 0) {
            return skipped(tests, "剩余时间不足以运行本批数据。");
        }
        var request = new JudgeRequest(
                UUID.randomUUID().toString(),
                problemId,
                null,
                "cpp",
                source,
                null,
                LIMITS,
                "trial",
                tests.stream().map(t -> trial(kind, t)).toList());
        try (var lease = nodes.acquire(request.languageId(), JudgeNodeRouter.Workload.TRIAL)) {
            if (lease == null) return skipped(tests, "没有空闲的 C++ 隔离节点。");
            try {
                var response = judge.verification(lease.node().endpoint(), request, budget);
                var results = read(kind, tests, response);
                if (results.stream().anyMatch(p -> p.verdict() == NODE_ERROR)) {
                    lease.markFailed();
                    return new Batch(results, "部分执行结果无法确认。");
                }
                return new Batch(results, results.getFirst().verdict() == COMPILE_ERROR ? "程序编译失败。" : null);
            } catch (JudgeCallException failure) {
                if (failure.fault() == Fault.BUSY) return skipped(tests, "隔离节点繁忙。");
                if (failure.fault() == Fault.REQUEST) {
                    var batch = skipped(tests, "验证请求超出执行容量或被节点拒绝。");
                    return failure.tooLarge() ? new Batch(batch.points(), null) : batch;
                }
                if (failure.fault() == Fault.NODE) lease.markFailed();
            } catch (JudgingApiException | IllegalArgumentException invalid) {
                lease.markFailed();
            }
            return new Batch(tests.stream().map(t -> Point.uncertain(t.name())).toList(), "部分执行结果无法确认。");
        }
    }

    static TrialCase trial(VerificationKind kind, VerificationTrial test) {
        return switch (kind) {
            case INPUT -> new TrialCase(test.input(), null);
            case ORACLE -> new TrialCase(test.input(), test.expected());
            case CUSTOM ->
                new TrialCase(
                        Utf8.length(test.input()) + " " + Utf8.length(test.expected()) + "\n" + test.input()
                                + test.expected(),
                        null);
        };
    }

    private static Batch skipped(List<VerificationTrial> tests, String reason) {
        return new Batch(
                tests.stream().map(t -> Point.skipped(t.name(), reason)).toList(), reason);
    }

    static List<Point> read(VerificationKind kind, List<VerificationTrial> tests, JsonNode tree) {
        checkFields(tree, JudgeResultFields.RESULT);
        nonnegative(tree, "cpuNs");
        nonnegative(tree, "memoryBytes");
        String verdict = tree.path("verdict").stringValue("");
        if (tree.has("score") && nonnegative(tree, "score") != ("AC".equals(verdict) ? 100 : 0)) throw unavailable();
        var rows = tree.path("testcaseResults");
        if ("CE".equals(verdict)) {
            if (!rows.isMissingNode() && (!rows.isArray() || !rows.isEmpty())) throw unavailable();
            String diagnostic = JudgeDiagnostics.compiler(tree.path("message").stringValue("编译失败。"), null, null);
            return tests.stream()
                    .map(t -> new Point(t.name(), COMPILE_ERROR, Utf8.prefix(diagnostic, 512), null, null, false))
                    .toList();
        }
        if (!rows.isArray() || rows.isEmpty() || rows.size() > tests.size()) throw unavailable();
        var points = new ArrayList<Point>();
        int worst = -1;
        String combined = "";
        for (var row : rows) {
            checkFields(row, JudgeResultFields.TESTCASE);
            if (nonnegative(row, "idx") != points.size() + 1) throw unavailable();
            nonnegative(row, "cpuNs");
            nonnegative(row, "memoryBytes");
            TrialVerdict result = TrialVerdict.valueOf(row.path("verdict").stringValue(""));
            int priority = result == TrialVerdict.RAN ? 1 : JudgeVerdict.testcaseSeverity(result.name());
            if (priority < 0) throw unavailable();
            if (priority > worst) {
                worst = priority;
                combined = result.name();
            }
            points.add(point(kind, tests.get(points.size()), result, row));
        }
        if (!combined.equals(verdict)) throw unavailable();
        while (points.size() < tests.size())
            points.add(Point.uncertain(tests.get(points.size()).name()));
        return List.copyOf(points);
    }

    private static Point point(VerificationKind kind, VerificationTrial test, TrialVerdict result, JsonNode row) {
        boolean oracle = kind == VerificationKind.ORACLE;
        String expected = null;
        String actual = null;
        String reason = null;
        boolean truncated = false;
        VerificationVerdict verdict;
        switch (result) {
            case AC -> {
                if (!oracle) throw unavailable();
                verdict = PASSED;
            }
            case WA, PE -> {
                if (!oracle) throw unavailable();
                verdict = result == TrialVerdict.WA ? MISMATCH : FORMAT_ERROR;
                var output = output(row.path("output"));
                expected = Utf8.prefix(test.expected(), 1024);
                actual = Utf8.prefix(output.text(), 1024);
                truncated = output.truncated()
                        || Utf8.length(actual) != output.capturedBytes()
                        || !test.expected().equals(expected);
                if (row.has("diff")) {
                    checkFields(row.get("diff"), JudgeResultFields.DIFF);
                    long line = nonnegative(row.get("diff"), "line");
                    if (line > 0) reason = "第 " + line + " 行不同。";
                }
            }
            case RAN -> {
                if (oracle) throw unavailable();
                var output = output(row.path("output"));
                var match = RESPONSE.matcher(output.text());
                if (output.truncated() || output.capturedBytes() != Utf8.length(output.text()) || !match.matches()) {
                    verdict = PROTOCOL_ERROR;
                    reason = "应完整输出一行 OK 或 FAIL，可用空格附加原因。";
                    actual = Utf8.prefix(output.text(), 1024);
                    truncated = output.truncated() || Utf8.length(actual) != output.capturedBytes();
                } else {
                    verdict = "OK".equals(match.group(1)) ? PASSED : REJECTED;
                    if (match.group(2) != null) reason = Utf8.prefix(match.group(2), 512);
                }
            }
            case TLE -> verdict = TIMEOUT;
            case MLE -> verdict = MEMORY_LIMIT;
            case OLE -> verdict = OUTPUT_LIMIT;
            case RE -> verdict = RUNTIME_ERROR;
            default -> throw unavailable();
        }
        return new Point(test.name(), verdict, reason, expected, actual, truncated);
    }
}
