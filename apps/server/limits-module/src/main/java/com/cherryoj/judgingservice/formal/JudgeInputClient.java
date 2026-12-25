package com.cherryoj.judgingservice.formal;

public interface JudgeInputClient {
    JudgeInput get(String submissionId, String traceParent);

    boolean testDataInUse(String problemId, String testDataDigest, String traceParent);
}
