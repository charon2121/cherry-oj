package com.cherryoj.judging.problem;

import com.cherryoj.contract.judging.ProblemTestData;

/** 由题目模块解析当前数据，或读取已冻结指纹对应的地址。 */
public interface ProblemTestDataClient {
    /** 取不到（题目没有数据、服务不可用、响应不合法）一律抛 {@link ProblemTestDataException}。 */
    ProblemTestData current(String problemId, String traceParent);

    ProblemTestData byDigest(String problemId, String digest, String traceParent);
}
