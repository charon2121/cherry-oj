package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Execution.*;

import com.cherryoj.agent.AgentEvents;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.*;
import com.cherryoj.problem.application.AuthoringService;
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
        tools.addWhen(
                () -> events.sandboxEnabled() && jobs.capabilities().build(),
                "authoring_build",
                "生成答案或独立验题",
                GROUP,
                "在受信沙箱中运行私有题 BUILD。仅生成答案不代表独立验证。任务完成会自动返回本轮，请勿轮询。",
                true,
                ATOMIC,
                this::reviewBuild,
                this::build,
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
                EXTERNAL,
                this::reviewApply,
                this::apply,
                PROBLEM,
                JOB,
                field("testDataDigest", "候选的 64 位小写指纹", 64),
                choice("mode", "APPEND 追加，REPLACE 整套替换，UPDATE_OUTPUTS 仅更新匹配的输出", ApplyMode.values()));
    }

    private ObjectNode request(Input i, long version) {
        try {
            var plan = json.readTree(i.text("input"));
            if (plan == null || !plan.isObject()) throw invalid("构建计划需要 JSON 对象。");
            var body = json.createObjectNode().put("kind", JobKind.BUILD.name()).put("rowVersion", version);
            body.set("input", plan);
            return body;
        } catch (JacksonException e) {
            throw invalid("构建计划不是有效的 JSON。");
        }
    }

    private String reviewBuild(Input i) {
        if (!events.sandboxEnabled()) throw invalid("此环境未授权 Agent 使用隔离沙箱。");
        var p = problems.draft(i);
        var digest = jobs.reviewBuild(p.id(), request(i, p.rowVersion()));
        return json.writeValueAsString(problems.baseline(p).put("buildDigest", digest));
    }

    private Outcome build(Input i) {
        var frozen = json.readTree(i.baseline());
        String problem = i.text("problemId");
        var job = jobs.create(
                problem,
                request(i, frozen.required("rowVersion").asLong()),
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
        if (ApplyMode.valueOf(i.text("mode")) == ApplyMode.UPDATE_OUTPUTS && job.mode() == null)
            throw invalid("只有生成答案的任务可以仅更新输出。");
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
        var data = jobs.apply(problem, job, body, i.owner());
        return new Outcome(
                "已应用测试数据",
                "testDataDigest=" + data.digest() + " testcaseCount=" + data.testcaseCount(),
                problem,
                job,
                false);
    }
}
