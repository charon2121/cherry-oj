package com.cherryoj.judging.limits;

import com.cherryoj.contract.judging.JudgingDtos.CalibrationRequest;
import com.cherryoj.contract.judging.JudgingDtos.SetProblemLimitsRequest;

/** 手动设置、复用和标定共用的直接限制。持久化与审计无须接收参考源码。 */
public record LimitSetting(
        String problemId,
        String languageId,
        String kind,
        String testDataDigest,
        long cpuNs,
        long memoryBytes,
        Long clockNs) {
    public static LimitSetting from(SetProblemLimitsRequest r) {
        return new LimitSetting(
                r.problemId(), r.languageId(), r.kind(), r.testDataDigest(), r.cpuNs(), r.memoryBytes(), r.clockNs());
    }

    public static LimitSetting from(CalibrationRequest r) {
        return new LimitSetting(
                r.problemId(), r.languageId(), r.kind(), r.testDataDigest(), r.cpuNs(), r.memoryBytes(), r.clockNs());
    }
}
