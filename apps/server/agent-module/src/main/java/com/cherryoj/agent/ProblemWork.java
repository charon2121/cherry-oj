package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.WorkOutcome.*;

import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentDtos.WorkspaceLanguage;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.agent.Tools.*;
import com.cherryoj.agent.model.AgentModel.Call;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentDriverStatus;
import java.util.*;

/** 出题域负责阶段、适用范围和交付证据；队列与对话不解释题目或语言。 */
record ProblemWork(AgentStore store, Tools tools, WorkScope goals, ProblemBatch batch) {
    record Stage(
            Work owner, Workspace ws, boolean verifying, boolean bind, Set<String> configured, Set<String> recheck) {
        boolean finished() {
            return ws != null && ws.delivery() == AgentDelivery.PUBLISHED && delivered(ws);
        }

        boolean mayProgress() {
            return ws != null
                    && !verifying
                    && !owner.publishOnly()
                    && owner.corrections() == 0
                    && (ws.delivery() == AgentDelivery.GENERAL || ws.problemId() != null);
        }
    }

    Stage stage(Scope scope, Workspace checked) {
        var run = goals.owner(scope.run());
        var ws = scope.run().parentId() == null ? checked : run.workspace(store.json);
        boolean verifying = verifying(run, ws);
        var configured = !run.publishOnly() && tools.allowed(scope.bot(), "problem_set_languages")
                ? completedLanguages(run, ws, verifying)
                : Set.<String>of();
        return new Stage(
                run,
                ws,
                verifying,
                checkFirst(new Scope(scope.owner(), scope.bot(), run), ws),
                configured,
                verifying ? recheckLanguages(ws) : Set.of());
    }

    boolean allowed(Stage stage, String name, boolean workspace) {
        var ws = stage.ws();
        var run = stage.owner();
        var policy = tools.policy(name);
        if (policy.requiresWork() && !workspace) return false;
        if (EnvironmentTools.exploration(name)) return true;
        if (failedExamples(ws)) return name.equals(DataChecks.TOOL);
        if (run.publishOnly() && !policy.releaseAllowed()) return false;
        if (stage.bind() && !name.equals("problem_check") && !name.equals("problem_search")) return false;
        if (stage.verifying()
                && !name.equals(DriverChecks.TOOL)
                && !name.equals(DataChecks.TOOL)
                && !name.equals("problem_publish")
                && !(name.equals("problem_set_languages") && stage.recheck().isEmpty())) return false;
        if (name.equals("problem_publish")
                && (ws.delivery() != AgentDelivery.PUBLISHED
                        || ws.languages().stream().anyMatch(WorkOutcome::needsCheck))) return false;
        if (name.equals(DriverChecks.TOOL)
                && ws.checkedAt() != null
                && (ws.published()
                        || ws.languages().stream().anyMatch(l -> !l.ready())
                        || ws.languages().stream()
                                .noneMatch(l -> needsCheck(l)
                                        && l.driverVerification().attempts() < States.DRIVER_ATTEMPT_LIMIT)))
            return false;
        if (name.equals("problem_set_languages")
                && !stage.configured().isEmpty()
                && stage.configured().containsAll(ws.targetLanguageIds())) return false;
        if (name.equals("problem_update")
                && ws != null
                && ws.ready()
                && run.corrections() > 0
                && ws.delivery() == AgentDelivery.PUBLISHED
                && ws.problemId() != null
                && batch.alreadyEdited(run, ws)) return false;

        return true;
    }

    private static boolean checkingExamples(Workspace ws) {
        return ws != null
                && ws.dataVerification() != null
                && ws.dataVerification().target() == States.VerificationTarget.EXAMPLES;
    }

    private static boolean failedExamples(Workspace ws) {
        return checkingExamples(ws) && !ws.dataVerification().passed();
    }

    private boolean verifying(Work run, Workspace ws) {
        return ws != null
                && (store.db.verificationStarted(run.id(), run.revisedAt())
                        || checkingExamples(ws)
                                && ws.languages().stream().anyMatch(WorkOutcome::needsCheck)
                                && ws.languages().stream().allMatch(WorkspaceLanguage::ready));
    }

    private static boolean repairable(WorkspaceLanguage language) {
        var check = language.driverVerification();
        return check != null
                && check.status() == AgentDriverStatus.FAILED
                && check.attempts() > 0
                && check.attempts() < States.DRIVER_ATTEMPT_LIMIT;
    }

    // 只在明确属于旧题的工作里收窄入口。兼有创建权限时仍由模型选择新建或核对已有题。
    private boolean checkFirst(Scope scope, Workspace ws) {
        return ws != null
                && ws.problemId() == null
                && (ws.delivery() == AgentDelivery.READY || ws.delivery() == AgentDelivery.PUBLISHED)
                && (scope.run().publishOnly() || !tools.allowed(scope.bot(), "problem_create"))
                && tools.allowed(scope.bot(), "problem_check")
                && tools.allowed(scope.bot(), DriverChecks.TOOL);
    }

    // 指纹改变时保留本次修订已消耗的轮次。先验证改动，不能在别的语言上继续叠加未验证的修复。
    private static Set<String> recheckLanguages(Workspace ws) {
        var ids = new HashSet<String>();
        for (var language : ws.languages()) {
            var check = language.driverVerification();
            if (check != null
                    && check.status() == AgentDriverStatus.PENDING
                    && check.attempts() > 0
                    && check.attempts() < States.DRIVER_ATTEMPT_LIMIT) ids.add(language.languageId());
        }
        return Set.copyOf(ids);
    }

    Map<String, String> completed(Workspace ws) {
        if (ws == null) return Map.of();
        var completed = new HashMap<String, String>();
        // 出题工作每次唤醒都附带当轮能力说明；具体资源和诊断查询仍按授权提供。
        if (ws.delivery() != AgentDelivery.GENERAL)
            completed.put(EnvironmentTools.DESCRIBE, "本轮能力已列在 environment 中，请直接使用或查询具体资源。");
        if (ws.problemId() != null) completed.put("problem_create", "当前工作已有目标题目，保留现有成果，勿重复创建。");
        if (ws.published()) completed.put("problem_publish", "已公开，请先核对实际结果。");
        if (ws.delivery() == AgentDelivery.READY || ws.delivery() == AgentDelivery.PUBLISHED) {
            var proof = ws.dataVerification();
            if (checkingExamples(ws)
                    && proof.kind() == States.VerificationKind.ORACLE
                    && proof.passed()
                    && !proof.stale()
                    && proof.counts().successful()
                    && proof.coverage() != null
                    && proof.coverage().fullBatch()
                    && ws.languages().stream().anyMatch(l -> l.driverVerification() != null))
                completed.put(
                        DataChecks.TOOL,
                        ws.languages().stream().anyMatch(WorkOutcome::needsCheck)
                                ? "已通过整批独立核对。逐字复用 ownExampleChecks 中通过的 cases，继续验证目标语言。不要恢复最初的旧预期。"
                                : "已通过整批核对和全部目标验证。保留已验证成果，按原要求收尾。");
        }

        return Map.copyOf(completed);
    }

    // 按语言和用户修订判重。模型重试时即使改了变量名或注释，也不能再次覆盖同一份已就绪的驱动。
    private Set<String> completedLanguages(Work run, Workspace ws, boolean verifying) {
        if (ws == null
                || ws.problemId() == null
                || ws.targetLanguageIds() == null
                || ws.languages().isEmpty()) return Set.of();
        var saved = new HashSet<String>();
        if (verifying) {
            for (var language : ws.languages()) if (!repairable(language)) saved.add(language.languageId());
            return Set.copyOf(saved);
        }
        for (var args : store.db.configuredLanguages(run.id(), ws.problemId(), run.revisedAt()))
            for (var row : store.json.readTree(args).required("languages"))
                saved.add(row.required("languageId").asString());
        saved.removeIf(
                id -> ws.languages().stream().noneMatch(l -> l.languageId().equals(id) && l.ready()));
        return Set.copyOf(saved);
    }

    Workspace record(Workspace ws, Step step, String problem, String result) {
        if (ws == null || problem == null) return null;
        // 已新建题目或实际开始验证驱动的工作必须核对结果，不能以 GENERAL 提前宣告成功。
        var goal = ws.delivery();
        if (goal == AgentDelivery.GENERAL) {
            if (step.tool().equals("problem_create") || step.tool().equals(DriverChecks.TOOL))
                goal = AgentDelivery.READY;
            else if (!step.tool().equals(DataChecks.TOOL)
                    && !tools.policy(step.tool()).requiresWork()
                    && ws.problemId() == null) return null;
        }
        if (!step.tool().equals(DataChecks.TOOL)
                && !tools.policy(step.tool()).mutation()
                && !step.tool().equals("problem_check")
                && !step.tool().equals(DriverChecks.TOOL)) return null;
        if (ws.problemId() != null && !ws.problemId().equals(problem)) return null;
        // 操作回执和工作区同事务更新。前台追问可能早于下一次领域重查，不能把上一轮的失败组与本轮计数拼在一起。
        var verification = ws.dataVerification();
        if (DataChecks.TOOL.equals(step.tool()))
            verification = result == null ? null : store.json.readValue(result, VerificationResult.class);

        return ws.recorded(
                goal,
                problem,
                goals.boundTargets(ws, problem, step.tool().equals("problem_create")),
                step.summary(),
                verification);
    }

    /** 校验文件可能耗时，须在会话锁外执行。 */
    Workspace inspect(Scope scope) {
        var ws = scope.run().workspace(store.json);
        if (ws == null || ws.problemId() == null) return ws;
        var targets = goals.boundTargets(ws, ws.problemId(), false);
        var evidence = goals.delivery().inspect(ws.problemId(), scope, targets);
        var latest = store.db.lastDataCheck(
                scope.run().id(), ws.problemId(), scope.run().revisedAt());
        var validation = DataChecks.forWorkspace(latest, store, scope.run().revisedAt());
        var pending =
                evidence.languages().stream().filter(WorkOutcome::needsCheck).toList();
        var progress = evidence.published()
                ? "题目已公开"
                : evidence.ready()
                        ? "已通过公开检查"
                        : evidence.testcaseCount() == 0
                                ? "题面已保存，待准备测试数据"
                                : evidence.limitsReady()
                                        ? "运行限制已设置，待核对公开条件"
                                        : "已保存 " + evidence.testcaseCount() + " 组测试数据，待设置运行限制";
        if (!pending.isEmpty() && evidence.languages().stream().allMatch(WorkspaceLanguage::ready)) {
            var failed = pending.stream()
                    .filter(l -> l.driverVerification().status() == AgentDriverStatus.FAILED)
                    .findFirst();
            progress = failed.map(l -> l.displayName() + " 驱动未通过验证")
                    .orElse("驱动已验证 " + (targets.size() - pending.size()) + "/" + targets.size() + " 门");
        }
        if (validation != null && (!validation.passed() || ws.delivery() == AgentDelivery.GENERAL))
            progress = VerificationReceipt.data(validation);

        return ws.inspected(evidence, progress, targets, validation, store.now());
    }

    String permissionHint(Scope scope, Workspace ws) {
        if (ws.dataVerification() != null && !ws.dataVerification().passed()) {
            return ws.dataVerification().target() == States.VerificationTarget.EXAMPLES ? null : "本次验证未更改测试数据。";
        }
        if (scope.run().publishOnly() && ws.problemId() != null && ws.checkedAt() != null && !ws.ready())
            return "你要求保留现状，我没有修改这道题。请先在工作台处理未通过的检查项。";
        if (ws.problemId() == null || ws.checkedAt() == null || ws.published()) return null;
        var bot = scope.bot();
        if (ws.testcaseCount() == 0) {
            if (!tools.allowed(bot, "testdata_edit") && !tools.allowed(bot, "testdata_apply"))
                return "我还没有保存测试点的权限。你可以在 Bot 设置中授权编写私有题测试点，或在题目工作台补齐。";
        } else if (ws.languages().stream().anyMatch(l -> !l.configured())) {
            if (!tools.allowed(bot, "problem_set_languages")) return "我还不能配置语言。请在 Bot 设置中授权配置私有题语言，或在工作台补齐。";
        } else if (!ws.limitsReady()) {
            if (!tools.allowed(bot, "problem_set_limits") && !tools.allowed(bot, "calibration_run"))
                return "我还不能设置运行限制。你可以在 Bot 设置中授权设置私有题运行限制，或在工作台设置。";
        } else if (ws.languages().stream().anyMatch(WorkOutcome::needsCheck)) {
            if (ws.languages().stream()
                    .filter(WorkOutcome::needsCheck)
                    .anyMatch(l -> l.driverVerification().attempts() >= States.DRIVER_ATTEMPT_LIMIT))
                return "本轮验证次数已用完，未继续修改或公开。";
            if (!store.events.sandboxEnabled()) return "请在已启用隔离沙箱的环境中继续。";
            if (!tools.allowed(bot, DriverChecks.TOOL)) return "请在 Bot 设置中授权验证评测驱动。";
            if (ws.languages().stream().anyMatch(ProblemWork::repairable)
                    && !tools.allowed(bot, "problem_set_languages")) return "请授权配置私有题语言后再修复。";
        } else if (ws.ready() && ws.delivery() == AgentDelivery.PUBLISHED && !tools.allowed(bot, "problem_publish")) {
            return "我没有发布权限。你可以在题目工作台公开，或在 Bot 设置中单独授权。";
        }
        return null;
    }

    String label(Entry entry, Call call, Work run) {
        String label = entry.tool().label();
        if (DriverChecks.TOOL.equals(call.name())) {
            var idForLanguage =
                    store.json.readTree(call.arguments()).required("languageId").asString();
            var workspace = require(run.workspace(store.json));
            label += " · "
                    + workspace.languages().stream()
                            .filter(l -> l.languageId().equals(idForLanguage))
                            .map(AgentDtos.WorkspaceLanguage::displayName)
                            .findFirst()
                            .orElse(idForLanguage);
        }

        return label;
    }

    static String failure(String code) {
        if ("SLUG_CONFLICT".equals(code)) return "题目标识已被占用，请给新题换一个 slug 后再创建。";
        return "业务校验未通过（" + code + "）。";
    }

    static boolean hasReceipt(Step step, Outcome result) {
        return !result.failed() || DriverChecks.TOOL.equals(step.tool()) || DataChecks.TOOL.equals(step.tool());
    }

    Outcome evidence(Step step, Outcome result) {
        return DataChecks.withCoverage(step, result, store);
    }

    boolean invalidateOnFailure(Step step) {
        return DriverChecks.TOOL.equals(step.tool());
    }

    // 参数错误、拒绝和入队中断都没有可放入工作区的报告。不能拿上一次的报告或模型口述补足。
    String missingReceipt(Work run, Workspace ws) {
        if (ws == null) return null;

        var failure = store.db.lastWaitFailure(run.id(), run.revisedAt());
        if (failure != null) return failure;
        var last = store.db.lastVerification(run.id(), run.revisedAt());

        if (last == null) return null;
        String label = last.tool().equals(DataChecks.TOOL) ? "数据验证" : "驱动验证";
        if (last.status() == AgentActionStatus.REJECTED) return "你已拒绝这次" + label + "，未执行。";
        if (last.status() == AgentActionStatus.FAILED && last.baseline() == null)
            return "这次" + label + "未执行。" + last.summary();
        if (last.result() == null
                || (last.tool().equals(DataChecks.TOOL)
                        && (ws.dataVerification() == null
                                || !ws.dataVerification().runId().equals(last.jobId()))))
            return "这次" + label + "未取得有效回执，无法确认通过。";
        return null;
    }
}
