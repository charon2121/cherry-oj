package com.cherryoj.problemservice.application;

import com.cherryoj.persistence.UuidV7;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** 对同题的限制写入与公开数据切换互斥。每次认领和释放都是独立短语句，不持有数据库连接等远端。 */
@Component
public final class LimitWrites {
    private static final Logger LOG = LoggerFactory.getLogger(LimitWrites.class);
    private final AdminProblemMapper problems;
    private final UuidV7 ids;
    private final long seconds;

    LimitWrites(
            AdminProblemMapper problems,
            UuidV7 ids,
            @Value("${cherry.problem.judging.request-timeout}") Duration timeout) {
        this.problems = problems;
        this.ids = ids;
        // 给本地校验和提交留出余量，进程崩溃后按数据库时钟自动允许重新认领。
        this.seconds = timeout.plusMinutes(1).toSeconds();
    }

    Lease claim(String problemId) {
        String token = ids.next().toString();
        if (problems.claimLimitWrite(problemId, token, seconds) == 1) return new Lease(problemId, token);
        if (problems.findProblem(problemId) == null) {
            throw new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_FOUND", "题目不存在。");
        }
        throw conflict();
    }

    private static ProblemApiException conflict() {
        return new ProblemApiException(HttpStatus.CONFLICT, "JUDGING_STATE_CONFLICT", "运行限制正在更新或已变化，请刷新后重试。");
    }

    final class Lease implements AutoCloseable {
        private final String problemId;
        private final String token;

        private Lease(String problemId, String token) {
            this.problemId = problemId;
            this.token = token;
        }

        void verify() {
            if (!problems.ownsLimitWrite(problemId, token)) throw conflict();
        }

        @Override
        public void close() {
            try {
                problems.releaseLimitWrite(problemId, token);
            } catch (DataAccessException failure) {
                // 已提交的切换不应因释放失败被误报为未生效。数据库时间到期后即可再次认领。
                LOG.warn("problem.limit_write.release_failed problemId={}", problemId, failure);
            }
        }
    }
}
