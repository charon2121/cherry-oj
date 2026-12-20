package com.cherryoj.problemservice.application;

import static com.cherryoj.problemservice.application.ProblemReadinessChecks.*;

import com.cherryoj.identity.token.CallUser;
import com.cherryoj.problemservice.api.AdminProblemDtos;
import com.cherryoj.problemservice.api.AdminProblemDtos.Problem;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheck;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheckCode;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishCheckItem;
import com.cherryoj.problemservice.api.AdminProblemDtos.PublishLanguageCheck;
import com.cherryoj.problemservice.api.AdminProblemDtos.Visibility;
import com.cherryoj.problemservice.api.ProblemApiException;
import com.cherryoj.problemservice.application.ProblemReadinessChecks.PublicationSnapshot;
import com.cherryoj.problemservice.integration.judging.JudgingClient;
import com.cherryoj.problemservice.integration.judging.JudgingDtos;
import com.cherryoj.problemservice.integration.judging.JudgingDtos.ReadinessCode;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import com.cherryoj.problemservice.persistence.AdminProblemRows.LanguageRow;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 公开检查和题目可见性。公开前需要本地条件与判题服务就绪，提交时重新确认版本与测试数据指纹。
 */
@Service
public class ProblemPublicationService {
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
        return publishCheck(readiness.verifyData(local), admin, traceparent);
    }

    private PublishCheck publishCheck(PublicationSnapshot local, CallUser admin, String traceparent) {
        var batch = readinessBatch(local, admin, traceparent);
        var languages = new ArrayList<PublishLanguageCheck>();
        for (int i = 0; i < local.languages().size(); i++) {
            var language = local.languages().get(i);
            var remote = batch.isEmpty() ? null : batch.get(i).readiness();
            var checks = languageChecks(local, language, remote);
            languages.add(new PublishLanguageCheck(
                    language.languageId(), checks.stream().allMatch(PublishCheckItem::passed), checks));
        }
        return summarize(localChecks(local), languages);
    }

    private static List<PublishCheckItem> languageChecks(
            PublicationSnapshot local, LanguageRow language, JudgingDtos.Readiness remote) {
        String problem = languageProblem(local, language);
        if (remote == null) {
            return List.of(
                    item(PublishCheckCode.LANGUAGE, false, problem == null ? "测试数据就绪后才能检查语言。" : problem),
                    item(PublishCheckCode.ONLINE_JUDGE_NODE, false, "测试数据就绪后才能检查节点。"),
                    item(PublishCheckCode.CALIBRATION, false, "测试数据就绪后才能检查运行限制。"));
        }
        var support = problem == null
                ? remoteCheck(remote, ReadinessCode.LANGUAGE)
                : item(PublishCheckCode.LANGUAGE, false, problem);
        var calibration = remoteCheck(remote, ReadinessCode.CALIBRATION);
        for (var code : List.of(ReadinessCode.LIMIT_MODEL, ReadinessCode.EXECUTION_BUDGET)) {
            if (!calibration.passed()) break;
            var check = remoteCheck(remote, code);
            if (!check.passed()) calibration = check;
        }
        String hint = calibration.passed() ? recalibrationHint(local, language, remote.executionProfile()) : null;
        if (hint != null) calibration = item(PublishCheckCode.CALIBRATION, true, calibration.message() + hint);
        return List.of(support, remoteCheck(remote, ReadinessCode.ONLINE_JUDGE_NODE), calibration);
    }

    /** 按代码合并同一门语言的结果。检查项的展示顺序与来源列表的顺序相互独立。 */
    static PublishCheck summarize(List<PublishCheckItem> local, List<PublishLanguageCheck> languages) {
        var byCode = new EnumMap<PublishCheckCode, PublishCheckItem>(PublishCheckCode.class);
        local.forEach(check -> byCode.put(check.code(), check));
        if (languages.isEmpty()) {
            for (var code : List.of(PublishCheckCode.ONLINE_JUDGE_NODE, PublishCheckCode.CALIBRATION)) {
                byCode.put(code, item(code, false, "请先配置语言。"));
            }
        } else {
            var candidate = languages.stream()
                    .filter(PublishLanguageCheck::ready)
                    .findFirst()
                    .orElse(languages.getFirst());
            candidate.checks().forEach(check -> byCode.put(check.code(), check));
        }
        var checks = List.of(
                byCode.get(PublishCheckCode.CONTENT),
                byCode.get(PublishCheckCode.SAMPLES),
                byCode.get(PublishCheckCode.LANGUAGE),
                byCode.get(PublishCheckCode.TEST_DATA),
                byCode.get(PublishCheckCode.ONLINE_JUDGE_NODE),
                byCode.get(PublishCheckCode.CALIBRATION));
        return new PublishCheck(checks.stream().allMatch(PublishCheckItem::passed), checks, List.copyOf(languages));
    }

    private List<JudgingDtos.AdminLanguageReadiness> readinessBatch(
            PublicationSnapshot local, CallUser admin, String traceparent) {
        if (local.info() == null
                || local.info().executionProblem() != null
                || local.languages().isEmpty()) {
            return List.of();
        }
        var ids = local.languages().stream().map(LanguageRow::languageId).toList();
        var request = readinessRequest(local.problem().id(), local.info(), ids);
        var response = judging.adminReadinessBatch(request, local.problem().limitSetId(), admin, traceparent);
        var rows = orderedLanguageRows(
                ids, response == null ? null : response.languages(), JudgingDtos.AdminLanguageReadiness::languageId);
        for (var row : rows) {
            var result = row.readiness();
            if (result == null || !result.consistent()) throw invalidResponse();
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
        var verified = readiness.verifyData(before);
        var failure = transactions.execute(status -> {
            PublicationSnapshot locked = readiness.load(problemId, true);
            requireActive(locked.problem());
            if (locked.problem().rowVersion() != rowVersion) throw conflict();
            var blocked = publicationBlocker(verified, locked, check);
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
        if (before.info() == null) return item(PublishCheckCode.TEST_DATA, false, before.dataProblem());
        if (!locked.info().equals(before.info())
                || !locked.problem().testDataLocation().equals(before.problem().testDataLocation())) {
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
            case CALIBRATION -> language.displayName() + " 的运行限制未通过检查，请核对当前数据的限制设置与整题执行预算。";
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

    private static PublishCheckItem remoteCheck(JudgingDtos.Readiness readiness, ReadinessCode code) {
        var publicCode = switch (code) {
            case LANGUAGE -> PublishCheckCode.LANGUAGE;
            case ONLINE_JUDGE_NODE -> PublishCheckCode.ONLINE_JUDGE_NODE;
            case CALIBRATION, LIMIT_MODEL, EXECUTION_BUDGET -> PublishCheckCode.CALIBRATION;
        };
        for (JudgingDtos.ReadinessCheck check : readiness.checks()) {
            if (code == check.code()) {
                String message = check.message();
                return item(
                        publicCode, check.passed(), message.length() <= 1024 ? message : message.substring(0, 1024));
            }
        }
        throw invalidResponse();
    }

    private static ProblemApiException conflict() {
        return new ProblemApiException(HttpStatus.CONFLICT, "ROW_VERSION_CONFLICT", "资源已被其他窗口修改，请重新加载。");
    }
}
