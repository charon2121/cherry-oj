package com.cherryoj.problemservice.application;

import static com.cherryoj.problemservice.api.AdminProblemDtos.CodeMode;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.JudgeTarget;
import com.cherryoj.problemservice.storage.TestDataStore;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionOperations;
import tools.jackson.databind.json.JsonMapper;

class ProblemJudgeSnapshotServiceTests {
    private static final String LOCATION = "/srv/problem/p";
    private static final JudgeTarget ACM = new JudgeTarget("p", "A+B", CodeMode.ACM, LOCATION, "cpp", null, null);
    private final AdminProblemMapper problems = mock(AdminProblemMapper.class);
    private final TestDataStore data = mock(TestDataStore.class);
    private final ProblemJudgeSnapshotService service = new ProblemJudgeSnapshotService(problems, data);

    @Test
    void onlyAPublicActiveAllowedProblemWithReadableTestDataBecomesASubmissionSnapshot() throws Exception {
        assertEquals(
                "PROBLEM_NOT_AVAILABLE",
                assertThrows(ProblemApiException.class, () -> service.resolve("p", "cpp"))
                        .code());
        when(problems.findJudgeTarget("p", "java"))
                .thenReturn(new JudgeTarget("p", "A+B", CodeMode.ACM, LOCATION, null, null, null));
        assertEquals(
                "UNSUPPORTED_LANGUAGE",
                assertThrows(ProblemApiException.class, () -> service.resolve("p", "java"))
                        .code());

        when(problems.findJudgeTarget("p", "cpp")).thenReturn(ACM);
        when(data.describe("p", LOCATION))
                .thenThrow(new TestDataStore.AssetException(TestDataStore.Kind.NOT_FOUND, "TEST_DATA_NOT_FOUND"))
                .thenReturn(new TestDataStore.Info("a".repeat(64), 3, 10L, 4L, null));
        assertThrows(ProblemApiException.class, () -> service.resolve("p", "cpp"));
        var snapshot = service.resolve("p", "cpp");
        assertEquals("p", snapshot.problemId());
        assertEquals("A+B", snapshot.problemTitle());
        assertEquals("ACM", snapshot.codeMode());
        assertFalse(snapshot.toString().contains(LOCATION));
    }

    @Test
    void aCoreSnapshotCarriesTheDriverAndThePrefixButNeverPrintsThem() {
        String driver = "#include \"solution.cpp\"\nint main() { /* driver-canary */ }\n";
        String prefix = "#include <bits/stdc++.h>\nusing namespace std;\n";
        var target = new JudgeTarget("p", "A+B", CodeMode.CORE, LOCATION, "cpp", driver, prefix);
        when(problems.findJudgeTarget("p", "cpp")).thenReturn(target);

        var snapshot = service.resolve("p", "cpp");
        assertEquals("CORE", snapshot.codeMode());
        assertEquals(driver, snapshot.judgeTemplate());
        assertEquals(prefix, snapshot.solutionPrefix());
        assertFalse(snapshot.toString().contains("driver-canary"));
        assertFalse(target.toString().contains("driver-canary"));
    }

    @Test
    void aCoreProblemWithoutADriverOrPrefixIsUnavailable() {
        when(problems.findJudgeTarget("p", "cpp"))
                .thenReturn(new JudgeTarget("p", "A+B", CodeMode.CORE, LOCATION, "cpp", null, "prefix"))
                .thenReturn(new JudgeTarget("p", "A+B", CodeMode.CORE, LOCATION, "cpp", "  \t", "prefix"))
                .thenReturn(new JudgeTarget("p", "A+B", CodeMode.CORE, LOCATION, "cpp", "driver", null));
        for (int i = 0; i < 3; i++) assertThrows(ProblemApiException.class, () -> service.resolve("p", "cpp"));
    }

    @Test
    void anAcmSnapshotSerializesWithoutCoreFields() {
        when(problems.findJudgeTarget("p", "cpp")).thenReturn(ACM);
        String json = JsonMapper.builder().build().writeValueAsString(service.resolve("p", "cpp"));
        assertFalse(json.contains("judgeTemplate"), json);
        assertFalse(json.contains("solutionPrefix"), json);
    }

    @Test
    void aProblemWithoutTestDataIsUnavailable() {
        when(problems.findJudgeTarget("p", "cpp"))
                .thenReturn(new JudgeTarget("p", "A+B", CodeMode.ACM, null, "cpp", null, null));
        assertThrows(ProblemApiException.class, () -> service.resolve("p", "cpp"));
    }

    @Test
    void diskMetadataReadRunsOutsideReadOnlyDatabaseTransaction() throws Exception {
        var inTransaction = new AtomicBoolean(false);
        var txOps = new TransactionOperations() {
            @Override
            public <T> T execute(TransactionCallback<T> action) {
                inTransaction.set(true);
                try {
                    return action.doInTransaction(new SimpleTransactionStatus());
                } finally {
                    inTransaction.set(false);
                }
            }
        };
        var txService = new ProblemJudgeSnapshotService(problems, data, txOps);
        when(problems.findJudgeTarget("p", "cpp")).thenAnswer(inv -> {
            assertEquals(true, inTransaction.get(), "DB query should run inside read-only transaction");
            return ACM;
        });
        when(data.describe("p", LOCATION)).thenAnswer(inv -> {
            assertFalse(inTransaction.get(), "disk describe must run after DB transaction closes");
            return new TestDataStore.Info("a".repeat(64), 3, 10L, 4L, null);
        });
        assertEquals("p", txService.resolve("p", "cpp").problemId());
        org.mockito.Mockito.verify(data).describe("p", LOCATION);
    }
}
