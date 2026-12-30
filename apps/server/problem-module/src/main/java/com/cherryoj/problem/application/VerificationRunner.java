package com.cherryoj.problem.application;

import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.judging.VerificationTrial;
import com.cherryoj.contract.judging.VerificationTrial.Batch;
import java.time.Duration;
import java.util.List;

@FunctionalInterface
public interface VerificationRunner {
    Batch run(
            String problemId, VerificationKind kind, String source, List<VerificationTrial> tests, Duration remaining);
}
