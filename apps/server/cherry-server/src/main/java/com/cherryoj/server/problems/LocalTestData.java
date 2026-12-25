package com.cherryoj.server.problems;

import com.cherryoj.judgingservice.problem.ProblemTestData;
import com.cherryoj.judgingservice.problem.ProblemTestDataClient;
import com.cherryoj.judgingservice.problem.ProblemTestDataException;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.application.TestDataService;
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
            var result = data.getObject().forJudging(id, digest);
            return new ProblemTestData(
                    result.location(),
                    result.digest(),
                    result.testcaseCount(),
                    result.totalBytes(),
                    result.maxTestcaseIoBytes(),
                    result.limitSetId());
        } catch (ProblemApiException error) {
            throw new ProblemTestDataException(error.code());
        }
    }
}
