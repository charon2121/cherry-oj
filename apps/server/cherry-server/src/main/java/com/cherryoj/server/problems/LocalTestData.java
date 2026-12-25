package com.cherryoj.server.problems;

import com.cherryoj.contract.judging.ProblemTestData;
import com.cherryoj.judging.problem.ProblemTestDataClient;
import com.cherryoj.judging.problem.ProblemTestDataException;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.application.TestDataService;
import org.springframework.beans.factory.ObjectProvider;

final class LocalTestData implements ProblemTestDataClient {
    // 标定需要回读数据，数据换入又需要准备限制。延迟到操作时才解析对方的应用服务。
    private final ObjectProvider<TestDataService> data;

    LocalTestData(ObjectProvider<TestDataService> data) {
        this.data = data;
    }

    @Override
    public ProblemTestData current(String problemId, String traceParent) {
        return read(problemId, null);
    }

    @Override
    public ProblemTestData byDigest(String problemId, String digest, String traceParent) {
        if (digest == null) throw new ProblemTestDataException("TEST_DATA_NOT_FOUND");
        return read(problemId, digest);
    }

    private ProblemTestData read(String id, String digest) {
        try {
            return data.getObject().forJudging(id, digest);
        } catch (ProblemApiException error) {
            throw new ProblemTestDataException(error.code());
        }
    }
}
