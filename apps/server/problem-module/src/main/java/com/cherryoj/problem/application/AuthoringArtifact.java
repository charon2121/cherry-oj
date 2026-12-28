package com.cherryoj.problem.application;

import static com.cherryoj.contract.AuthoringLimits.*;

import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.States.BuildMode;
import com.cherryoj.contract.States.BuildStage;
import com.cherryoj.contract.States.BuildStatus;
import com.cherryoj.contract.States.LanguageResultStatus;
import com.cherryoj.contract.TrialVerdict;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.storage.TestDataMetadata;
import com.cherryoj.problem.storage.TestDataStore;
import java.util.HashSet;
import java.util.List;
import java.util.stream.StreamSupport;
import tools.jackson.databind.JsonNode;

/** 执行结束、预览及应用共用同一份冻结任务约束，不接受仅与执行器自报指纹一致的产物。 */
record AuthoringArtifact(JsonNode runner, String digest) {
    static AuthoringArtifact from(JsonNode frozen, JsonNode result) {
        var runner = frozen.has("runner") ? frozen.path("runner") : frozen;
        var cases = runner.path("cases");
        var digest = result.path("testDataDigest").stringValue("");
        if (!integerEquals(result.path("schemaVersion"), 1)
                || !runner.path("mode").equals(result.path("mode"))
                || !BuildStatus.SUCCEEDED.name().equals(result.path("status").stringValue(null))
                || !BuildStage.EXPORT.name().equals(result.path("stage").stringValue(null))
                || !TestDataMetadata.validDigest(digest)
                || !cases.isArray()
                || cases.isEmpty()
                || cases.size() > MAX_BUILD_CASES
                || !integerEquals(result.path("testcaseCount"), cases.size())
                || !languageResultsMatch(runner, result.path("languages"))) {
            throw changed();
        }
        return new AuthoringArtifact(runner, digest);
    }

    static boolean integerEquals(JsonNode number, int expected) {
        return number.isIntegralNumber() && number.canConvertToInt() && number.intValue() == expected;
    }

    private static boolean languageResultsMatch(JsonNode frozen, JsonNode results) {
        if (!results.isArray() || results.isEmpty() || results.size() > MAX_BUILD_LANGUAGES) return false;
        if (frozen.has("mode")) {
            String mode = frozen.path("mode").stringValue(null);
            if ((!BuildMode.ANSWERS_ONLY.name().equals(mode)
                            && !BuildMode.GENERATE_CASES.name().equals(mode))
                    || results.size() != 1) return false;
            var language = results.get(0);
            return frozen.path("languageId").equals(language.path("languageId"))
                    && TrialVerdict.RAN.name().equals(language.path("verdict").stringValue(null))
                    && LanguageResultStatus.NOT_RUN
                            .name()
                            .equals(language.path("status").stringValue(null));
        }
        var expected = new HashSet<String>();
        frozen.path("languages")
                .forEach(item -> expected.add(item.path("languageId").stringValue(null)));
        for (var language : results) {
            if (!expected.remove(language.path("languageId").stringValue(null))
                    || !JudgeVerdict.AC.name().equals(language.path("verdict").stringValue(null))
                    || !LanguageResultStatus.PASSED
                            .name()
                            .equals(language.path("status").stringValue(null))) return false;
        }
        return expected.isEmpty();
    }

    List<String> order() {
        return StreamSupport.stream(runner.path("cases").spliterator(), false)
                .map(item -> item.path("name").stringValue(null))
                .toList();
    }

    record Preview(String input, String output) {}

    /** ordinal 从 1 开始，0 表示只校验。仅保留指定的一组原文，仍须核对整份候选。 */
    Preview verify(TestDataStore store, TestDataStore.Prepared prepared, int ordinal)
            throws TestDataStore.AssetException {
        if (!prepared.info().digest().equals(digest)) throw changed();
        boolean answersOnly =
                BuildMode.ANSWERS_ONLY.name().equals(runner.path("mode").stringValue(null));
        Preview preview = null;
        int index = 0;
        for (var item : runner.path("cases")) {
            String name = item.path("name").stringValue(null);
            String input = store.readCandidateFile(prepared, name + ".in", MAX_TRIAL_BYTES);
            String output = store.readCandidateFile(prepared, name + ".out", MAX_TRIAL_BYTES);
            // 生成器的参数是种子等指令，只有补答案任务的冻结输入才是候选 .in 原文。
            if (answersOnly && !input.equals(item.path("input").stringValue(null))) throw changed();
            if (!runner.has("mode")
                    && (output.isEmpty()
                            || (item.has("sampleInput")
                                    && !input.equals(item.path("sampleInput").stringValue(null)))
                            || (item.has("expectedOutput")
                                    && !output.equals(
                                            item.path("expectedOutput").stringValue(null))))) {
                throw changed();
            }
            if (++index == ordinal) preview = new Preview(input, output);
        }
        return preview;
    }

    static ProblemApiException changed() {
        return new ProblemApiException(FailureKind.CONFLICT, "AUTHORING_ARTIFACT_CHANGED", "产物与冻结任务或审核指纹不一致。");
    }
}
