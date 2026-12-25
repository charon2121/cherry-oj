package com.cherryoj.judging.formal;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.judging.FormalResult;
import com.cherryoj.contract.judging.JudgeInput;
import com.cherryoj.judging.judge.JudgeDiagnostics;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.judge.LanguageFiles;
import com.cherryoj.text.Utf8;

final class FormalResultMapper {
    private FormalResultMapper() {}

    static FormalResult toLifecycleResult(
            JudgeGateway.JudgeResult result, int testcaseCount, JudgeInput judgeInput, LanguageCatalog languages) {
        var tests = result == null ? null : result.checkedTests(testcaseCount);
        if (tests == null) throw new FormalFailure("INVALID_JUDGE_RESULT");
        String message = null;
        if ("CE".equals(result.verdict())
                && result.message() != null
                && !result.message().isBlank()) {
            // CORE：用户文件的行号按冻结的前缀行数换算成编辑器行号；路径只留文件名。
            LanguageFiles files =
                    judgeInput.solutionSource() == null ? null : languages.coreFiles(judgeInput.languageId());
            String diagnostic = JudgeDiagnostics.compiler(
                    result.message(),
                    files == null ? null : files.solutionFile(),
                    files == null ? null : judgeInput.solutionPrefixLineCount());
            String bounded = Utf8.prefixCodePoints(diagnostic, ExecutionLimits.MAX_MESSAGE_CODE_POINTS);
            if (!bounded.isBlank()) message = bounded;
        }
        boolean counted = tests.executed() > 0;
        return new FormalResult(
                JudgeVerdict.valueOf(result.verdict()),
                result.cpuNs(),
                result.memoryBytes(),
                counted ? tests.passed() : null,
                counted ? tests.executed() : null,
                counted ? testcaseCount : null,
                message);
    }
}
