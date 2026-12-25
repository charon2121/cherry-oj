package com.cherryoj.judgingservice.formal;

import static org.junit.jupiter.api.Assertions.*;

import com.cherryoj.http.Utf8;
import com.cherryoj.judgingservice.judge.JudgeGateway;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class FormalResultTests {
    private static final String DIGEST = "a".repeat(64);
    private static final LanguageCatalog LANGUAGES = new LanguageCatalog(new ObjectMapper());
    private static final String SOLUTION = "#include <bits/stdc++.h>\nusing namespace std;\nclass Solution {};\n";
    private static final JudgeInput CORE = new JudgeInput(
            "s",
            "2",
            "p",
            "cpp",
            "#include \"solution.cpp\"\n",
            "x",
            SOLUTION,
            Utf8.sha256(SOLUTION),
            2,
            "c",
            new JudgeGateway.JudgeLimits(1, 1, null),
            "BASE",
            null,
            java.time.Instant.EPOCH,
            DIGEST);

    @Test
    void derivedLimitsRequireTheCompleteOriginalEvidence() {
        var json = JsonMapper.shared();
        String id = UUID.randomUUID().toString();
        var model =
                new com.cherryoj.judgingservice.limits.ResolvedLanguageLimits.ModelSnapshot(1000, null, 0, 0, 1000, 0);
        var schema = new com.cherryoj.judgingservice.limits.ResolvedLanguageLimits.Derivation(
                "java",
                id,
                1000000000L,
                268435456L,
                0,
                1000000000L,
                268435456L,
                10000000000L,
                1073741824L,
                false,
                false,
                model,
                model);
        tools.jackson.databind.node.ObjectNode derivation = json.valueToTree(schema);
        List<tools.jackson.databind.JsonNode> malformed = new ArrayList<>();
        for (String field : derivation.propertyNames()) {
            var copy = derivation.deepCopy();
            copy.remove(field);
            malformed.add(copy);
        }
        for (String name : List.of("baseLimitModel", "languageLimitModel")) {
            for (String field : derivation.get(name).propertyNames()) {
                var copy = derivation.deepCopy();
                ((tools.jackson.databind.node.ObjectNode) copy.get(name)).remove(field);
                malformed.add(copy);
            }
        }
        malformed.add(
                derivation.deepCopy().put("baseCalibrationId", UUID.randomUUID().toString()));
        malformed.add(derivation.deepCopy().put("baseLanguageId", "cpp"));
        malformed.add(derivation.deepCopy().put("baseCpuNs", "1"));
        malformed.add(derivation.deepCopy().put("cpuCapped", 0));

        assertTrue(JudgeInputValidator.validLimitSource(withDerivation(id, derivation)));
        for (var bad : malformed) assertFalse(JudgeInputValidator.validLimitSource(withDerivation(id, bad)));
    }

    private static JudgeInput withDerivation(String calibrationId, tools.jackson.databind.JsonNode evidence) {
        return new JudgeInput(
                "s",
                "2",
                "p",
                "cpp",
                "int main(){}",
                "x",
                null,
                null,
                null,
                calibrationId,
                new JudgeGateway.JudgeLimits(1, 1, null),
                "DERIVED",
                evidence,
                java.time.Instant.EPOCH,
                DIGEST);
    }

    @Test
    void coreCompileErrorsShowEditorLineNumbers() {
        var ce = new JudgeGateway.JudgeResult(
                "CE",
                null,
                null,
                null,
                "In file included from /w/Main.cpp:1:\n/w/solution.cpp:5:20: error: 'x' was not declared\n",
                null);
        assertEquals(
                "In file included from Main.cpp:1:\nsolution.cpp:3:20: error: 'x' was not declared\n",
                FormalResultMapper.toLifecycleResult(ce, 1, CORE, LANGUAGES).get("message"));
    }

    @Test
    void compilerMessagesDoNotRequireANewlineOrLeakAnUnusableFragment() {
        var ce = new JudgeGateway.JudgeResult("CE", null, null, 0, "/w/solution.cpp:7: error a/b and 2/3", null);
        assertEquals(
                "solution.cpp:5: error a/b and 2/3",
                FormalResultMapper.toLifecycleResult(ce, 1, CORE, LANGUAGES).get("message"));
        for (String raw : List.of("", "   ", "\u001b[31m", "/w/solution.cpp:1")) {
            var empty = new JudgeGateway.JudgeResult("CE", null, null, 0, raw, null);
            var safe = FormalResultMapper.toLifecycleResult(empty, 1, CORE, LANGUAGES);
            assertEquals("CE", safe.get("verdict"));
            assertFalse(safe.containsKey("message"));
        }
        String longMessage = "x".repeat(8191) + "\uD83D\uDC36";
        for (String raw : List.of(longMessage, longMessage + "🌸")) {
            var longCe = new JudgeGateway.JudgeResult("CE", null, null, 0, raw, null);
            assertEquals(
                    longMessage,
                    FormalResultMapper.toLifecycleResult(longCe, 1, CORE, LANGUAGES)
                            .get("message"));
        }
    }

    @Test
    void coreInputsMustCarryTheSolutionItsHashAndThePrefixLineCountTogether() {
        assertTrue(JudgeInputValidator.validSolutionFile(CORE, LANGUAGES));
        assertTrue(JudgeInputValidator.validSolutionFile(ACM, LANGUAGES));
        assertFalse(JudgeInputValidator.validSolutionFile(
                new JudgeInput(
                        "s",
                        "2",
                        "p",
                        "cpp",
                        "d",
                        "x",
                        SOLUTION,
                        Utf8.sha256(SOLUTION),
                        null,
                        "c",
                        new JudgeGateway.JudgeLimits(1, 1, null),
                        "BASE",
                        null,
                        java.time.Instant.EPOCH,
                        DIGEST),
                LANGUAGES));
        assertFalse(JudgeInputValidator.validSolutionFile(
                new JudgeInput(
                        "s",
                        "2",
                        "p",
                        "cpp",
                        "d",
                        "x",
                        SOLUTION,
                        "0".repeat(64),
                        2,
                        "c",
                        new JudgeGateway.JudgeLimits(1, 1, null),
                        "BASE",
                        null,
                        java.time.Instant.EPOCH,
                        DIGEST),
                LANGUAGES));
        assertFalse(JudgeInputValidator.validSolutionFile(
                new JudgeInput(
                        "s",
                        "2",
                        "p",
                        "cpp",
                        "d",
                        "x",
                        null,
                        null,
                        2,
                        "c",
                        new JudgeGateway.JudgeLimits(1, 1, null),
                        "BASE",
                        null,
                        java.time.Instant.EPOCH,
                        DIGEST),
                LANGUAGES));
    }

    private static final JudgeInput ACM = new JudgeInput(
            "s",
            "2",
            "p",
            "cpp",
            "int main(){}",
            "x",
            null,
            null,
            null,
            "c",
            new JudgeGateway.JudgeLimits(1, 1, null),
            "BASE",
            null,
            java.time.Instant.EPOCH,
            DIGEST);

    @Test
    void runtimeOutputIsDiscardedBeforeLifecycleProjection() {
        var json = JsonMapper.builder()
                .disable(tools.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .build();
        var result = json.readValue("""
                {"verdict":"WA","message":"hidden input printed here",
                 "testcaseResults":[{"idx":1,"verdict":"WA","name":"secret name","output":{"stdout":"hidden input"},"diff":{"expected":"secret answer"}}]}
                """, JudgeGateway.JudgeResult.class);
        var safe = FormalResultMapper.toLifecycleResult(result, 3, ACM, LANGUAGES);
        assertEquals(1, safe.get("executedTestcaseCount"));
        assertEquals(0, safe.get("passedTestcaseCount"));
        assertEquals(3, safe.get("testcaseCount"));
        String serialized = json.writeValueAsString(safe);
        assertFalse(serialized.contains("hidden"));
        assertFalse(serialized.contains("secret"));
        assertFalse(safe.containsKey("message"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"PE", "OLE"})
    void presentationAndOutputErrorsRemainProgramResults(String verdict) {
        var safe = FormalResultMapper.toLifecycleResult(
                new JudgeGateway.JudgeResult(
                        verdict, 1L, 1L, null, null, List.of(new JudgeGateway.TestcaseResult(1, verdict, 1L, 1L))),
                1,
                ACM,
                LANGUAGES);
        assertEquals(verdict, safe.get("verdict"));
        assertEquals(0, safe.get("passedTestcaseCount"));
    }

    @Test
    void formalVerdictMustMatchTheWorstExecutedCaseAndScore() {
        var ac = new JudgeGateway.TestcaseResult(1, "AC", 0L, 0L);
        var wa = new JudgeGateway.TestcaseResult(1, "WA", 0L, 0L);
        var re = new JudgeGateway.TestcaseResult(2, "RE", 0L, 0L);
        var ran = new JudgeGateway.TestcaseResult(1, "RAN", 0L, 0L);
        for (var invalid : List.of(
                new JudgeGateway.JudgeResult("AC", 0L, 0L, 100, null, List.of(wa, re)),
                new JudgeGateway.JudgeResult("AC", 0L, 0L, 100, null, List.of(ac)),
                new JudgeGateway.JudgeResult("WA", 0L, 0L, 0, null, List.of(wa, re)),
                new JudgeGateway.JudgeResult("RE", 0L, 0L, 0, null, List.of(ran, re)),
                new JudgeGateway.JudgeResult("CE", null, null, 0, null, List.of(wa)),
                new JudgeGateway.JudgeResult("AC", 0L, 0L, 0),
                new JudgeGateway.JudgeResult("WA", 0L, 0L, 100),
                new JudgeGateway.JudgeResult("RAN", 0L, 0L, 0))) {
            assertThrows(FormalFailure.class, () -> FormalResultMapper.toLifecycleResult(invalid, 2, ACM, LANGUAGES));
        }
        var early = new JudgeGateway.JudgeResult("RE", 0L, 0L, 0, null, List.of(wa, re));
        var summary = FormalResultMapper.toLifecycleResult(early, 3, ACM, LANGUAGES);
        assertEquals("RE", summary.get("verdict"));
        assertEquals(2, summary.get("executedTestcaseCount"));
    }

    @Test
    void compilationDiagnosticsAreBoundedAndUnknownVerdictCannotBecomeAc() {
        var ce = new JudgeGateway.JudgeResult(
                "CE",
                null,
                null,
                null,
                "/private/compiler/Main.cpp:3: error\u001b[31m\u0000\n" + "x".repeat(9000),
                null);
        String message = (String)
                FormalResultMapper.toLifecycleResult(ce, 1, ACM, LANGUAGES).get("message");
        assertTrue(message.length() <= 8192);
        assertFalse(message.contains("/private"));
        assertFalse(message.contains("\u001b"));
        assertThrows(
                FormalFailure.class,
                () -> FormalResultMapper.toLifecycleResult(
                        new JudgeGateway.JudgeResult("UNKNOWN", null, null, null), 1, ACM, LANGUAGES));
        assertThrows(
                FormalFailure.class,
                () -> FormalResultMapper.toLifecycleResult(
                        new JudgeGateway.JudgeResult(
                                "AC",
                                null,
                                null,
                                null,
                                null,
                                List.of(new JudgeGateway.TestcaseResult(2, "AC", null, null))),
                        1,
                        ACM,
                        LANGUAGES));
    }
}
