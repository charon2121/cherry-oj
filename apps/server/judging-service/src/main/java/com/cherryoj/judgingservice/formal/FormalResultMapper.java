package com.cherryoj.judgingservice.formal;

import com.cherryoj.judgingservice.judge.JudgeDiagnostics;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.judge.LanguageFiles;
import java.util.LinkedHashMap;
import java.util.Map;

final class FormalResultMapper {
    private FormalResultMapper() {}

    static Map<String, Object> toLifecycleResult(
            JudgeGateway.JudgeResult result, int testcaseCount, JudgeInput judgeInput, LanguageCatalog languages) {
        if (result == null || !result.consistentProgramResult(testcaseCount))
            throw new FormalFailure("INVALID_JUDGE_RESULT");
        var safe = new LinkedHashMap<String, Object>();
        safe.put("verdict", result.verdict());
        if (result.cpuNs() != null) safe.put("cpuNs", result.cpuNs());
        if (result.memoryBytes() != null) safe.put("memoryBytes", result.memoryBytes());
        if (result.testcaseResults() != null && !result.testcaseResults().isEmpty()) {
            int passed = 0;
            for (var test : result.testcaseResults()) if ("AC".equals(test.verdict())) passed++;
            safe.put("passedTestcaseCount", passed);
            safe.put("executedTestcaseCount", result.testcaseResults().size());
            safe.put("testcaseCount", testcaseCount);
        }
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
            int end = Math.min(diagnostic.length(), 8192);
            if (end > 0 && Character.isHighSurrogate(diagnostic.charAt(end - 1))) end--;
            String message = diagnostic.substring(0, end);
            if (!message.isBlank()) safe.put("message", message);
        }
        return safe;
    }
}
