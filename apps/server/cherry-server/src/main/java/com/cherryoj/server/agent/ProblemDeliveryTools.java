package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.DriverVerification;
import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.AgentDtos.WorkspaceLanguage;
import com.cherryoj.agent.ProblemDelivery;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.PublishCheckCode;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;
import com.cherryoj.problem.api.AdminProblemDtos.PublishCheck;
import com.cherryoj.problem.api.AdminProblemDtos.PublishLanguageCheck;
import com.cherryoj.problem.api.LimitRequests.SetProblemLimitsRequest;
import com.cherryoj.problem.api.PublicProblemDtos.LanguageSummary;
import com.cherryoj.problem.application.AdminProblemService;
import com.cherryoj.problem.application.ProblemCalibrationService;
import com.cherryoj.problem.application.ProblemCalibrationService.DraftApproval;
import com.cherryoj.problem.application.ProblemPublicationService;
import java.util.*;
import java.util.stream.Collectors;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** 模型只给出需要设置的值。版本、指纹和限制记录由业务模块提供，并在生效时重新核对。 */
record ProblemDeliveryTools(
        ObjectMapper json,
        AdminProblemService admin,
        ProblemCalibrationService limits,
        ProblemPublicationService publication,
        ProblemLanguageTools languages,
        DriverEvidence drivers)
        implements Provider, ProblemDelivery {
    @Override
    public void register(Tools tools) {
        var parameters = Tools.workParameters(json);
        tools.register(
                new Tool(
                        "problem_set_limits",
                        "设置私有题运行限制",
                        "运行与标定",
                        "已保存正式测试数据后，手动设 BASE 基准或 OVERRIDE 单语言覆盖。cpuNs 为纳秒，memoryBytes 为字节，clockNs 通常填 null。无需标程或沙箱。",
                        true),
                parameters.required("problem_set_limits"),
                () -> true,
                Tools.Policy.of(MUTATION, WORK, DELEGATE)
                        .batchBy(args -> "OVERRIDE".equals(args.path("kind").asString(""))
                                ? args.path("languageId").stringValue(null)
                                : null),
                Execution.ATOMIC,
                this::reviewLimits,
                this::setLimits);
        tools.register(
                new Tool(
                        "problem_publish",
                        "公开私有题",
                        "题目",
                        "仅在用户明确要求上线或正式提交时使用。必须先备齐题面、样例、语言、正式数据和运行限制，通过公开检查才对所有用户可见。",
                        true),
                parameters.required("problem_publish"),
                () -> true,
                Tools.Policy.of(MUTATION, WORK, RELEASE, DELEGATE),
                Execution.EXTERNAL,
                this::reviewPublication,
                this::publish);
    }

    private record PublicationApproval(DraftApproval baseline, List<String> targets) {}

    private String reviewPublication(Input i) {
        String id = i.text("problemId");
        var approval = limits.reviewDraft(id, i.owner());
        var problem = admin.getProblem(id);
        if (problem.rowVersion() != approval.rowVersion()) throw conflict("题目已变化，请重新核对。");
        CppDriverCheck.requireValid(CppDriverCheck.broken(problem));
        var targets = languages.targets(i, problem);
        if (targets.isEmpty()) throw invalid("请先配置目标语言。");
        var directory = languages.directory();
        for (var languageId : targets) {
            var issue = configurationIssue(problem, languageId, directory);
            if (issue != null) throw invalid(languageId + " " + issue);
        }
        requireVerified(i, problem, targets);
        return json.writeValueAsString(new PublicationApproval(approval, targets));
    }

    private void requireVerified(Input i, Problem problem, List<String> targets) {
        if (problem.codeMode() == CodeMode.CORE)
            drivers.inspect(i.scope(), problem, targets).requirePassed(targets);
    }

    private String reviewLimits(Input i) {
        var approval = limits.reviewDraft(i.text("problemId"), i.owner());
        request(i, approval);
        return json.writeValueAsString(approval);
    }

    private SetProblemLimitsRequest request(Input i, DraftApproval approval) {
        var key = i.text("languageId") + "=";
        String previous = approval.effectiveLimits().stream()
                .filter(row -> row.startsWith(key))
                .map(row -> row.substring(key.length()))
                .findFirst()
                .orElseThrow(() -> invalid("请先配置该语言。"));
        var body = (ObjectNode) i.args().deepCopy();
        body.remove("problemId");
        body.put("testDataDigest", approval.testDataDigest())
                .put("expectedCalibrationId", "NONE".equals(previous) ? null : previous);
        try {
            return json.treeToValue(body, SetProblemLimitsRequest.class);
        } catch (JacksonException error) {
            throw invalid("运行限制请使用有效的整数纳秒和字节。");
        }
    }

    private Outcome setLimits(Input i) {
        var approval = json.readValue(i.baseline(), DraftApproval.class);
        var request = request(i, approval);
        String id = i.text("problemId");
        limits.setDraftLimits(id, request, i.owner(), approval);
        var result = json.createObjectNode()
                .put("languageId", request.languageId())
                .put("kind", request.kind())
                .put("testDataDigest", approval.testDataDigest())
                .put("method", "MANUAL");
        return new Outcome("已设置运行限制", json.writeValueAsString(result), id, null, false);
    }

    private Outcome publish(Input i) {
        String id = i.text("problemId");
        var confirmation = json.readValue(i.baseline(), PublicationApproval.class);
        var approval = confirmation.baseline();
        var problem = publication.publish(id, approval.rowVersion(), i.owner(), check -> {
            i.guard().run();
            limits.checkPublicationApproval(id, i.owner(), approval);
            requireVerified(i, admin.getProblem(id), confirmation.targets());
            // 沿用本次正式发布取得的同一份批量检查，不能使用上一次工作区的快照。
            var ready = check.languages().stream()
                    .filter(PublishLanguageCheck::ready)
                    .map(PublishLanguageCheck::languageId)
                    .collect(Collectors.toSet());
            if (!ready.containsAll(confirmation.targets())) throw conflict("部分目标语言尚未就绪，已保留私有草稿。");
        });
        var result = json.createObjectNode()
                .put("problemId", id)
                .put("rowVersion", problem.rowVersion())
                .put("visibility", problem.visibility().name())
                .put("slug", problem.slug());
        return new Outcome("题目已公开", json.writeValueAsString(result), id, null, false);
    }

    @Override
    public Map<String, String> languageNames() {
        return languages.problems().languageDirectory().items().stream()
                .collect(Collectors.toMap(LanguageSummary::id, LanguageSummary::displayName));
    }

    @Override
    public List<String> targets(String problemId, boolean allAvailable) {
        return languages.targets(admin.getProblem(problemId), allAvailable);
    }

    @Override
    public Evidence inspect(String problemId, Scope scope, List<String> targets) {
        var before = admin.getProblem(problemId);
        if (before.status() != ProblemStatus.ACTIVE) throw conflict("题目已归档。");
        var check = before.testData() == null
                ? new PublishCheck(false, List.of())
                : publication.publishCheck(problemId, scope.owner());
        var directory = languages.directory();
        var checks = drivers.inspect(scope, before, targets).results();
        var after = admin.getProblem(problemId);
        if (before.rowVersion() != after.rowVersion() || !Objects.equals(before.testData(), after.testData()))
            throw conflict("题目或测试数据已变化，请重新核对。");
        var states = targets.stream()
                .map(id -> state(after, id, check, directory, checks.get(id)))
                .toList();
        boolean verified = after.visibility() == Visibility.PUBLIC
                || after.codeMode() != CodeMode.CORE
                || targets.stream().allMatch(id -> checks.get(id).status() == AgentDriverStatus.PASSED);
        return new Evidence(
                after.testData() == null ? 0 : after.testData().testcaseCount(),
                verified
                        && check.ready()
                        && !states.isEmpty()
                        && states.stream().allMatch(WorkspaceLanguage::ready),
                after.visibility() == Visibility.PUBLIC,
                states);
    }

    private static WorkspaceLanguage state(
            Problem problem,
            String id,
            PublishCheck check,
            List<ProblemLanguageTools.Capability> directory,
            DriverVerification verification) {
        var capability =
                directory.stream().filter(c -> c.id().equals(id)).findFirst().orElse(null);
        var result = check.languages().stream()
                .filter(l -> l.languageId().equals(id))
                .findFirst()
                .orElse(null);
        boolean online = capability != null && capability.online();
        boolean limits = result != null
                && result.checks().stream()
                        .anyMatch(item -> item.code() == PublishCheckCode.CALIBRATION && item.passed());
        var reasons = new ArrayList<String>();
        String issue = configurationIssue(problem, id, directory);
        boolean configured = issue == null;
        if (!configured) reasons.add(issue);
        if (!online) reasons.add("没有在线节点支持该语言。");
        if (configured) {
            if (problem.testData() == null) reasons.add("尚无正式测试数据。");
            else if (result == null) reasons.add("尚未核对运行限制。");
            else
                for (var item : result.checks()) {
                    // 离线和整题预算可能同时不满足，两者都要交代，避免只提示启动节点。
                    if (!item.passed() && (item.code() == PublishCheckCode.CALIBRATION || online))
                        reasons.add(item.message());
                }
        }
        String reason = reasons.isEmpty()
                ? null
                : reasons.stream()
                        .map(message -> message.replaceFirst("。$", ""))
                        .distinct()
                        .collect(Collectors.joining("，"));
        return new WorkspaceLanguage(
                id,
                capability == null ? id : capability.displayName(),
                configured,
                limits,
                online,
                reason == null && limits,
                reason,
                problem.visibility() == Visibility.PUBLIC
                                && verification != null
                                && verification.status() != AgentDriverStatus.PASSED
                        ? null
                        : verification);
    }

    private static String configurationIssue(
            Problem problem, String id, List<ProblemLanguageTools.Capability> directory) {
        var capability =
                directory.stream().filter(c -> c.id().equals(id)).findFirst().orElse(null);
        var row = problem.allowedLanguages().stream()
                .filter(l -> l.id().equals(id))
                .findFirst()
                .orElse(null);
        var mode = problem.codeMode();
        if (capability == null || capability.driverFile() == null) return "平台没有登记这门语言。";
        if (mode == CodeMode.CORE && !capability.coreSupported()) return "不支持核心代码模式。";
        if (row == null) return "尚未配置该语言。";
        if (mode == CodeMode.CORE) {
            if (row.starterCode() == null || row.starterCode().isBlank()) return "缺少初始代码。";
            if (row.judgeTemplate() == null || row.judgeTemplate().isBlank()) return "缺少驱动代码。";
            if (row.solutionPrefix() == null) return "缺少语言前缀。";
            if ("cpp".equals(row.id()) && CppDriverCheck.brokenLiteral(row.judgeTemplate())) return "驱动中有被换行截断的字面量。";
        }
        return null;
    }
}
