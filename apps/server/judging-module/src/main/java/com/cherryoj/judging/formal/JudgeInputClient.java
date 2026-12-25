package com.cherryoj.judging.formal;

import com.cherryoj.contract.judging.JudgeInput;

public interface JudgeInputClient {
    JudgeInput get(String submissionId, String traceParent);
}
