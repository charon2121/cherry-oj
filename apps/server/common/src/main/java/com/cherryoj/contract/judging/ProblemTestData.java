package com.cherryoj.contract.judging;

import com.fasterxml.jackson.annotation.JsonInclude;

/** 判题读取的当前或指定指纹的测试数据，见 contracts/problem-test-data.schema.json。 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ProblemTestData(
        String location,
        String digest,
        int testcaseCount,
        long totalBytes,
        long maxTestcaseIoBytes,
        String limitSetId) {}
