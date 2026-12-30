package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Execution.*;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.AgentEvents;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.*;
import com.cherryoj.problem.application.AuthoringService;
import java.util.function.BooleanSupplier;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.*;
import tools.jackson.databind.node.ObjectNode;

/** 和工作台共用冻结、构建、比对与应用流程。工具只能启动 BUILD，不能借用旧的模型提案通道。 */
record AuthoringTools(ProblemTools problems, AuthoringService jobs, AgentEvents events, ObjectMapper json)
        implements Provider {
    private static final Field PROBLEM = id("problemId");
    private static final Field JOB = id("jobId");
    private static final String GROUP = "测试数据";

    @Override
    public void register(Tools tools) {
        BooleanSupplier canBuild =
                () -> events.sandboxEnabled() && jobs.capabilities().build();
        tools.register(
                new Tool(
                        "testdata_generate",
                        "用程序生成测试数据",
                        GROUP,
                        "为在用私有题编写并运行两个程序。generatorSource 是独立 C++ 生成器，逐组从 stdin 读 generatorInput 参数"
                                + "（固定种子和规模，禁用时钟随机数），只向 stdout 写一份测试输入。referenceSource 是题目已配置语言 languageId 的标程，"
                                + "读取生成输入并输出预期答案，CORE 题只提供核心代码。limits 是标程的单点限制。"
                                + "按顺序提供 1–64 组唯一名称和参数。每份源码、参数、生成的输入和输出各不超过 64 KiB。"
                                + "任务结束会自动通知，无需轮询。成功仅生成候选，未独立验题。需写入时用返回的 jobId 和 testDataDigest "
                                + "申请追加或整套替换，禁止通过手写测试点绕过审批。",
                        true),
                TestDataTools.schemas(json).required("testdata_generate"),
                canBuild,
                Tools.Policy.of(DELEGATE),
                ATOMIC,
                i -> reviewBuild(i, generatePlan(i)),
                i -> build(i, generatePlan(i)));
        tools.addWhen(
                canBuild,
                "authoring_build",
                "生成答案或独立验题",
                GROUP,
                "在受信沙箱中运行私有题 BUILD。仅生成答案不代表独立验证。任务完成会自动返回本轮，请勿轮询。",
                true,
                Tools.Policy.of(DELEGATE),
                ATOMIC,
                i -> reviewBuild(i, existingPlan(i)),
                i -> build(i, existingPlan(i)),
                PROBLEM,
                field(
                        "input",
                        "JSON 对象字符串。仅生成答案用 {mode:'ANSWERS_ONLY',languageId,referenceSource,limits,cases:[{name,input}]}。独立验题用 {generatorSource,validatorSource,oracleSource,answerLanguageId,cases:[{name,generatorInput,oracle,可选 sampleOrdinal 和 expectedOutput}],languages:[{languageId,limits,referenceSource,wrongSolutions:[{witnessCaseName,source}]}]}，三个程序用 C++，用 sampleOrdinal 对应所有公开样例，生成输入和标准输出必须与样例逐字一致（含末尾换行），至少一个 oracle=true，所有语言须有反例。limits={cpuNs,clockNs,memoryBytes} 均为正整数，1–64 组。",
                        48000));
        tools.add(
                "authoring_result",
                "读取验题结论",
                GROUP,
                "读取已有构建任务的状态、验题结论、点数和候选指纹。",
                false,
                Tools.Policy.of(READ),
                ATOMIC,
                i -> null,
                this::result,
                PROBLEM,
                JOB);
        tools.add(
                "authoring_compare",
                "比对候选数据",
                GROUP,
                "核对候选与当前题目的版本、数据指纹和差异数量，不读取文件原文。",
                false,
                Tools.Policy.of(READ),
                EXTERNAL,
                i -> null,
                this::compare,
                PROBLEM,
                JOB);
        tools.add(
                "testdata_apply",
                "应用测试数据",
                GROUP,
                "将已核对的同题候选应用到在用私有题。数据有变化时原限制将失效。",
                true,
                Tools.Policy.of(MUTATION),
                EXTERNAL,
                this::reviewApply,
                this::apply,
                PROBLEM,
                JOB,
                field("testDataDigest", "候选的 64 位小写指纹", 64),
                choice("mode", "APPEND 追加，REPLACE 整套替换，UPDATE_OUTPUTS 仅用于 ANSWERS_ONLY 的同名同输入数据", ApplyMode.values()));
    }

    private ObjectNode generatePlan(Input i) {
        var plan = (ObjectNode) i.args().deepCopy();
        plan.remove("problemId");
        return plan.put("mode", BuildMode.GENERATE_CASES.name());
    }

    /** 旧工具的嵌套 JSON 不能获得新模式的执行授权。 */
    private JsonNode existingPlan(Input i) {
        try {
            var plan = json.reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .readTree(i.text("input"));
            if (plan == null || !plan.isObject()) throw invalid("构建计划需要 JSON 对象。");
            if (plan.has("mode")
                    && !BuildMode.ANSWERS_ONLY.name().equals(plan.path("mode").stringValue(null)))
                throw invalid("此工具仅可生成已有输入的答案或执行完整验题。");
            return plan;
        } catch (JacksonException e) {
            throw invalid("构建计划不是有效的 JSON。");
        }
    }

    private ObjectNode request(JsonNode plan, long version) {
        var body = json.createObjectNode().put("kind", JobKind.BUILD.name()).put("rowVersion", version);
        body.set("input", plan);
        return body;
    }

    private String reviewBuild(Input i, JsonNode plan) {
        if (!events.sandboxEnabled()) throw invalid("此环境未授权 Agent 使用隔离沙箱。");
        var p = problems.draft(i);
        var digest = jobs.reviewBuild(p.id(), request(plan, p.rowVersion()));
        return json.writeValueAsString(problems.baseline(p).put("buildDigest", digest));
    }

    private Outcome build(Input i, JsonNode plan) {
        var frozen = json.readTree(i.baseline());
        String problem = i.text("problemId");
        var job = jobs.create(
                problem,
                request(plan, frozen.required("rowVersion").asLong()),
                i.owner(),
                frozen.required("buildDigest").asString());
        return BuildResult.from(problem, job);
    }

    private Outcome result(Input i) {
        String problem = i.text("problemId");
        var job = jobs.get(problem, i.text("jobId"));
        if (job.job().kind() != JobKind.BUILD) throw invalid("请提供构建任务编号。");
        var view = BuildResult.from(problem, job);
        return new Outcome(view.summary(), view.result(), problem, view.jobId(), false);
    }

    private Outcome compare(Input i) {
        String problem = i.text("problemId"), job = i.text("jobId");
        var diff = jobs.comparison(problem, job);
        var data = json.createObjectNode()
                .put("status", diff.status().name())
                .put("expectedDigest", diff.expectedDigest())
                .put("actualDigest", diff.actualDigest())
                .put("changes", diff.changes().size());
        return new Outcome("已比对候选数据", json.writeValueAsString(data), problem, job, false);
    }

    private String reviewApply(Input i) {
        var p = problems.draft(i);
        var detail = jobs.get(p.id(), i.text("jobId"));
        var job = detail.job();
        if (job.kind() != JobKind.BUILD
                || job.status() != JobStatus.SUCCEEDED
                || job.appliedAt() != null
                || job.rowVersion() != p.rowVersion()
                || detail.buildResult() == null
                || !i.text("testDataDigest")
                        .equals(detail.buildResult().path("testDataDigest").stringValue(null)))
            throw conflict("候选不可用或已经应用，请核对任务。");
        if (ApplyMode.valueOf(i.text("mode")) == ApplyMode.UPDATE_OUTPUTS
                && !BuildMode.ANSWERS_ONLY.name().equals(job.mode())) throw invalid("只有生成答案的任务可以仅更新输出。");
        return json.writeValueAsString(problems.baseline(p)
                .put("attempt", job.attempt())
                .put("currentCount", p.testData() == null ? 0 : p.testData().testcaseCount())
                .put(
                        "candidateCount",
                        detail.buildResult().required("testcaseCount").asInt())
                .put("verified", job.mode() == null));
    }

    private Outcome apply(Input i) {
        String problem = i.text("problemId"), job = i.text("jobId");
        var body = json.createObjectNode()
                .put(
                        "rowVersion",
                        json.readTree(i.baseline()).required("rowVersion").asLong())
                .put("testDataDigest", i.text("testDataDigest"))
                .put("mode", i.text("mode"));
        var data = jobs.apply(problem, job, body, i.owner(), i.guard());
        return new Outcome(
                "已应用测试数据",
                "testDataDigest=" + data.digest() + " testcaseCount=" + data.testcaseCount(),
                problem,
                job,
                false);
    }
}
