package com.cherryoj.judgingservice.limits;

/** 手动设置、复用和标定共用的直接限制。持久化与审计无须接收参考源码。 */
public record LimitSetting(
        String problemId,
        String languageId,
        String kind,
        String testDataDigest,
        long cpuNs,
        long memoryBytes,
        Long clockNs) {}
