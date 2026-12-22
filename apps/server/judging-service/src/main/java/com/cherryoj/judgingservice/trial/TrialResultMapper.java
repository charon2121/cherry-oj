package com.cherryoj.judgingservice.trial;

import static com.cherryoj.judgingservice.trial.CustomRunErrors.unavailable;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeResultFields;
import com.cherryoj.contract.States.RunStatus;
import com.cherryoj.contract.TrialVerdict;
import com.cherryoj.http.Utf8;
import com.cherryoj.judgingservice.judge.JudgeDiagnostics;
import com.cherryoj.judgingservice.trial.CustomRunDtos.EffectiveLimits;
import com.cherryoj.judgingservice.trial.CustomRunDtos.Output;
import com.cherryoj.judgingservice.trial.CustomRunDtos.Result;
import java.util.Set;
import tools.jackson.databind.JsonNode;

final class TrialResultMapper {
    private TrialResultMapper() {}

    static Result fromJudge(JsonNode tree, EffectiveLimits effective, String solutionFile, Integer prefixLines) {
        checkFields(tree, JudgeResultFields.RESULT);
        if (!tree.path("verdict").isString()) throw unavailable();
        TrialVerdict verdict;
        try {
            verdict = TrialVerdict.valueOf(tree.path("verdict").asString());
        } catch (IllegalArgumentException unknown) {
            throw unavailable();
        }
        var testcases = tree.path("testcaseResults");
        if (nonnegative(tree, "score") != 0) throw unavailable();
        nonnegative(tree, "cpuNs");
        nonnegative(tree, "memoryBytes");
        if (verdict == TrialVerdict.CE) {
            if (tree.has("message") && !tree.get("message").isString()) throw unavailable();
            if (!testcases.isMissingNode() && (!testcases.isArray() || !testcases.isEmpty())) throw unavailable();
            return new Result(
                    RunStatus.COMPILE_ERROR.name(),
                    null,
                    null,
                    null,
                    null,
                    diagnostic(tree.path("message").asString(""), solutionFile, prefixLines),
                    effective);
        }
        RunStatus status = switch (verdict) {
            case RAN -> RunStatus.COMPLETED;
            case RE -> RunStatus.RUNTIME_ERROR;
            case TLE -> RunStatus.TIME_LIMIT_EXCEEDED;
            case MLE -> RunStatus.MEMORY_LIMIT_EXCEEDED;
            case OLE -> RunStatus.OUTPUT_LIMIT_EXCEEDED;
            case CE, AC, WA, PE, SE -> throw unavailable();
        };
        if (!testcases.isArray() || testcases.size() != 1) throw unavailable();
        var c = testcases.get(0);
        checkFields(c, JudgeResultFields.TESTCASE);
        if (c.has("diff")) checkFields(c.get("diff"), JudgeResultFields.DIFF);
        if (!verdict.name().equals(c.path("verdict").stringValue(null)) || nonnegative(c, "idx") != 1)
            throw unavailable();
        // Missing streams indicate an old judge binary; never pretend stderr was
        // empty.
        // 标准输出是程序自己打印的，原样返回；stderr 里的运行错误位置同样换算。
        return new Result(
                status.name(),
                nonnegative(c, "cpuNs"),
                nonnegative(c, "memoryBytes"),
                output(c.path("output")),
                stderr(output(c.path("stderr")), solutionFile, prefixLines),
                null,
                effective);
    }

    private static void checkFields(JsonNode value, Set<String> allowed) {
        if (value == null || !value.isObject() || !allowed.containsAll(value.propertyNames())) throw unavailable();
    }

    private static long nonnegative(JsonNode n, String field) {
        var v = n.path(field);
        if (v.isMissingNode()) return 0;
        if (!v.isIntegralNumber() || !v.canConvertToLong() || v.longValue() < 0) throw unavailable();
        return v.longValue();
    }

    private static Output output(JsonNode n) {
        checkFields(n, JudgeResultFields.OUTPUT);
        if (!n.path("excerpt").isString() || !n.path("bytes").isIntegralNumber()) throw unavailable();
        if (n.has("truncated") && !n.get("truncated").isBoolean()) throw unavailable();
        String text = n.path("excerpt").asString();
        long bytes = nonnegative(n, "bytes");
        long excerptBytes = Utf8.length(text);
        if (excerptBytes < 0 || excerptBytes > bytes) throw unavailable();
        boolean clip = excerptBytes > ExecutionLimits.MAX_OUTPUT_BYTES;
        return new Output(
                clip ? Utf8.prefix(text, ExecutionLimits.MAX_OUTPUT_BYTES) : text,
                bytes,
                clip || n.path("truncated").asBoolean(false));
    }

    private static String diagnostic(String text, String solutionFile, Integer prefixLines) {
        return Utf8.prefix(
                JudgeDiagnostics.compiler(text, solutionFile, prefixLines), ExecutionLimits.MAX_DIAGNOSTIC_BYTES);
    }

    private static Output stderr(Output raw, String solutionFile, Integer prefixLines) {
        if (solutionFile == null) return raw;
        // [预置代码] 可能比文件名更长。展示文本再次按 UTF-8 截取，流的原始计数不随行号换算变化。
        String mapped = JudgeDiagnostics.forUser(raw.text(), solutionFile, prefixLines, raw.truncated());
        String display = Utf8.prefix(mapped, ExecutionLimits.MAX_OUTPUT_BYTES);
        return new Output(display, raw.capturedBytes(), raw.truncated() || display.length() < mapped.length());
    }
}
