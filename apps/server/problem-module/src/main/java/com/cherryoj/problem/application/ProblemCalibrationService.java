package com.cherryoj.problem.application;

import static com.cherryoj.problem.application.ProblemReadinessChecks.*;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.JudgeVerdict;
import com.cherryoj.contract.States.CalibrationStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.contract.judging.JudgingDtos;
import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.AdminProblemDtos;
import com.cherryoj.problem.api.LimitRequests;
import com.cherryoj.problem.api.LimitRequests.CalibrateProblemRequest;
import com.cherryoj.problem.api.ProblemApiException;
import com.cherryoj.problem.application.ProblemReadinessChecks.PublicationSnapshot;
import com.cherryoj.problem.domain.Sha256;
import com.cherryoj.problem.integration.judging.JudgingClient;
import com.cherryoj.problem.persistence.AdminProblemRows.LanguageRow;
import com.cherryoj.text.Utf8;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 校验题目的运行限制与标定条件，调用判题模块并记录审计。 */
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
            String problemId, CalibrateProblemRequest request, String admin, String traceparent) {
        return calibrate(problemId, request, admin, traceparent, null);
    }

    public record DraftApproval(
            long rowVersion, String testDataDigest, String languageDigest, List<String> effectiveLimits) {}

    public DraftApproval reviewDraft(String problemId, String admin) {
        return transactions.execute(tx -> review(problemId, admin, readiness.load(problemId, false)));
    }

    private DraftApproval review(String problemId, String admin, PublicationSnapshot local) {
        requireActive(local.problem());
        if (local.problem().visibility() != Visibility.PRIVATE || local.info() == null)
            throw state("标定前请准备在用私有题和测试数据。");
        var bindings = new StringBuilder();
        for (var language : local.languages()) {
            var prefix = local.prefixes().get(language.languageId());
            bindings.append(language.languageId())
                    .append(Sha256.hex(java.util.Objects.toString(language.judgeTemplate(), "")))
                    .append(Sha256.hex(prefix == null ? "" : prefix.solutionPrefix()));
        }
        var records = limits(problemId, admin).languages().stream()
                .map(l -> l.languageId() + "=" + java.util.Objects.toString(l.calibrationId(), "NONE"))
                .toList();
        return new DraftApproval(
                local.problem().rowVersion(), local.info().digest(), Sha256.hex(bindings.toString()), records);
    }

    public AdminProblemDtos.LanguageCalibration calibrate(
            String problemId,
            CalibrateProblemRequest request,
            String admin,
            String traceparent,
            DraftApproval approval) {
        return calibrate(problemId, request, admin, traceparent, approval, () -> {});
    }

    public AdminProblemDtos.LanguageCalibration calibrate(
            String problemId,
            CalibrateProblemRequest request,
            String admin,
            String traceparent,
            DraftApproval approval,
            Runnable guard) {
        try (var lease = writes.claim(problemId)) {
            PublicationSnapshot local = transactions.execute(status -> {
                var loaded = readiness.load(problemId, false);
                if (approval != null && !approval.equals(review(problemId, admin, loaded))) throw conflict();
                return loaded;
            });
            requireActive(local.problem());
            if (localChecks(local).stream().anyMatch(value -> !value.passed())) {
                throw state("题面、样例、语言或测试数据尚未就绪。");
            }
            if (local.languages().stream()
                    .noneMatch(language -> request.languageId().equals(language.languageId()))) {
                throw new ProblemApiException(FailureKind.INVALID, "UNSUPPORTED_LANGUAGE", "当前题目不支持这门语言。");
            }
            LanguageRow selected = selected(local, request.languageId());
            if (languageProblem(local, selected) != null) throw state(languageProblem(local, selected));
            JudgingDtos.Calibration result = judging.calibrate(
                    calibrationRequest(problemId, request, local),
                    local.problem().limitSetId(),
                    admin,
                    traceparent,
                    () -> {
                        if (approval == null) return true;
                        guard.run();
                        // 跑标程不阻塞后台编辑。生效事务内再锁定题目，防止迟到的结果覆盖已变更或公开的版本。
                        var current = readiness.load(problemId, true);
                        return !Thread.currentThread().isInterrupted()
                                && current.problem().equals(local.problem())
                                && current.languages().equals(local.languages())
                                && current.prefixes().equals(local.prefixes())
                                && current.info() != null
                                && approval.testDataDigest()
                                        .equals(current.info().digest());
                    });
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
                    admin,
                    remoteStatus == CalibrationStatus.VALID ? "PROBLEM_CALIBRATED" : "PROBLEM_CALIBRATION_FAILED",
                    detail));
            return calibration(result);
        }
    }

    /** 与实际生效操作共用事务。在题目锁内重读，防止确认后换题面、改数据或替换限制。 */
    public void setDraftLimits(
            String problemId, LimitRequests.SetProblemLimitsRequest request, String admin, DraftApproval expected) {
        transactions.executeWithoutResult(tx -> {
            requireApproval(problemId, admin, expected);
            setLimits(problemId, request, admin, null);
        });
    }

    public void checkPublicationApproval(String problemId, String admin, DraftApproval expected) {
        transactions.executeWithoutResult(tx -> {
            try (var lease = writes.claim(problemId)) {
                requireApproval(problemId, admin, expected);
                lease.verify();
            }
        });
    }

    private void requireApproval(String problemId, String admin, DraftApproval expected) {
        if (!review(problemId, admin, readiness.load(problemId, true)).equals(expected)) throw conflict();
    }

    public void setLimits(
            String problemId, LimitRequests.SetProblemLimitsRequest request, String admin, String traceparent) {
        try (var lease = writes.claim(problemId)) {
            var current = readiness.requireLimitTarget(problemId, request.languageId(), request.testDataDigest());
            var info = current.info();
            var target = new JudgingDtos.SetProblemLimitsRequest(
                    problemId,
                    info.testcaseCount(),
                    info.maxTestcaseIoBytes(),
                    request.languageId(),
                    request.kind(),
                    request.cpuNs(),
                    request.memoryBytes(),
                    request.clockNs(),
                    info.digest(),
                    request.expectedCalibrationId());
            judging.setLimits(target, current.limitSetId(), admin, traceparent);
            lease.verify();

            // 判题模块已提交限制。即使题目在调用期间变化，也要先提交题目审计，再向管理员报告冲突。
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
                audit.append(problemId, admin, "PROBLEM_LIMITS_SET", detail);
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
            if (change.kind() != FailureKind.CONFLICT) throw change;
            String message = "TEST_DATA_CHANGED".equals(change.code())
                    ? "运行限制已记录，但测试数据已变化。本次限制不适用于新数据，请刷新后重新设置。"
                    : "运行限制已记录。" + change.getMessage();
            return new ProblemApiException(change.kind(), change.code(), message);
        }
    }

    public void revokeOverride(JudgingDtos.OverrideRemoval target, String admin, String traceparent) {
        try (var lease = writes.claim(target.problemId())) {
            var current =
                    readiness.requireLimitTarget(target.problemId(), target.languageId(), target.testDataDigest());

            // 判题模块只撤销该指纹下指定的覆盖，撤销与审计原子提交。
            judging.revokeOverride(target, current.limitSetId(), admin, traceparent);
            lease.verify();
            transactions.executeWithoutResult(status -> audit.append(
                    target.problemId(),
                    admin,
                    "PROBLEM_CALIBRATION_OVERRIDE_REVOKED",
                    Map.of(
                            "calibrationId", target.calibrationId(),
                            "languageId", target.languageId(),
                            "testDataDigest", target.testDataDigest())));
        }
    }

    public JudgingDtos.LanguageLimitsList limits(String problemId, String admin) {
        PublicationSnapshot local = transactions.execute(status -> readiness.load(problemId, false));
        if (local.info() == null)
            throw new ProblemApiException(FailureKind.NOT_FOUND, "TEST_DATA_NOT_FOUND", local.dataProblem());
        var ids = local.languages().stream().map(LanguageRow::languageId).toList();
        var response = judging.limits(
                problemId,
                ids,
                local.info().digest(),
                local.info().maxTestcaseIoBytes(),
                local.problem().limitSetId(),
                admin);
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
                    FailureKind.INVALID, "VALIDATION_FAILED", core ? "参考核心代码最多 256 KiB。" : "参考程序最多 1 MiB。");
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
