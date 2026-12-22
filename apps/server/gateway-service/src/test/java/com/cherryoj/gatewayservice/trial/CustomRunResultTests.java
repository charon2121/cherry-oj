package com.cherryoj.gatewayservice.trial;

import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.gatewayservice.api.ApiProblemException;
import com.cherryoj.gatewayservice.trial.CustomRunController.Limits;
import com.cherryoj.gatewayservice.trial.CustomRunController.Output;
import com.cherryoj.gatewayservice.trial.CustomRunController.Request;
import com.cherryoj.gatewayservice.trial.CustomRunController.Result;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CustomRunResultTests {
    private static final Request REQUEST = new Request(UUID.randomUUID(), "cpp", "int main(){}", "");
    private static final Output EMPTY = new Output("", 0, false);

    @Test
    void aCoreLocationCanGrowOnlyInStderr() {
        var mapped = new Output("[预置代码]:1\n", 15, false);
        var result = result(EMPTY, mapped);
        assertSame(result, CustomRunController.validate(result, REQUEST));
        assertThrows(ApiProblemException.class, () -> CustomRunController.validate(result(mapped, EMPTY), REQUEST));
    }

    @Test
    void mappedStderrStillHasADisplayLimitAndANonnegativeCount() {
        var tooLong = new Output("🌸".repeat(ExecutionLimits.MAX_OUTPUT_BYTES / 4) + "x", 15, true);
        assertThrows(ApiProblemException.class, () -> CustomRunController.validate(result(EMPTY, tooLong), REQUEST));
        assertThrows(
                ApiProblemException.class,
                () -> CustomRunController.validate(result(EMPTY, new Output("", -1, false)), REQUEST));
    }

    private static Result result(Output stdout, Output stderr) {
        return new Result(
                REQUEST.problemId(),
                REQUEST.languageId(),
                "RUNTIME_ERROR",
                1L,
                2L,
                stdout,
                stderr,
                null,
                new Limits(10, 20, 100));
    }
}
