package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.judging.application.JudgingReadinessService;
import com.cherryoj.judging.judge.LanguageCatalog;
import com.cherryoj.problem.api.AdminProblemDtos.Language;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;
import com.cherryoj.problem.api.ProblemRequests;
import com.cherryoj.problem.api.ProblemRequests.ProblemLanguageInput;
import com.cherryoj.problem.application.AdminProblemService;
import com.cherryoj.problem.application.AdminProblemService.LanguageApproval;
import com.cherryoj.problem.application.PublicProblemService;
import jakarta.validation.Validator;
import java.util.*;
import tools.jackson.databind.ObjectMapper;

/** 目录只包含运行能力。工具输入只含模型自己生成的语言配置，不要求它重发已有代码。 */
record ProblemLanguageTools(
        ObjectMapper json,
        Validator validator,
        PublicProblemService problems,
        AdminProblemService admin,
        LanguageCatalog catalog,
        JudgingReadinessService judges,
        DriverEvidence drivers)
        implements Provider {
    record Capability(
            String id,
            String displayName,
            boolean online,
            boolean coreSupported,
            String driverFile,
            String solutionFile,
            boolean baseEligible) {}

    @Override
    public void register(Tools tools) {
        tools.add(
                "language_list",
                "查看语言",
                "题目",
                "查看登记语言和在线节点支持、CORE 能力、驱动和用户文件名、能否作为运行限制基准。",
                false,
                Tools.Policy.of(READ, RELEASE),
                Execution.ATOMIC,
                i -> null,
                i -> Outcome.done("已读取语言目录", json.writeValueAsString(directory())));
        tools.register(
                new Tool(
                        "problem_set_languages",
                        "配置私有题语言",
                        "题目",
                        "增量新增或更新指定语言。已有配置保持不变，勿重写已完成的语言。CORE 需初始代码和完整驱动，ACM 驱动填 null。相关语言合并一次提交，长程序可分批。",
                        true),
                Tools.workParameters(json).required("problem_set_languages"),
                () -> true,
                Tools.Policy.of(MUTATION, WORK, DELEGATE),
                Execution.ATOMIC,
                this::review,
                this::apply);
    }

    List<Capability> directory() {
        var online = judges.onlineLanguages();
        return problems.languageDirectory().items().stream()
                .map(row -> {
                    String id = row.id();
                    var files = catalog.files(id);
                    var model = catalog.limitModel(id);
                    return new Capability(
                            id,
                            row.displayName(),
                            files != null && online.contains(id),
                            files != null && files.solutionFile() != null,
                            files == null ? null : files.driverFile(),
                            files == null ? null : files.solutionFile(),
                            model != null && model.baseEligible());
                })
                .toList();
    }

    List<String> targets(Problem problem, boolean allAvailable) {
        if (allAvailable) {
            var ids = directory().stream()
                    .filter(Capability::online)
                    .filter(row -> problem.codeMode() != CodeMode.CORE || row.coreSupported())
                    .map(Capability::id)
                    .toList();
            if (ids.size() > ProblemRequests.MAX_LANGUAGES) throw invalid("可用语言超出单题上限，请指定目标语言。");
            if (!ids.isEmpty()) return ids;
        }
        // 没有在线节点也保留题目已选的语言，明确给出离线原因。
        return problem.allowedLanguages().stream().map(Language::id).toList();
    }

    List<String> targets(Input i, Problem problem) {
        var workspace = i.scope().run().workspace(json);
        if (workspace == null) throw invalid("请先确认这项工作的语言范围。");
        var ids = workspace.targetLanguageIds();
        return ids == null || ids.isEmpty() ? targets(problem, ids != null) : ids;
    }

    private List<ProblemLanguageInput> changes(Input i) {
        return i.args()
                .required("languages")
                .valueStream()
                .map(row -> new ProblemLanguageInput(
                        row.required("languageId").asString(),
                        row.required("starterCode").asString(),
                        row.required("judgeTemplate").asString(null)))
                .toList();
    }

    private String review(Input i) {
        var p = admin.getProblem(i.text("problemId"));
        if (p.visibility() != Visibility.PRIVATE || p.status() != ProblemStatus.ACTIVE) throw invalid("只能操作在用的私有题。");
        var changes = changes(i);
        var targets = targets(i, p);
        var ids = new LinkedHashSet<String>();
        for (var row : changes) {
            if (!ids.add(row.id())) throw invalid("每门语言只能配置一次。");
            if (!targets.contains(row.id())) throw invalid("这门语言不在本次目标范围内。");
            if (!validator.validate(row).isEmpty()) throw invalid("语言配置格式或长度不符合要求。");
            if (catalog.files(row.id()) == null) throw invalid("平台未登记该语言。");
            if (p.codeMode() == CodeMode.CORE) {
                if (catalog.coreFiles(row.id()) == null) throw invalid("该语言不支持核心代码模式。");
                if (row.starterCode().isBlank()
                        || row.judgeTemplate() == null
                        || row.judgeTemplate().isBlank()) throw invalid("核心代码题须提供初始代码和完整驱动。");
                if ("cpp".equals(row.id()))
                    CppDriverCheck.requireValid(CppDriverCheck.brokenLiteral(row.judgeTemplate()));
            } else if (row.judgeTemplate() != null) throw invalid("ACM 题的驱动必须为 null。");
        }
        if (p.codeMode() == CodeMode.CORE) {
            var results = drivers.inspect(i.scope(), p, targets).results();
            if (results.values().stream().anyMatch(check -> check.attempts() > 0)) {
                for (String id : ids) {
                    var check = results.get(id);
                    if (check.status() != AgentDriverStatus.FAILED
                            || check.attempts() == 0
                            || check.attempts() >= States.DRIVER_ATTEMPT_LIMIT)
                        throw invalid("进入验证后，只能修复本轮未通过且还有验证机会的语言。");
                }
            }
        }
        var approval = admin.reviewLanguages(p.id(), changes);
        if (approval.rowVersion() != p.rowVersion()) throw conflict("题目已变化，请重新核对。");
        return json.writeValueAsString(approval);
    }

    private Outcome apply(Input i) {
        var changes = changes(i);
        var approval = json.readValue(i.baseline(), LanguageApproval.class);
        var p = admin.upsertDraftLanguages(i.text("problemId"), changes, approval, i.owner());
        var ids = changes.stream().map(ProblemLanguageInput::id).toList();
        var result = Map.of(
                "problemId",
                p.id(),
                "rowVersion",
                p.rowVersion(),
                "updated",
                ids,
                "languages",
                p.allowedLanguages().stream().map(Language::id).toList());
        return new Outcome("已配置 " + String.join("、", ids), json.writeValueAsString(result), p.id(), null, false);
    }
}
