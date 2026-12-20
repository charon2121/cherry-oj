package com.cherryoj.judgingservice.application;

import com.cherryoj.judgingservice.api.JudgingDtos.AdminLanguageReadiness;
import com.cherryoj.judgingservice.api.JudgingDtos.AdminReadinessBatch;
import com.cherryoj.judgingservice.api.JudgingDtos.LanguageLimits;
import com.cherryoj.judgingservice.api.JudgingDtos.LanguageLimitsList;
import com.cherryoj.judgingservice.api.JudgingDtos.PreviousLanguageLimits;
import com.cherryoj.judgingservice.api.JudgingDtos.ProblemReadinessRequest;
import com.cherryoj.judgingservice.api.JudgingDtos.Readiness;
import com.cherryoj.judgingservice.api.JudgingDtos.ReadinessCheck;
import com.cherryoj.judgingservice.api.JudgingDtos.ReadinessCode;
import com.cherryoj.judgingservice.formal.FormalProperties;
import com.cherryoj.judgingservice.judge.LanguageCatalog;
import com.cherryoj.judgingservice.limits.LimitModel;
import com.cherryoj.judgingservice.limits.PlatformLimits;
import com.cherryoj.judgingservice.limits.ResolvedLanguageLimits;
import com.cherryoj.judgingservice.persistence.JudgeNodeRepository;
import com.cherryoj.judgingservice.persistence.JudgingRepository;
import com.cherryoj.judgingservice.persistence.JudgingRepository.CalibrationRow;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class JudgingReadinessService {
    private final JudgeNodeRepository nodes;
    private final JudgingRepository repository;
    private final Clock clock;
    private final TransactionTemplate readTransactions;
    private final PlatformLimits platform;
    private final LanguageCatalog languages;
    private final FormalProperties budgets;

    public JudgingReadinessService(
            JudgingRepository repository,
            Clock clock,
            PlatformTransactionManager transactionManager,
            JudgeNodeRepository nodes,
            PlatformLimits platform,
            LanguageCatalog languages,
            FormalProperties budgets) {
        this.budgets = budgets;
        this.repository = repository;
        this.platform = platform;
        this.languages = languages;
        this.nodes = nodes;
        this.clock = clock;
        this.readTransactions = new TransactionTemplate(transactionManager);
        this.readTransactions.setReadOnly(true);
    }

    public Readiness readiness(
            String problemId,
            String languageId,
            String testDataDigest,
            int testcaseCount,
            long maxTestcaseIoBytes,
            String limitSetId) {
        if (maxTestcaseIoBytes < 0) throw new IllegalArgumentException("maxTestcaseIoBytes must not be negative");
        return readTransactions.execute(status -> resolveReadiness(
                inspect(problemId, languageId, testDataDigest, limitSetId, false),
                nodes.onlineLanguages(now()),
                testcaseCount,
                maxTestcaseIoBytes));
    }

    public AdminReadinessBatch readinessBatch(ProblemReadinessRequest request, String limitSetId) {
        if (request.maxTestcaseIoBytes() < 0)
            throw new IllegalArgumentException("maxTestcaseIoBytes must not be negative");
        return readTransactions.execute(status -> {
            var online = nodes.onlineLanguages(now());
            return new AdminReadinessBatch(inspectAll(
                            request.problemId(), request.languageIds(), request.testDataDigest(), limitSetId)
                    .map(r -> new AdminLanguageReadiness(
                            r.languageId(),
                            resolveReadiness(r, online, request.testcaseCount(), request.maxTestcaseIoBytes())))
                    .toList());
        });
    }

    // 正式判题按整份数据计算，自测只算单点。调用方解析执行配置时按用途核对预算。
    public ResolvedLanguageLimits onlineLimits(
            String problemId, String languageId, String testDataDigest, long maxTestcaseIoBytes, String limitSetId) {
        if (maxTestcaseIoBytes < 0) throw new IllegalArgumentException("maxTestcaseIoBytes must not be negative");
        return readTransactions.execute(status -> {
            var r = inspect(problemId, languageId, testDataDigest, limitSetId, false);
            if (r.effective() == null || !nodes.onlineLanguages(now()).contains(languageId)) return null;
            return resolveLimits(r, maxTestcaseIoBytes);
        });
    }

    /**
     * 题目当前的测试数据指纹 = 标定时的指纹，旧标定才算数；数据一换，标定即过期。
     * 限制按 docs/protocols/limits.md 第 2 节取第一个可用的：该语言的覆盖标定 → 基础标定本身 → 由基础标定推导。
     */
    private Readiness resolveReadiness(
            Resolution r, Set<String> onlineLanguages, int testcaseCount, long maxTestcaseIoBytes) {
        ArrayList<ReadinessCheck> checks = new ArrayList<>();
        boolean online = !onlineLanguages.isEmpty();
        checks.add(new ReadinessCheck(
                ReadinessCode.ONLINE_JUDGE_NODE, online, online ? "在线判题节点可用。" : "当前没有在线判题节点，请启动节点并等待注册。"));
        boolean language = onlineLanguages.contains(r.languageId());
        checks.add(new ReadinessCheck(ReadinessCode.LANGUAGE, language, language ? "有在线节点支持该语言。" : "没有在线节点支持该语言。"));

        checks.add(new ReadinessCheck(
                ReadinessCode.CALIBRATION,
                r.calibrated(),
                r.override() != null
                        ? "该语言已单独设置运行限制。"
                        : r.baseCurrent()
                                ? "题目已设置基准限制。"
                                : r.base() == null && r.own() == null ? "请设置运行限制。" : "测试数据已更新，请重新设置运行限制。"));
        checks.add(new ReadinessCheck(
                ReadinessCode.LIMIT_MODEL,
                r.modelPassed(),
                r.override() != null
                        ? "该语言已单独设置运行限制。"
                        : r.isBaseLanguage()
                                ? "该语言是基准语言。"
                                : r.target() == null
                                        ? "该语言缺少推导参数，请单独设置运行限制。"
                                        : r.modelPassed() ? "该语言支持推导限制。" : "基准语言的推导参数已移除，请重新设置基准限制。"));

        var limits = r.effective() == null ? null : resolveLimits(r, maxTestcaseIoBytes);
        checks.add(budgetCheck(r.languageId(), limits, testcaseCount));
        boolean ready = checks.stream().allMatch(ReadinessCheck::passed);
        return new Readiness(ready, checks, ready ? limits : null);
    }

    private ReadinessCheck budgetCheck(String languageId, ResolvedLanguageLimits limits, int testcaseCount) {
        if (limits == null) return new ReadinessCheck(ReadinessCode.EXECUTION_BUDGET, false, "设置有效的运行限制后才能计算整题用时。");
        try {
            budgets.formalBudgetNs(
                    languages.requiresCompilation(languageId), limits.cpuNs(), limits.clockNs(), testcaseCount);
            return new ReadinessCheck(ReadinessCode.EXECUTION_BUDGET, true, "整题判题预算在允许范围内。");
        } catch (ArithmeticException | IllegalArgumentException invalid) {
            return new ReadinessCheck(
                    ReadinessCode.EXECUTION_BUDGET,
                    false,
                    "%d 个测试点的整题判题预算超过 %d 分钟，请调低该语言的时间限制或减少测试点。"
                            .formatted(testcaseCount, FormalProperties.MAX_EXECUTION_BUDGET.toMinutes()));
        }
    }

    /**
     * 管理端运行限制页用：每门语言的限制及其来源，顺序与 languageIds 一致。不看在线节点，只回答"限制是多少、从哪来"，
     * 规则与就绪判定共用 {@link #resolve}。languageIds 是 problem-service 给出的题目开放语言。
     */
    public LanguageLimitsList limits(
            String problemId, List<String> languageIds, String testDataDigest, long maxTestcaseIoBytes) {
        return limits(problemId, languageIds, testDataDigest, maxTestcaseIoBytes, null);
    }

    public LanguageLimitsList limits(
            String problemId,
            List<String> languageIds,
            String testDataDigest,
            long maxTestcaseIoBytes,
            String limitSetId) {
        if (maxTestcaseIoBytes < 0) throw new IllegalArgumentException("maxTestcaseIoBytes must not be negative");
        return readTransactions.execute(
                status -> new LanguageLimitsList(inspectAll(problemId, languageIds, testDataDigest, limitSetId)
                        .map(r -> languageLimits(r, maxTestcaseIoBytes, testDataDigest))
                        .toList()));
    }

    private LanguageLimits languageLimits(Resolution r, long io, String testDataDigest) {
        String languageId = r.languageId();
        // 仅管理端可核对旧值。新基准可能已经提供推导值，旧覆盖仍属于另一份测试数据。
        var own = r.own();
        var previous = own != null && !testDataDigest.equals(own.testDataDigest())
                ? new PreviousLanguageLimits(
                        own.kind(), own.sourceType(), own.cpuNs(), own.memoryBytes(), own.clockNs())
                : null;
        String reason = !r.calibrated()
                ? "NO_CALIBRATION"
                : r.modelPassed() ? null : r.target() == null ? "NO_LIMIT_MODEL" : "BASE_LIMIT_MODEL_REMOVED";
        if (reason != null)
            return new LanguageLimits(languageId, null, null, null, null, null, false, false, reason, null, previous);
        ResolvedLanguageLimits limits = resolveLimits(r, io);
        var derivation = limits.limitDerivation();
        return new LanguageLimits(
                languageId,
                limits.limitSource(),
                limits.cpuNs(),
                limits.memoryBytes(),
                limits.clockNs(),
                limits.calibrationId(),
                derivation != null && derivation.cpuCapped(),
                derivation != null && derivation.memoryCapped(),
                null,
                r.effective().sourceType(),
                previous);
    }

    private Stream<Resolution> inspectAll(
            String problemId, List<String> languageIds, String testDataDigest, String limitSetId) {
        var rows = repository.findAllValid(problemId, limitSetId);
        var byLanguage = new HashMap<String, CalibrationRow>();
        for (var row : rows) byLanguage.put(row.languageId(), row);
        var base = rows.stream()
                .filter(row -> "BASE".equals(row.kind()))
                .findFirst()
                .orElse(null);
        return languageIds.stream().map(id -> resolve(id, testDataDigest, limitSetId, base, byLanguage.get(id)));
    }

    /** 修改时先锁基准，再锁目标语言，避免不同语言并发写入时交叉持锁。 */
    Resolution inspect(String problemId, String languageId, String testDataDigest, String limitSetId, boolean lock) {
        CalibrationRow base = repository.findValidBase(problemId, limitSetId, lock);
        CalibrationRow own = repository.findValid(problemId, languageId, limitSetId, lock);
        return resolve(languageId, testDataDigest, limitSetId, base, own);
    }

    private Resolution resolve(
            String languageId, String testDataDigest, String limitSetId, CalibrationRow base, CalibrationRow own) {
        CalibrationRow override =
                own != null && "OVERRIDE".equals(own.kind()) && testDataDigest.equals(own.testDataDigest())
                        ? own
                        : null;
        boolean baseCurrent = base != null && testDataDigest.equals(base.testDataDigest());
        LimitModel baseModel = base == null ? null : languages.limitModel(base.languageId());
        return new Resolution(
                own, override, base, baseCurrent, languageId, limitSetId, languages.limitModel(languageId), baseModel);
    }

    /** 调用前要求 calibrated() 与 modelPassed() 都成立。 */
    ResolvedLanguageLimits resolveLimits(Resolution r, long io) {
        if (r.override() != null) return calibrated(r.override());
        if (r.isBaseLanguage()) return calibrated(r.base());
        return derived(r.base(), r.baseModel(), r.target(), io);
    }

    record Resolution(
            CalibrationRow own,
            CalibrationRow override,
            CalibrationRow base,
            boolean baseCurrent,
            String languageId,
            String limitSetId,
            LimitModel target,
            LimitModel baseModel) {
        CalibrationRow effective() {
            if (!calibrated() || !modelPassed()) return null;
            return override != null ? override : base;
        }

        boolean calibrated() {
            return override != null || baseCurrent;
        }

        boolean isBaseLanguage() {
            return base != null && base.languageId().equals(languageId);
        }

        boolean modelPassed() {
            return override != null || isBaseLanguage() || (target != null && (base == null || baseModel != null));
        }
    }

    /** BASE、OVERRIDE：标定里的绝对值原样生效。 */
    private static ResolvedLanguageLimits calibrated(CalibrationRow row) {
        return new ResolvedLanguageLimits(
                row.id(), row.cpuNs(), row.memoryBytes(), row.clockNs(), row.kind(), null, row.approvedAt());
    }

    /** DERIVED：不带 clockNs，墙钟由 judge 按 cpuNs 推算；推导依据随提交冻结。 */
    private ResolvedLanguageLimits derived(CalibrationRow base, LimitModel baseModel, LimitModel target, long io) {
        var result = com.cherryoj.judgingservice.limits.LimitDerivation.derive(
                baseModel,
                base.cpuNs(),
                base.memoryBytes(),
                target,
                io,
                platform.maxCpuNs(),
                platform.maxMemoryBytes());
        var derivation = new ResolvedLanguageLimits.Derivation(
                base.languageId(),
                base.id(),
                base.cpuNs(),
                base.memoryBytes(),
                io,
                result.refCpuNs(),
                result.refMemoryBytes(),
                platform.maxCpuNs(),
                platform.maxMemoryBytes(),
                result.cpuCapped(),
                result.memoryCapped(),
                snapshot(baseModel),
                snapshot(target));
        return new ResolvedLanguageLimits(
                base.id(), result.cpuNs(), result.memoryBytes(), null, "DERIVED", derivation, base.approvedAt());
    }

    private static ResolvedLanguageLimits.ModelSnapshot snapshot(LimitModel model) {
        return new ResolvedLanguageLimits.ModelSnapshot(
                model.cpuFactorPermille(),
                model.cpuFactorCapPermille(),
                model.cpuOverheadNs(),
                model.ioPicosPerByte(),
                model.memoryFactorPermille(),
                model.memoryOverheadBytes());
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }
}
