package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentDriverStatus;
import java.util.*;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.node.ObjectNode;

/** 仅在接单或本次工作实际需要时提供出题知识。工具授权和执行前校验独立于模型提示。 */
record ProblemContext(AgentStore store, Tools tools, Scope scope, AgentWork.Offer offer, Workspace workspace) {
    private static final Set<String> DRAFTS = Set.of("problem_create", "problem_update", "problem_set_languages");

    boolean hasVerification() {
        return workspace != null && workspace.dataVerification() != null;
    }

    static boolean requiresFullResult(String tool) {
        return "language_list".equals(tool);
    }

    private boolean authoring() {
        return workspace != null
                && (workspace.delivery() != AgentDelivery.GENERAL
                        || workspace.problemId() != null
                        || hasVerification()
                        || workspace.targetLanguageIds() != null);
    }

    private boolean needsIntakeGuidance(String name) {
        var policy = tools.policy(name);
        return (policy.mutation() || policy.requiresWork() && !EnvironmentTools.exploration(name))
                && tools.allowed(scope.bot(), name);
    }

    String instructions() {
        var bot = scope.bot();
        if (workspace == null && scope.run().parentId() != null) return "";
        if (workspace != null && !authoring()) return "";
        var guidance = new StringBuilder();
        if (bot.tools().contains("testdata_generate")
                && !tools.allowed(bot, "testdata_generate")
                && offer.includes("artifact_create"))
            guidance.append("若要求编程生成测试数据但无法执行，可用 artifact_create 保存生成器、标程和参数，注明“草稿，尚未运行”。不得改用手写数据代替执行。\n");
        if (workspace == null) {
            if (bot.tools().stream().anyMatch(this::needsIntakeGuidance)) guidance.append("""
                    出题先接单。只要草稿选 DRAFT，保存正式测试点选 TEST_DATA，完整出题、要求验收驱动或可作答选 READY，明确要求公开或能正式提交选 PUBLISHED。只有明确要求按现状直接上线时 publishOnly=true。
                    objective 和 requirement 保留题号及交付范围。languageIds 只填明确要求的完整目标编号，不从历史推断。明确全部可用填 []，未指定或修订时不改范围填 null。新题默认覆盖可用语言，旧题默认保留原配置。辅助程序、示例、基准的语言不等同于目标，接单时可写入 plan。work_update 追加要求时不用 plan，新增语言时须保留原目标。
                    """);
            return guidance.toString();
        }
        guidance.append("""
            按 workspace.targetLanguageIds 逐门核对。已有题只补缺项。只在 checkedAt 非空时使用业务核对结果。ready 不代表提交或验题，只有 published 且 ready 才能说可提交。达成交付条件后直接回复，入口由系统提供。
            publishOnly=true 只能核对并发布已有版本，缺条件就说明。authoredHere 是本工作原创内容，FAILED 表示未保存。
            """);
        if (workspace.problemId() == null && offer.includes("problem_check"))
            guidance.append("已有题先单独用 problem_check 绑定指定题号，problem_read 不会绑定。绑定后按 workspace.languages 中的状态继续，不重复查询。\n");
        if (offer.includes("problem_create")) guidance.append("仅新题可用一门目标语言创建，标识冲突时保留原创内容换 slug 重试。\n");
        if (offer.includes("problem_publish")) guidance.append("PUBLISHED 已满足全部要求时直接 problem_publish。\n");
        if (offer.includes("problem_create") || offer.includes("problem_set_languages")) guidance.append("""
                语言编号、文件名和能力以授权的语言目录为准，逐门补齐目标语言。所有语言共用题面和测试点，输入输出必须一致。ACM 不填驱动。CORE 为每门提供可编辑的方法骨架与独立完整驱动，按实际编译与加载约定引用用户代码，避免重复定义。
                每个合法输入都须调用用户代码，如实输出返回值。核对解析进度、容量、读写边界和内存所有权，不能替用户作答。
                """);
        if (offer.includes("testdata_edit")) guidance.append("首批手写数据 baseDigest 用 NONE。样例不能替代正式数据。\n");
        if (offer.includes("problem_set_limits"))
            guidance.append("正式数据后只需设置一门 BASE，其余优先推导。仅对超预算或无法推导的语言设置 OVERRIDE，不得删数据规避预算。\n");
        verification(guidance);
        return guidance.toString();
    }

    private void verification(StringBuilder guidance) {
        if (offer.includes(DataChecks.TOOL)) {
            guidance.append("""
                testdata_verify 单独运行完整 C++ 程序。核对版本与适用范围后可复用已有程序。保存本身不能证明正确。明确的 version 和自写 source 只选一个。验证不应用候选。
                ORACLE 应独立解析 stdin 并计算输出，禁止写死答案、调用驱动或复制被测解。根据 failedOrdinals 逐项核对程序和预期，不要盲目重跑。originalExamples 为最初范围，originalOrdinals 为本批对应原序号，0 表示不确定。局部复验后必须按原顺序、原输入和修正后的预期完整复验。
                """);
            if (workspace.languages().stream().anyMatch(l -> l.driverVerification() != null))
                guidance.append(
                        "验证驱动前先独立预检自编边界。kind=ORACLE，names=[]、candidateJobId=null、cases=原边界数组。预检不占驱动轮次，通过后原样复用 cases，任何变动须重验。\n");
        }
        if (offer.includes(DriverChecks.TOOL)) guidance.append("""
                私有 CORE 题全部目标就绪后逐门 problem_verify_driver。可同时验证多门，不与修改或发布混用。正确解每组须 AC，错解每组须正常返回 WA，包括空输入、空结果和极限值。独立推演每组边界期望。驱动验证不创建正式提交。
                以 driverVerification 为准。FAILED 时核对失败组、对照解、期望及驱动是否调用并使用返回值。原有私有源码不可读。如获准修复，只能改失败语言的模板与驱动，保存后优先用相同对照和边界复验。对照错误则修正对照。保留失败用例，不得改正式数据、改限制或委派绕过失败。BLOCKED 不得改驱动。每门最多 %d 轮。受阻或耗尽时保留草稿并说明原因。
                """.formatted(States.DRIVER_ATTEMPT_LIMIT));
        if (!offer.recheck().isEmpty())
            guidance.append("本轮先复验刚修复的语言 ")
                    .append(String.join("、", new TreeSet<>(offer.recheck())))
                    .append("。\n");
        if (offer.includes("resource_list")
                && (offer.includes(DataChecks.TOOL) || hasVerification())
                && !offer.review().completed().containsKey(DataChecks.TOOL))
            guidance.append("需要核实检查方法时，按需查询本题 VERIFICATION_PROGRAM 和 VERIFICATION_REPORT。已有有效依据就直接使用。\n");
        if (offer.review().completed().containsKey(DataChecks.TOOL))
            guidance.append(offer.review().completed().get(DataChecks.TOOL)).append('\n');
    }

    void addExamples(AgentContext.Window window, ObjectNode facts) {
        if (!authoring() || workspace.problemId() == null || !tools.allowed(scope.bot(), DataChecks.TOOL)) return;
        var db = store.db;
        var json = store.json;
        var run = scope.run();
        // 仅携带这次工作自己写出的对照，题库中的程序、隐藏文件、编译日志都不可加入。
        var example = db.lastSubmittedExamples(run.id(), workspace.problemId(), run.revisedAt());
        if (example != null && example.arguments() != null) {
            var own = facts.putArray("ownExampleChecks");
            var original = json.readTree(example.arguments());
            var baseline = db.firstExampleCases(run.id(), workspace.problemId(), run.revisedAt());
            if (baseline != null && !offer.review().completed().containsKey(DataChecks.TOOL)) {
                var first = json.readTree(baseline);
                if (!first.equals(original.path("cases")) && !window.add(facts, "originalExamples", first))
                    facts.put("originalExamplesOmitted", true);
            }
            var item = json.createObjectNode();
            item.set("cases", original.required("cases"));
            var retained = window.add(own, item);
            if (!retained && offer.review().completed().containsKey(DataChecks.TOOL)) throw AgentContext.exhausted();
            if (retained
                    && original.path("source").isString()
                    && (example.status() == AgentActionStatus.FAILED
                            || workspace.dataVerification() != null
                                    && !workspace.dataVerification().passed()
                                    && Objects.equals(
                                            example.jobId(),
                                            workspace.dataVerification().runId())))
                window.add(
                        own,
                        json.createObjectNode()
                                .put("source", original.path("source").asString()));
        }
    }

    void addMaterials(AgentContext.Window window, ObjectNode facts, List<Step> history) {
        var run = scope.run();
        if (!authoring() || run.publishOnly() || workspace.published() && workspace.ready()) return;
        var db = store.db;
        var json = store.json;
        var bot = scope.bot();
        // 仅使用本工作的模型调用原文。不得改为从题库、测试文件或其他任务补齐。
        var own = facts.putArray("authoredHere");
        if (workspace.problemId() != null && tools.allowed(bot, DriverChecks.TOOL)) {
            var needed = new HashMap<String, AgentDriverStatus>();
            for (var language : workspace.languages()) {
                var check = language.driverVerification();
                if (check != null && check.attempts() > 0 && WorkOutcome.needsCheck(language))
                    needed.put(language.languageId(), check.status());
            }
            if (!needed.isEmpty()) {
                for (var raw : db.verificationInputs(run.id(), workspace.problemId(), run.revisedAt())) {
                    var args = json.readTree(raw);
                    var status = needed.remove(args.required("languageId").asString());
                    if (status == null) continue;
                    var item = json.createObjectNode()
                            .put("tool", DriverChecks.TOOL)
                            .put("status", status.name());
                    item.set("arguments", args);
                    if (!window.add(own, item)) break;
                }
            }
        }
        // 只回用尚未修复的本工作原创草稿，供模型纠正转义、标识等错误。
        for (var step : history) {
            if (!DRAFTS.contains(step.tool())) continue;
            if (step.status() == AgentActionStatus.FAILED && tools.allowed(bot, step.tool())) {
                try {
                    var item = json.createObjectNode()
                            .put("tool", step.tool())
                            .put("status", step.status().name());
                    item.set("arguments", json.readTree(step.arguments()));
                    window.add(own, item);
                } catch (JacksonException ignored) {
                    // 解析失败时只提供安全错误摘要。
                }
            }
            break;
        }
        for (var action : db.authored(run.id())) {
            if (!tools.allowed(bot, action.tool())) continue;
            if (workspace.ready() && action.tool().equals("problem_set_languages")) continue;
            var item = json.createObjectNode()
                    .put("tool", action.tool())
                    .put("status", action.status().name())
                    .put("problemId", action.problemId());
            item.set("arguments", json.readTree(action.arguments()));
            if (!window.add(own, item)) break;
        }
    }
}
