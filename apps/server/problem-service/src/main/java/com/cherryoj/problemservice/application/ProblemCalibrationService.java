package com.cherryoj.problemservice.application;

import static com.cherryoj.problemservice.application.ProblemReadinessChecks.*;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.States.CalibrationStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.http.Utf8;
import com.cherryoj.identity.token.CallUser;
import com.cherryoj.problemservice.api.AdminProblemDtos;
import com.cherryoj.problemservice.api.LimitRequests;
import com.cherryoj.problemservice.api.LimitRequests.CalibrateProblemRequest;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.application.ProblemReadinessChecks.PublicationSnapshot;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 校验题目的运行限制与标定条件，调用判题服务并记录审计。 */
@Service
public class ProblemCalibrationService {
    private final ProblemReadinessChecks readiness;
    private final JudgingClient judging;
    private final ProblemAuditWriter audit;
    private final LimitWrites writes;
    private final TransactionTemplate transactions;

    ProblemCalibrationService(
            ProblemReadinessChecks readiness,
            JudgingClient judging,
            ProblemAuditWriter audit,
            LimitWrites writes,
            PlatformTransactionManager transactionManager) {
        this.readiness = readiness;
        this.judging = judging;
        this.audit = audit;
        this.writes = writes;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public AdminProblemDtos.LanguageCalibration calibrate(
            String problemId, CalibrateProblemRequest request, CallUser admin, String traceparent, String actorUserId) {
        try (var lease = writes.claim(problemId)) {
            PublicationSnapshot local = transactions.execute(status -> readiness.load(problemId, false));
            requireActive(local.problem());
            if (localChecks(local).stream().anyMatch(value -> !value.passed())) {
                throw state("题面、样例、语言或测试数据尚未就绪。");
            }
            if (local.languages().stream()
                    .noneMatch(language -> request.languageId().equals(language.languageId()))) {
                throw new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "UNSUPPORTED_LANGUAGE", "当前题目不支持这门语言。");
            }
            LanguageRow selected = selected(local, request.languageId());
            if (languageProblem(local, selected) != null) throw state(languageProblem(local, selected));
            JudgingDtos.Calibration result = judging.calibrate(
                    calibrationRequest(problemId, request, local),
                    local.problem().limitSetId(),
                    admin,
                    traceparent);
            lease.verify();
            CalibrationStatus remoteStatus = calibrationStatus(result.status());
            if (!problemId.equals(result.problemId())
                    || !request.languageId().equals(result.languageId())
                    || !request.kind().equals(result.kind())
                    || (remoteStatus != CalibrationStatus.VALID && remoteStatus != CalibrationStatus.FAILED)) {
                throw invalidResponse();
            }
            Map<String, Object> detail = new LinkedHashMap<>();
            detail.put("calibrationId", result.id());
            detail.put("status", remoteStatus.name());
            detail.put("languageId", request.languageId());
            detail.put("kind", request.kind());
            detail.put("testDataDigest", local.info().digest());
            if (result.benchmarkSummary() != null) {
                detail.put("sourceSha256", result.benchmarkSummary().sourceSha256());
                detail.put("verdict", result.benchmarkSummary().verdict());
            }
            transactions.executeWithoutResult(status -> audit.append(
                    problemId,
                    actorUserId,
                    remoteStatus == CalibrationStatus.VALID ? "PROBLEM_CALIBRATED" : "PROBLEM_CALIBRATION_FAILED",
                    detail));
            return calibration(result);
        }
    }

    public void setLimits(
            String problemId, LimitRequests.SetProblemLimitsRequest request, CallUser admin, String traceparent) {
        try (var lease = writes.claim(problemId)) {
            var current = readiness.requireLimitTarget(problemId, request.languageId(), request.testDataDigest());
            var info = current.info();
            var target = new JudgingDtos.SetProblemLimitsRequest(
                    problemId,
                    request.languageId(),
                    request.kind(),
                    request.cpuNs(),
                    request.memoryBytes(),
                    request.clockNs(),
                    info.digest(),
                    info.testcaseCount(),
                    info.maxTestcaseIoBytes(),
                    request.expectedCalibrationId());
            judging.setLimits(target, current.limitSetId(), admin, traceparent);
            lease.verify();

            // 判题服务已提交。即使题目在调用期间变化，也要先提交本地审计，再向管理员报告冲突。
            ProblemApiException conflict = transactions.execute(status -> {
                var changed = recheckSavedLimits(target);
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("method", "MANUAL");
                detail.put("languageId", request.languageId());
                detail.put("kind", request.kind());
                detail.put("testDataDigest", info.digest());
                detail.put("expectedCalibrationId", request.expectedCalibrationId());
                detail.put("cpuNs", request.cpuNs());
                detail.put("memoryBytes", request.memoryBytes());
                detail.put("clockNs", request.clockNs());
                if (changed != null) detail.put("recheckCode", changed.code());
                audit.append(problemId, admin.id(), "PROBLEM_LIMITS_SET", detail);
                return changed;
            });
            if (conflict != null) throw conflict;
        }
    }

    private ProblemApiException recheckSavedLimits(JudgingDtos.SetProblemLimitsRequest target) {
        try {
            readiness.requireLimitTarget(target.problemId(), target.languageId(), target.testDataDigest());
            return null;
        } catch (ProblemApiException change) {
            // 从未公开过的题目可以连同审计一起删除，此时沿用 404，不能再向已删除的题目追加记录。
            if (change.status() != HttpStatus.CONFLICT) throw change;
            String message = "TEST_DATA_CHANGED".equals(change.code())
                    ? "运行限制已记录，但测试数据已变化。本次限制不适用于新数据，请刷新后重新设置。"
                    : "运行限制已记录。" + change.getMessage();
            return new ProblemApiException(change.status(), change.code(), message);
        }
    }

    public void revokeOverride(JudgingDtos.OverrideRemoval target, CallUser admin, String traceparent) {
        try (var lease = writes.claim(target.problemId())) {
            var current =
                    readiness.requireLimitTarget(target.problemId(), target.languageId(), target.testDataDigest());

            // 不持有本地事务等待远端。判题服务只撤销该指纹下指定的覆盖，撤销与审计原子提交。
            judging.revokeOverride(target, current.limitSetId(), admin, traceparent);
            lease.verify();
            transactions.executeWithoutResult(status -> audit.append(
                    target.problemId(),
                    admin.id(),
                    "PROBLEM_CALIBRATION_OVERRIDE_REVOKED",
                    Map.of(
                            "calibrationId", target.calibrationId(),
                            "languageId", target.languageId(),
                            "testDataDigest", target.testDataDigest())));
        }
    }

    public JudgingDtos.LanguageLimitsList limits(String problemId, CallUser admin, String traceparent) {
        PublicationSnapshot local = transactions.execute(status -> readiness.load(problemId, false));
        if (local.info() == null)
            throw new ProblemApiException(HttpStatus.NOT_FOUND, "TEST_DATA_NOT_FOUND", local.dataProblem());
        var ids = local.languages().stream().map(LanguageRow::languageId).toList();
        var response = judging.limits(
                problemId,
                ids,
                local.info().digest(),
                local.info().maxTestcaseIoBytes(),
                local.problem().limitSetId(),
                admin,
                traceparent);
        orderedLanguageRows(
                ids, response == null ? null : response.languages(), JudgingDtos.LanguageLimits::languageId);
        return response;
    }

    /**
     * CORE 的参考解要配合驱动文件、并加上该语言的前缀才能跑；ACM 原样发送。合并规则见 contracts/judge-input.schema.json：
     * 用户文件 = 前缀 + 核心代码，前缀行数 = 前缀中换行符的个数。
     */
    private static JudgingDtos.CalibrationRequest calibrationRequest(
            String problemId, CalibrateProblemRequest request, PublicationSnapshot local) {
        boolean core = local.problem().codeMode() == CodeMode.CORE;
        if (!Utf8.fits(
                request.referenceSource(),
                core ? ExecutionLimits.MAX_SOURCE_BYTES : ExecutionLimits.MAX_DRIVER_BYTES)) {
            throw new ProblemApiException(
                    HttpStatus.UNPROCESSABLE_CONTENT,
                    "VALIDATION_FAILED",
                    core ? "参考核心代码最多 256 KiB。" : "参考程序最多 1 MiB。");
        }
        String prefix = core ? local.prefixes().get(request.languageId()).solutionPrefix() : null;
        String main = core ? selected(local, request.languageId()).judgeTemplate() : request.referenceSource();
        if (core
                && (!Utf8.fits(prefix, ExecutionLimits.MAX_PREFIX_BYTES)
                        || !Utf8.fits(main, ExecutionLimits.MAX_DRIVER_BYTES))) {
            throw state("请检查该语言的前缀和驱动代码，分别不得超过 64 KiB 和 1 MiB。");
        }
        return new JudgingDtos.CalibrationRequest(
                problemId,
                request.languageId(),
                request.kind(),
                local.problem().testDataLocation(),
                local.info().digest(),
                local.info().testcaseCount(),
                request.cpuNs(),
                request.memoryBytes(),
                request.clockNs(),
                main,
                core ? prefix + request.referenceSource() : null,
                core ? lineCount(prefix) : null);
    }

    private static int lineCount(String prefix) {
        return (int) prefix.chars().filter(character -> character == '\n').count();
    }

    private static LanguageRow selected(PublicationSnapshot local, String languageId) {
        return local.languages().stream()
                .filter(language -> language.languageId().equals(languageId))
                .findFirst()
                .orElseThrow();
    }

    private static AdminProblemDtos.LanguageCalibration calibration(JudgingDtos.Calibration value) {
        try {
            AdminProblemDtos.BenchmarkSummary summary = value.benchmarkSummary() == null
                    ? null
                    : new AdminProblemDtos.BenchmarkSummary(
                            value.benchmarkSummary().sourceSha256(),
                            JudgeVerdict.valueOf(value.benchmarkSummary().verdict()),
                            value.benchmarkSummary().maxCpuNs(),
                            value.benchmarkSummary().maxMemoryBytes(),
                            value.benchmarkSummary().maxClockNs());
            return new AdminProblemDtos.LanguageCalibration(
                    value.id(),
                    value.problemId(),
                    value.languageId(),
                    value.kind(),
                    calibrationStatus(value.status()),
                    value.cpuNs(),
                    value.memoryBytes(),
                    value.clockNs(),
                    value.testDataDigest(),
                    summary,
                    value.errorMessage(),
                    value.createdAt(),
                    value.updatedAt(),
                    value.rowVersion());
        } catch (ProblemApiException error) {
            throw error;
        } catch (RuntimeException error) {
            throw invalidResponse();
        }
    }

    private static CalibrationStatus calibrationStatus(String value) {
        try {
            return CalibrationStatus.valueOf(value);
        } catch (RuntimeException error) {
            throw invalidResponse();
        }
    }
}
