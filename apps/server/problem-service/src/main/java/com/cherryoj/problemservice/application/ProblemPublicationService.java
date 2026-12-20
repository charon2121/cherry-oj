package com.cherryoj.problemservice.application;

import static com.cherryoj.problemservice.application.ProblemReadinessChecks.*;

import com.cherryoj.identity.token.CallUser;
import com.cherryoj.problemservice.api.AdminProblemDtos;
import com.cherryoj.problemservice.api.AdminProblemDtos.Problem;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheck;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheckCode;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheckItem;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.application.ProblemReadinessChecks.PublicationSnapshot;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 公开检查和题目可见性。公开前需要本地条件与判题服务就绪，提交时重新确认版本与测试数据指纹。
 */
@Service
public class ProblemPublicationService {
    private static final Set<String> READINESS_CODES =
            Set.of("LANGUAGE", "ONLINE_JUDGE_NODE", "CALIBRATION", "LIMIT_MODEL");
    private final AdminProblemMapper problems;
    private final ProblemReadinessChecks readiness;
    private final AdminProblemService adminProblems;
    private final JudgingClient judging;
    private final ProblemAuditWriter audit;
    private final Clock clock;
    private final TransactionTemplate transactions;

    public ProblemPublicationService(
            AdminProblemMapper problems,
            ProblemReadinessChecks readiness,
            AdminProblemService adminProblems,
            JudgingClient judging,
            ProblemAuditWriter audit,
            Clock clock,
            PlatformTransactionManager transactionManager) {
        this.problems = problems;
        this.readiness = readiness;
        this.adminProblems = adminProblems;
        this.judging = judging;
        this.audit = audit;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public PublishCheck publishCheck(String problemId, CallUser admin, String traceparent) {
        PublicationSnapshot local = transactions.execute(status -> readiness.load(problemId, false));
        return publishCheck(local, admin, traceparent);
    }

    private PublishCheck publishCheck(PublicationSnapshot local, CallUser admin, String traceparent) {
        List<PublishCheckItem> checks = localChecks(local);
        var languages = new ArrayList<AdminProblemDtos.PublishLanguageCheck>();
        var batch = readinessBatch(local, admin, traceparent);
        for (int i = 0; i < local.languages().size(); i++) {
            var language = local.languages().get(i);
            String problem = languageProblem(local, language);
            var languageChecks = new ArrayList<PublishCheckItem>();
            var remote = batch.isEmpty() ? null : batch.get(i).readiness();
            var support = remote == null
                    ? item(PublishCheckCode.LANGUAGE, false, "测试数据就绪后才能检查语言。")
                    : remoteCheck(remote, "LANGUAGE", PublishCheckCode.LANGUAGE, "没有在线节点支持该语言。");
            languageChecks.add(problem == null ? support : item(PublishCheckCode.LANGUAGE, false, problem));
            languageChecks.add(
                    remote == null
                            ? item(PublishCheckCode.ONLINE_JUDGE_NODE, false, "测试数据就绪后才能检查节点。")
                            : remoteCheck(
                                    remote, "ONLINE_JUDGE_NODE", PublishCheckCode.ONLINE_JUDGE_NODE, "当前没有在线判题节点。"));
            var calibration = remote == null
                    ? item(PublishCheckCode.CALIBRATION, false, "测试数据就绪后才能检查运行限制。")
                    : remoteCheck(remote, "CALIBRATION", PublishCheckCode.CALIBRATION, "尚未设置运行限制。");
            if (remote != null && calibration.passed()) {
                var model = remoteCheck(remote, "LIMIT_MODEL", PublishCheckCode.CALIBRATION, "缺少可用的语言限制参数。");
                if (!model.passed()) calibration = model;
                String hint =
                        calibration.passed() ? recalibrationHint(local, language, remote.executionProfile()) : null;
                if (hint != null) calibration = item(PublishCheckCode.CALIBRATION, true, calibration.message() + hint);
            }
            languageChecks.add(calibration);
            languages.add(new AdminProblemDtos.PublishLanguageCheck(
                    language.languageId(),
                    languageChecks.stream().allMatch(PublishCheckItem::passed),
                    List.copyOf(languageChecks)));
        }
        if (languages.isEmpty()) {
            checks.add(item(PublishCheckCode.ONLINE_JUDGE_NODE, false, "请先配置语言。"));
            checks.add(item(PublishCheckCode.CALIBRATION, false, "请先配置语言。"));
        } else {
            var candidate = languages.stream()
                    .filter(AdminProblemDtos.PublishLanguageCheck::ready)
                    .findFirst()
                    .orElse(languages.getFirst());
            checks.set(2, candidate.checks().get(0));
            checks.add(candidate.checks().get(1));
            checks.add(candidate.checks().get(2));
        }
        return new PublishCheck(
                checks.stream().allMatch(PublishCheckItem::passed), List.copyOf(checks), List.copyOf(languages));
    }

    private List<JudgingDtos.AdminLanguageReadiness> readinessBatch(
            PublicationSnapshot local, CallUser admin, String traceparent) {
        if (local.info() == null || local.languages().isEmpty()) return List.of();
        var ids = local.languages().stream().map(LanguageRow::languageId).toList();
        var request = new JudgingDtos.ProblemReadinessRequest(
                local.problem().id(), local.info().digest(), local.info().maxTestcaseIoBytes(), ids);
        var response = judging.adminReadinessBatch(request, local.problem().limitSetId(), admin, traceparent);
        var rows = orderedLanguageRows(
                ids, response == null ? null : response.languages(), JudgingDtos.AdminLanguageReadiness::languageId);
        for (var row : rows) {
            var result = row.readiness();
            if (result == null || result.checks() == null || result.ready() != (result.executionProfile() != null))
                throw invalidResponse();
            // 重复的检查项可能先通过后失败，不能按第一项放行。
            var codes = new HashSet<String>();
            for (var check : result.checks()) {
                if (check == null
                        || check.code() == null
                        || !READINESS_CODES.contains(check.code())
                        || !codes.add(check.code())) throw invalidResponse();
            }
            if (result.ready() != result.checks().stream().allMatch(JudgingDtos.ReadinessCheck::passed)
                    || (result.ready() && !codes.equals(READINESS_CODES))) throw invalidResponse();
        }
        return rows;
    }

    /**
     * 修改驱动代码或前缀不会让标定自动失效（2026-10-17 决定先只做提示）：两者晚于这条标定修改时，在 CALIBRATION 项后附一句提示。
     * 只比较时间，不比较内容；judging-service 没给出标定时间时不提示。
     */
    private static String recalibrationHint(
            PublicationSnapshot local, LanguageRow language, JudgingDtos.ResolvedLanguageLimits profile) {
        if (local.problem().codeMode() != AdminProblemDtos.CodeMode.CORE
                || profile == null
                || profile.calibratedAt() == null) {
            return null;
        }
        LocalDateTime calibratedAt = profile.calibratedAt();
        LocalDateTime templateAt = language.judgeTemplateUpdatedAt();
        if (templateAt != null && templateAt.isAfter(calibratedAt)) {
            return "驱动代码在上次设置运行限制后修改过，建议重新检查。";
        }
        if (local.prefixes().get(language.languageId()) != null
                && local.prefixes().get(language.languageId()).updatedAt().isAfter(calibratedAt)) {
            return "该语言的前缀代码在上次设置运行限制后修改过，建议重新检查。";
        }
        return null;
    }

    public Problem publish(String problemId, long rowVersion, CallUser admin, String traceparent, String actorUserId) {
        PublicationSnapshot before = transactions.execute(status -> readiness.load(problemId, false));
        requireActive(before.problem());
        if (before.problem().visibility() == Visibility.PUBLIC) {
            return adminProblems.getProblem(problemId);
        }
        if (before.problem().rowVersion() != rowVersion) throw conflict();
        // 远程检查与最终指纹校验必须使用同一份快照。检查期间不持有题目行锁。
        PublishCheck check = publishCheck(before, admin, traceparent);
        var failure = transactions.execute(status -> {
            PublicationSnapshot locked = readiness.load(problemId, true);
            requireActive(locked.problem());
            if (locked.problem().rowVersion() != rowVersion) throw conflict();
            var blocked = publicationBlocker(before, locked, check);
            // 只记录管理员正式公开时的检查结论。先提交失败审计再返回 409，避免异常回滚审计。
            audit.append(
                    problemId,
                    actorUserId,
                    "PROBLEM_PUBLISH_CHECKED",
                    blocked == null ? Map.of("ready", true) : Map.of("ready", false, "failedCheck", blocked.code()));
            if (blocked != null) return blocked;
            if (problems.publishProblem(problemId, DatabaseTime.utcMicros(clock), rowVersion) != 1) throw conflict();
            audit.append(
                    problemId,
                    actorUserId,
                    "PROBLEM_PUBLISHED",
                    Map.of("testDataDigest", locked.info().digest()));
            return null;
        });
        if (failure != null) throw state("公开检查未通过，" + failure.message());
        return adminProblems.getProblem(problemId);
    }

    private static PublishCheckItem publicationBlocker(
            PublicationSnapshot before, PublicationSnapshot locked, PublishCheck check) {
        for (var item : localChecks(locked)) {
            if (!item.passed()) return item;
        }
        if (before.info() == null
                || !locked.info().digest().equals(before.info().digest())) {
            return item(PublishCheckCode.TEST_DATA, false, "测试数据已改变，请重新检查。");
        }
        if (check.ready()) return null;

        // 没有就绪语言时，总览对应配置顺序第一门。只按检查代码解释，避免原样转发远程诊断。
        var failed = check.checks().stream()
                .filter(value -> !value.passed())
                .findFirst()
                .orElseThrow();
        var language = before.languages().getFirst();
        var reason = switch (failed.code()) {
            case CONTENT, SAMPLES, TEST_DATA -> failed.message();
            case LANGUAGE -> {
                String configuration = languageProblem(before, language);
                yield configuration == null ? "没有在线判题节点支持 " + language.displayName() + "。" : configuration;
            }
            case ONLINE_JUDGE_NODE -> "当前没有在线判题节点。";
            case CALIBRATION -> language.displayName() + " 缺少适用于当前测试数据的运行限制。";
        };
        return item(failed.code(), false, reason);
    }

    public Problem unpublish(String problemId, long rowVersion, String actorUserId) {
        transactions.executeWithoutResult(status -> {
            PublicationSnapshot locked = readiness.load(problemId, true);
            requireActive(locked.problem());
            if (locked.problem().visibility() == Visibility.PRIVATE) return;
            if (locked.problem().rowVersion() != rowVersion) throw conflict();
            if (problems.unpublishProblem(problemId, DatabaseTime.utcMicros(clock), rowVersion) != 1) throw conflict();
            audit.append(problemId, actorUserId, "PROBLEM_UNPUBLISHED", Map.of());
        });
        return adminProblems.getProblem(problemId);
    }

    private static PublishCheckItem remoteCheck(
            JudgingDtos.Readiness readiness, String remoteCode, PublishCheckCode publicCode, String fallback) {
        for (JudgingDtos.ReadinessCheck check : readiness.checks()) {
            if (remoteCode.equals(check.code()))
                return item(publicCode, check.passed(), safeMessage(check.message(), fallback));
        }
        return item(publicCode, false, fallback);
    }

    private static String safeMessage(String message, String fallback) {
        if (message == null || message.isBlank()) return fallback;
        return message.length() <= 1024 ? message : message.substring(0, 1024);
    }

    private static PublishCheckItem item(PublishCheckCode code, boolean passed, String message) {
        return new PublishCheckItem(code, passed, message);
    }

    private static ProblemApiException conflict() {
        return new ProblemApiException(HttpStatus.CONFLICT, "ROW_VERSION_CONFLICT", "资源已被其他窗口修改，请重新加载。");
    }
}
