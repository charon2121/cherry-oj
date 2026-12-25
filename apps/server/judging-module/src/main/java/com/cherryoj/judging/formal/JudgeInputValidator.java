package com.cherryoj.judging.formal;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.States;
import com.cherryoj.contract.judging.JudgeInput;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.text.Utf8;
import java.util.List;
import java.util.UUID;

final class JudgeInputValidator {
    private static final java.util.regex.Pattern CALIBRATION_ID = java.util.regex.Pattern.compile(States.UUID_PATTERN);

    private JudgeInputValidator() {}

    static void validate(JudgeInput judgeInput, String expectedSubmissionId, LanguageCatalog languages) {
        // CORE 的 completeSource 是驱动文件，上限与题目的驱动代码一致（1 MiB）；用户代码的上限在提交入口检查。
        if (judgeInput == null
                || !expectedSubmissionId.equals(judgeInput.submissionId())
                || !"2".equals(judgeInput.contractVersion())
                || !validDigest(judgeInput.testDataDigest())
                || judgeInput.languageId() == null
                || !judgeInput.languageId().matches(States.LANGUAGE_ID_PATTERN)
                || judgeInput.completeSource() == null
                || !Utf8.fits(judgeInput.completeSource(), ExecutionLimits.MAX_DRIVER_BYTES)
                || judgeInput.sourceSha256() == null
                || !Utf8.sha256(judgeInput.completeSource()).equals(judgeInput.sourceSha256())
                || !validSolutionFile(judgeInput, languages)
                || judgeInput.effectiveLimits() == null
                || !judgeInput.effectiveLimits().positive()
                || !validLimitSource(judgeInput)
                || judgeInput.createdAt() == null) throw new FormalFailure("INVALID_JUDGE_INPUT");
        try {
            for (String uuid : List.of(judgeInput.problemId(), judgeInput.languageCalibrationId()))
                UUID.fromString(uuid);
        } catch (RuntimeException error) {
            throw new FormalFailure("INVALID_JUDGE_INPUT");
        }
    }

    static boolean validDigest(String digest) {
        return digest != null && digest.matches(States.TEST_DATA_DIGEST);
    }

    static boolean validLimitSource(JudgeInput judgeInput) {
        return judgeInput.validLimitSource(CALIBRATION_ID);
    }

    /** 用户文件、摘要、前缀行数三者同时出现（CORE）或同时缺席（ACM），且用户文件与摘要一致。 */
    static boolean validSolutionFile(JudgeInput judgeInput, LanguageCatalog languages) {
        String solutionFileSource = judgeInput.solutionSource();
        if (solutionFileSource == null)
            return judgeInput.solutionSha256() == null && judgeInput.solutionPrefixLineCount() == null;
        return judgeInput.solutionSha256() != null
                && Utf8.sha256(solutionFileSource).equals(judgeInput.solutionSha256())
                && judgeInput.solutionPrefixLineCount() != null
                && judgeInput.solutionPrefixLineCount() >= 0
                && languages.coreFiles(judgeInput.languageId()) != null
                && Utf8.fits(solutionFileSource, ExecutionLimits.MAX_SOLUTION_BYTES);
    }
}
