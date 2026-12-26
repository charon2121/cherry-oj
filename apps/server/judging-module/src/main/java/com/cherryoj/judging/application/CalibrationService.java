package com.cherryoj.judging.application;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.judging.JudgingDtos.BenchmarkSummary;
import com.cherryoj.contract.judging.JudgingDtos.Calibration;
import com.cherryoj.contract.judging.JudgingDtos.CalibrationRequest;
import com.cherryoj.contract.judging.JudgingDtos.OverrideRemoval;
import com.cherryoj.contract.judging.JudgingDtos.PrepareLimitsRequest;
import com.cherryoj.contract.judging.JudgingDtos.SetProblemLimitsRequest;
import com.cherryoj.error.FailureKind;
import com.cherryoj.id.UuidV7;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.JudgingReadinessService.Resolution;
import com.cherryoj.judging.config.JudgingProperties;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.judging.limits.LimitModel;
import com.cherryoj.judging.limits.LimitSetting;
import com.cherryoj.judging.limits.PlatformLimits;
import com.cherryoj.judging.persistence.JudgingRepository;
import com.cherryoj.judging.persistence.JudgingRepository.CalibrationRow;
import com.cherryoj.judging.problem.ProblemTestDataClient;
import com.cherryoj.judging.problem.ProblemTestDataException;
import com.cherryoj.text.Utf8;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

@Service
public class CalibrationService {
    private static final int MAX_SAFE_ERROR = 128;
    private final JudgeNodeRouter router;
    private final JudgingRepository repository;
    private final JudgeGateway judge;
    private final UuidV7 ids;
    private final Clock clock;
    private final ObjectMapper json;
    private final TransactionTemplate transactions;
    private final PlatformLimits platform;
    private final LanguageCatalog languages;
    private final JudgingReadinessService readiness;
    private final ProblemTestDataClient testData;
    private final JudgingProperties judging;

    public CalibrationService(
            JudgingRepository repository,
            JudgeGateway judge,
            UuidV7 ids,
            Clock clock,
            ObjectMapper json,
            PlatformTransactionManager transactionManager,
            JudgeNodeRouter router,
            PlatformLimits platform,
            LanguageCatalog languages,
            JudgingReadinessService readiness,
            ProblemTestDataClient testData,
            JudgingProperties judging) {
        this.judging = judging;
        this.repository = repository;
        this.platform = platform;
        this.languages = languages;
        this.readiness = readiness;
        this.testData = testData;
        this.router = router;
        this.judge = judge;
        this.ids = ids;
        this.clock = clock;
        this.json = json;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public void prepareLimits(PrepareLimitsRequest request, String actorId, String traceId) {
        if (request.limitSetId().equals(request.previousLimitSetId())
                || request.baseDigest().equals(request.testDataDigest())) throw preparationConflict();
        try {
            transactions.executeWithoutResult(status -> copyLimits(request, actorId, traceId));
        } catch (DuplicateKeyException | PessimisticLockingFailureException conflict) {
            throw preparationConflict();
        }
    }

    // 只锁当前组的基准和开放语言。题目模块同时切换数据地址和限制组号后，新组才生效。
    private void copyLimits(PrepareLimitsRequest request, String actorId, String traceId) {
        var expected = new HashSet<>(request.calibrationIds());
        var direct = new ArrayList<CalibrationRow>();
        for (var row : readiness.lockForPreparation(request)) {
            if (row.baseCurrent() && !request.languageIds().contains(row.base().languageId()))
                throw preparationConflict();
            if (row.effective() == null) continue;
            if (row.direct()) {
                if (!expected.remove(row.effective().id())) throw preparationConflict();
                direct.add(row.effective());
            }
            // 推导只用新数据的 IO 规模。与正式提交共用上限、计算及截止时间，不要求当前有节点在线。
            var limits = readiness.resolveLimits(row, request.maxTestcaseIoBytes());
            try {
                requireAllowedLimits(
                        row.languageId(),
                        limits.limitSource(),
                        limits.cpuNs(),
                        limits.memoryBytes(),
                        limits.clockNs(),
                        request.testcaseCount());
            } catch (ArithmeticException | IllegalArgumentException | JudgingApiException invalid) {
                throw preparationConflict();
            }
        }
        if (!expected.isEmpty()
                || direct.isEmpty()
                || repository.limitSetExists(request.problemId(), request.limitSetId())) throw preparationConflict();
        checkRunningCalibrations(request, actorId, traceId);
        for (var row : direct) {
            var id = ids.next().toString();
            var setting = new LimitSetting(
                    request.problemId(),
                    row.languageId(),
                    row.kind(),
                    request.testDataDigest(),
                    row.cpuNs(),
                    row.memoryBytes(),
                    row.clockNs());
            repository.insertManualLimits(id, request.limitSetId(), setting, actorId, null, now());
            var detail = new Prepared(
                    setting.problemId(),
                    request.limitSetId(),
                    row.id(),
                    setting.testDataDigest(),
                    setting.languageId(),
                    setting.kind());
            audit(id, actorId, "MANUAL_LIMITS_PREPARED", traceId, detail);
        }
    }

    // 公开题换数据时可能仍有标定在执行。与标定落库同序锁定基准、覆盖、RUNNING 行。
    // 崩溃遗留的执行在本事务内置为失败，迟到结果无法通过 RUNNING → VALID 条件更新。
    private void checkRunningCalibrations(PrepareLimitsRequest request, String actorId, String traceId) {
        var running = repository.lockRunningCalibrations(
                request.problemId(), request.previousLimitSetId(), request.baseDigest());
        var now = now();
        var cutoff = now.minus(judging.judgeTimeout());
        for (var row : running) {
            if (row.createdAt().isAfter(cutoff)) throw preparationConflict();
            if (repository.markCalibrationFailed(row.id(), null, "CALIBRATION_EXPIRED", now) != 1)
                throw preparationConflict();
            audit(
                    row.id(),
                    actorId,
                    "CALIBRATION_FAILED",
                    traceId,
                    new Expired(row.id(), row.problemId(), "CALIBRATION_EXPIRED"));
        }
    }

    private static JudgingApiException preparationConflict() {
        return conflict("JUDGING_STATE_CONFLICT", "无法确认原运行限制或新数据的执行预算，请核对后重试。");
    }

    public void setLimits(SetProblemLimitsRequest request, String actorId, String traceId) {
        setLimits(request, actorId, traceId, null);
    }

    public void setLimits(SetProblemLimitsRequest request, String actorId, String traceId, String limitSetId) {
        var setting = LimitSetting.from(request);
        var before = prepare(setting, request.testcaseCount(), limitSetId);
        var effective = before.effective();
        if (!Objects.equals(request.expectedCalibrationId(), effective == null ? null : effective.id())) {
            throw changed();
        }
        try {
            transactions.executeWithoutResult(status -> {
                String previousId = replace(setting, before);
                String id = ids.next().toString();
                repository.insertManualLimits(id, limitSetId, setting, actorId, previousId, now());
                var detail = limitDetails(id, setting);
                detail.put("maxTestcaseIoBytes", request.maxTestcaseIoBytes());
                detail.put("expectedCalibrationId", request.expectedCalibrationId());
                detail.put("clockNs", request.clockNs());
                audit(id, actorId, "MANUAL_LIMITS_SET", traceId, detail);
            });
        } catch (DuplicateKeyException | PessimisticLockingFailureException conflict) {
            // 首次写入还没有可锁的有效行，由唯一槽位裁决并发的两个创建请求。
            throw changed();
        }
    }

    public Calibration calibrate(CalibrationRequest request, String actorId, String traceId) {
        return calibrate(request, actorId, traceId, null);
    }

    public Calibration calibrate(CalibrationRequest request, String actorId, String traceId, String limitSetId) {
        return calibrate(request, actorId, traceId, limitSetId, () -> true);
    }

    public Calibration calibrate(
            CalibrationRequest request,
            String actorId,
            String traceId,
            String limitSetId,
            java.util.function.BooleanSupplier stillApproved) {
        if (!Utf8.fits(request.referenceSource(), ExecutionLimits.MAX_DRIVER_BYTES)
                || (request.referenceSolutionSource() != null
                        && !Utf8.fits(request.referenceSolutionSource(), ExecutionLimits.MAX_SOLUTION_BYTES))) {
            throw new JudgingApiException(FailureKind.TOO_LARGE, "REFERENCE_SOURCE_TOO_LARGE", "参考源码超过安全限额。");
        }
        if ((request.referenceSolutionSource() == null) != (request.solutionPrefixLineCount() == null)
                || (request.referenceSolutionSource() != null && languages.coreFiles(request.languageId()) == null)) {
            throw new JudgingApiException(
                    FailureKind.INVALID, "INVALID_CALIBRATION_REQUEST", "参考用户文件与前缀行数必须同时给出，且只用于支持核心代码模式的语言。");
        }
        var setting = LimitSetting.from(request);
        var before = prepare(setting, request.testcaseCount(), limitSetId);
        String sourceSha = Utf8.sha256(request.referenceSource());
        String id;
        CalibrationBenchmark benchmark;
        try (var lease = router.acquire(request.languageId(), JudgeNodeRouter.Workload.CALIBRATION)) {
            if (lease == null) throw noOnline();
            id = transactions.execute(
                    status -> startCalibration(setting, lease.node().nodeId(), actorId, traceId, limitSetId));
            benchmark = CalibrationBenchmark.run(judge, lease, request, id, sourceSha, traceId);
        }

        var summary = benchmark.summary();
        if (benchmark.failureCode() != null) {
            finishFailedCalibration(id, summary, benchmark.failureCode(), actorId, traceId);
            return mapCalibration(repository.findCalibration(id));
        }
        try {
            return transactions.execute(status -> {
                if (!stillApproved.getAsBoolean()) throw changed();
                return finishValidCalibration(id, setting, before, summary, actorId, traceId);
            });
        } catch (DuplicateKeyException | PessimisticLockingFailureException conflict) {
            finishFailedCalibration(id, summary, "CALIBRATION_STATE_CONFLICT", actorId, traceId);
            throw changed();
        } catch (JudgingApiException error) {
            finishFailedCalibration(id, summary, error.code(), actorId, traceId);
            throw error;
        }
    }

    public void revokeOverride(OverrideRemoval target, String actorId, String traceId) {
        revokeOverride(target, actorId, traceId, null);
    }

    public void revokeOverride(OverrideRemoval target, String actorId, String traceId, String limitSetId) {
        transactions.executeWithoutResult(status -> {
            // 与新标定生效共用同一行锁。旧页面的撤销不能误伤刚生效的覆盖或基础标定。
            var current = readiness
                    .inspect(target.problemId(), target.languageId(), target.testDataDigest(), limitSetId, true)
                    .own();
            if (current == null
                    || !"OVERRIDE".equals(current.kind())
                    || !target.calibrationId().equals(current.id())
                    || !target.testDataDigest().equals(current.testDataDigest())
                    || repository.supersede(current.id(), now(), current.rowVersion()) != 1) {
                throw conflict("CALIBRATION_STATE_CONFLICT", "覆盖限制已变化，请刷新运行限制后再确认。");
            }
            audit(current.id(), actorId, "CALIBRATION_OVERRIDE_REVOKED", traceId, target);
        });
    }

    private static Map<String, Object> limitDetails(String id, LimitSetting setting) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("calibrationId", id);
        detail.put("problemId", setting.problemId());
        detail.put("languageId", setting.languageId());
        detail.put("kind", setting.kind());
        detail.put("testDataDigest", setting.testDataDigest());
        detail.put("cpuNs", setting.cpuNs());
        detail.put("memoryBytes", setting.memoryBytes());
        return detail;
    }

    private String startCalibration(
            LimitSetting setting, String nodeId, String actorId, String traceId, String limitSetId) {
        String id = ids.next().toString();
        repository.insertRunningCalibration(id, limitSetId, setting, now());
        var detail = limitDetails(id, setting);
        detail.put("nodeId", nodeId);
        audit(id, actorId, "CALIBRATION_STARTED", traceId, detail);
        return id;
    }

    private Calibration finishValidCalibration(
            String id,
            LimitSetting setting,
            Resolution before,
            BenchmarkSummary summary,
            String actorId,
            String traceId) {
        if (!router.hasOnline(setting.languageId())) throw noOnline();
        String previousId = replace(setting, before);
        if (repository.markCalibrationValid(id, actorId, previousId, writeJson(summary), now()) != 1) {
            throw conflict("CALIBRATION_STATE_CONFLICT", "标定状态已经改变，请重试。");
        }
        var detail =
                new Validated(id, setting.problemId(), setting.languageId(), summary.sourceSha256(), summary.verdict());
        audit(id, actorId, "CALIBRATION_VALIDATED", traceId, detail);
        return mapCalibration(repository.findCalibration(id));
    }

    private void finishFailedCalibration(
            String id, BenchmarkSummary summary, String error, String actorId, String traceId) {
        transactions.executeWithoutResult(status -> {
            String code = safe(error);
            if (repository.markCalibrationFailed(id, writeJson(summary), code, now()) != 1) {
                throw conflict("CALIBRATION_STATE_CONFLICT", "标定状态已经改变，请重试。");
            }
            var detail = new Failed(id, summary.sourceSha256(), summary.verdict(), code);
            audit(id, actorId, "CALIBRATION_FAILED", traceId, detail);
        });
    }

    // 审计只存核对需要的元数据，不能直接序列化含源码的标定请求。
    private record Prepared(
            String problemId,
            String limitSetId,
            String sourceCalibrationId,
            String testDataDigest,
            String languageId,
            String kind) {}

    private record Expired(String calibrationId, String problemId, String failureCode) {}

    private record Validated(
            String calibrationId, String problemId, String languageId, String sourceSha256, String verdict) {}

    private record Failed(String calibrationId, String sourceSha256, String verdict, String failureCode) {}

    private void requireAllowedLimits(
            String languageId, String kind, long cpuNs, long memoryBytes, Long clockNs, int testcaseCount) {
        if ("BASE".equals(kind)) {
            LimitModel model = languages.limitModel(languageId);
            if (model == null || !model.baseEligible()) {
                throw new JudgingApiException(FailureKind.MALFORMED, "LANGUAGE_NOT_BASE_ELIGIBLE", "该语言不能作为基础语言。");
            }
        }
        if (cpuNs > platform.maxCpuNs()
                || memoryBytes > platform.maxMemoryBytes()
                || (clockNs != null && clockNs > platform.maxClockNs())) {
            throw new JudgingApiException(FailureKind.MALFORMED, "LIMIT_ABOVE_PLATFORM", "限制超过平台上限。");
        }
        if (!readiness.withinBudget(languageId, cpuNs, clockNs, testcaseCount)) {
            throw new JudgingApiException(FailureKind.MALFORMED, "LIMIT_ABOVE_PLATFORM", "整题判题预算超过平台上限。");
        }
    }

    private Resolution prepare(LimitSetting setting, int testcaseCount, String limitSetId) {
        requireAllowedLimits(
                setting.languageId(),
                setting.kind(),
                setting.cpuNs(),
                setting.memoryBytes(),
                setting.clockNs(),
                testcaseCount);
        String digest = setting.testDataDigest();
        Resolution before = readiness.inspect(setting.problemId(), setting.languageId(), digest, limitSetId, false);
        if ("OVERRIDE".equals(setting.kind()) && before.baseCurrent() && before.isBaseLanguage()) {
            throw conflict("OVERRIDE_ON_BASE_LANGUAGE", "该语言是基准语言，请直接修改基准限制。");
        }
        // 不同指纹没有先后顺序。只有跨指纹取代旧行时才回查题目，防止迟到的请求覆盖新数据的限制。
        if (before.ownExpired() || ("BASE".equals(setting.kind()) && before.base() != null && !before.baseCurrent())) {
            try {
                var current = testData.current(setting.problemId());
                if (!digest.equals(current.digest()) || !Objects.equals(current.limitSetId(), limitSetId)) {
                    throw conflict("TEST_DATA_CHANGED", "测试数据已变化，请刷新运行限制。");
                }
            } catch (ProblemTestDataException error) {
                if ("TEST_DATA_MISSING".equals(error.code())) {
                    throw conflict("TEST_DATA_CHANGED", "测试数据已变化，请刷新运行限制。");
                }
                throw new JudgingApiException(FailureKind.UNAVAILABLE, "TEST_DATA_UNAVAILABLE", "暂时无法核对测试数据，请稍后重试。");
            }
        }
        return before;
    }

    /** 数据复核和标程执行均在事务外完成。按基准、目标语言的固定顺序加锁，确认两条依据仍与操作开始时一致。 */
    private String replace(LimitSetting setting, Resolution before) {
        Resolution current = readiness.inspect(
                setting.problemId(), setting.languageId(), setting.testDataDigest(), before.limitSetId(), true);
        if (!before.equals(current)) throw changed();
        CalibrationRow previousBase = "BASE".equals(setting.kind()) ? current.base() : null;
        supersede(current.own());
        if (!Objects.equals(previousBase, current.own())) supersede(previousBase);
        CalibrationRow previous = previousBase != null ? previousBase : current.own();
        return previous == null ? null : previous.id();
    }

    private static JudgingApiException changed() {
        return conflict("CALIBRATION_STATE_CONFLICT", "运行限制已变化，请刷新后重新确认。");
    }

    private void supersede(CalibrationRow previous) {
        if (previous != null && repository.supersede(previous.id(), now(), previous.rowVersion()) != 1) throw changed();
    }

    private static JudgingApiException noOnline() {
        return new JudgingApiException(FailureKind.UNAVAILABLE, "NO_ONLINE_JUDGE_NODE", "当前没有在线判题节点，请启动节点并等待注册后重试。");
    }

    private void audit(String aggregateId, String actorId, String action, String traceId, Object detail) {
        repository.insertAudit(
                ids.next().toString(),
                "CALIBRATION",
                aggregateId,
                actorId,
                action,
                safeTrace(traceId),
                writeJson(detail),
                now());
    }

    private Calibration mapCalibration(CalibrationRow row) {
        BenchmarkSummary summary = row.benchmarkSummaryJson() == null
                ? null
                : json.readValue(row.benchmarkSummaryJson(), BenchmarkSummary.class);
        return new Calibration(
                row.id(),
                row.problemId(),
                row.languageId(),
                row.kind(),
                row.status(),
                row.cpuNs(),
                row.memoryBytes(),
                row.clockNs(),
                row.testDataDigest(),
                summary,
                row.errorMessage(),
                row.createdAt(),
                row.updatedAt(),
                row.rowVersion());
    }

    private String writeJson(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (RuntimeException error) {
            throw new IllegalStateException("could not serialize safe metadata", error);
        }
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }

    private static String safe(String error) {
        String value = error == null || error.isBlank() ? "UNKNOWN_FAILURE" : error;
        return value.substring(0, Math.min(value.length(), MAX_SAFE_ERROR));
    }

    private static String safeTrace(String trace) {
        if (trace == null || trace.isBlank()) return null;
        return trace.substring(0, Math.min(trace.length(), 128));
    }

    private static JudgingApiException conflict(String code, String message) {
        return new JudgingApiException(FailureKind.CONFLICT, code, message);
    }
}
