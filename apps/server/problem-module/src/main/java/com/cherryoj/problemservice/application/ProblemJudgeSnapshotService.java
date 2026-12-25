package com.cherryoj.problemservice.application;

import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.storage.TestDataStore;
import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ProblemJudgeSnapshotService {
    private final AdminProblemMapper problems;
    private final TestDataStore testData;
    private final TransactionOperations readOnlyTransaction;

    @Autowired
    public ProblemJudgeSnapshotService(
            AdminProblemMapper problems, TestDataStore testData, PlatformTransactionManager transactionManager) {
        this(problems, testData, readOnly(transactionManager));
    }

    private static TransactionTemplate readOnly(PlatformTransactionManager transactionManager) {
        var template = new TransactionTemplate(transactionManager);
        template.setReadOnly(true);
        template.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        return template;
    }

    ProblemJudgeSnapshotService(AdminProblemMapper problems, TestDataStore testData) {
        this(problems, testData, TransactionOperations.withoutTransaction());
    }

    ProblemJudgeSnapshotService(
            AdminProblemMapper problems, TestDataStore testData, TransactionOperations readOnlyTransaction) {
        this.problems = problems;
        this.testData = testData;
        this.readOnlyTransaction = readOnlyTransaction;
    }

    public ProblemJudgeSnapshot resolve(String problemId, String languageId) {
        // 仅在只读事务内读取数据库元数据，事务提交释放连接后再读磁盘 testdata.json，避免慢磁盘占住连接池。
        var row = readOnlyTransaction.execute(status -> problems.findJudgeTarget(problemId, languageId));
        if (row == null) throw unavailable();
        if (!languageId.equals(row.languageId()))
            throw new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "UNSUPPORTED_LANGUAGE", "当前题目不支持这门语言。");
        if (row.testDataLocation() == null) throw unavailable();
        boolean core = row.codeMode() == CodeMode.CORE;
        if (core && (row.judgeTemplate() == null || row.judgeTemplate().isBlank() || row.solutionPrefix() == null))
            throw unavailable();
        try {
            testData.describe(row.problemId(), row.testDataLocation());
        } catch (TestDataStore.AssetException error) {
            throw unavailable();
        }
        return new ProblemJudgeSnapshot(
                row.problemId(),
                row.title(),
                languageId,
                row.codeMode().name(),
                core ? row.judgeTemplate() : null,
                core ? row.solutionPrefix() : null);
    }

    public record FreezeCheck(long maxIoBytes, java.util.function.Supplier<String> lockAndReadLimitSet) {}

    /** 在事务外读不可变的清单，提交事务内只锁定并核对目录、题目和语言。 */
    public FreezeCheck prepareFreeze(ProblemJudgeSnapshot expected, String digest) {
        var id = expected.problemId();
        var language = expected.languageId();
        var row = problems.findJudgeTarget(id, language);
        if (row == null
                || row.testDataLocation() == null
                || !language.equals(row.languageId())
                || !row.title().equals(expected.problemTitle())
                || !row.codeMode().name().equals(expected.codeMode())
                || !java.util.Objects.equals(row.judgeTemplate(), expected.judgeTemplate())
                || !java.util.Objects.equals(row.solutionPrefix(), expected.solutionPrefix())) throw unavailable();
        try {
            var info = testData.describe(id, row.testDataLocation());
            if (!digest.equals(info.digest())) throw unavailable();
            return new FreezeCheck(info.maxTestcaseIoBytes(), () -> {
                var locked = problems.findLimitTarget(id, language);
                if (locked == null || !row.equals(problems.lockJudgeTarget(id, language))) throw unavailable();
                return locked.limitSetId();
            });
        } catch (TestDataStore.AssetException missing) {
            throw unavailable();
        }
    }

    private static ProblemApiException unavailable() {
        return new ProblemApiException(HttpStatus.NOT_FOUND, "PROBLEM_NOT_AVAILABLE", "题目当前不可提交。");
    }

    /**
     * 契约见 contracts/problem-judge-snapshot.schema.json；测试数据地址不在这里，由 判题模块 判题时另取。
     * judgeTemplate（驱动代码）与 solutionPrefix 只在 CORE 出现，ACM 时连字段都不能有，所以 null 不序列化；
     * 驱动代码不得写进日志，toString 不带它们。
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ProblemJudgeSnapshot(
            String problemId,
            String problemTitle,
            String languageId,
            String codeMode,
            String judgeTemplate,
            String solutionPrefix) {
        @Override
        public String toString() {
            return "ProblemJudgeSnapshot[problemId=" + problemId + ", languageId=" + languageId + ", codeMode="
                    + codeMode + "]";
        }
    }
}
