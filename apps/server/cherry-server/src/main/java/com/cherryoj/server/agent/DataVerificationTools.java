package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.invalid;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.AgentDtos.VerificationCoverage;
import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.agent.DataChecks;
import com.cherryoj.agent.Tools;
import com.cherryoj.agent.Tools.Input;
import com.cherryoj.agent.Tools.Outcome;
import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.contract.States.VerificationTarget;
import com.cherryoj.contract.States.VerificationVerdict;
import com.cherryoj.problem.application.VerificationService;
import com.cherryoj.problem.application.VerificationService.Report;
import com.cherryoj.problem.application.VerificationService.Run;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.StringJoiner;
import java.util.stream.IntStream;
import tools.jackson.databind.ObjectMapper;

/** 管理员可看完整报告，模型只收分类计数。绝不转发验证程序打印的文本、编译诊断或隐藏测试点。 */
record DataVerificationTools(VerificationService service, ObjectMapper json) implements Tools.Provider {
    @Override
    public void register(Tools tools) {
        tools.register(
                new Tool(
                        DataChecks.TOOL,
                        "独立验证测试数据",
                        "测试数据",
                        "在用私有题。运行自写完整 C++ 程序或已保存版本。INPUT 检查输入，ORACLE 读取原输入并独立计算答案，CUSTOM 验证输入答案对。"
                                + "默认检查当前数据，候选填 candidateJobId，自编边界填 cases 且 names=[]。每次单独调用。验证不保存、不修改题目或数据。",
                        true),
                TestDataTools.schemas(json).required(DataChecks.TOOL),
                service::enabled,
                Tools.Policy.of(WORK, RELEASE, DELEGATE),
                Tools.Execution.ATOMIC,
                this::review,
                this::start);
    }

    private String review(Input input) {
        var reviewed = service.reviewBot(input.text("problemId"), input.args());
        var scope = input.scope();
        var workspace = scope.run().workspace(json);
        if (workspace != null
                && workspace.dataVerification() != null
                && workspace.dataVerification().target() == VerificationTarget.EXAMPLES
                && !workspace.dataVerification().passed()
                && (reviewed.target() != VerificationTarget.EXAMPLES
                        || workspace.dataVerification().kind() != reviewed.kind())) throw invalid("请先核对未通过的自编对照。");
        if (scope.run().publishOnly() && reviewed.target() != VerificationTarget.EXAMPLES)
            throw invalid("本轮仅核对并发布，请只验证驱动所需的自编对照。");
        return json.writeValueAsString(reviewed);
    }

    private Outcome start(Input input) {
        String id = input.text("problemId");
        var plan = json.readValue(input.baseline(), VerificationService.Review.class);
        var run = service.startBot(id, input.actionId(), input.args(), input.owner(), plan.fingerprint());
        if (run.status() == JobStatus.QUEUED || run.status() == JobStatus.RUNNING)
            return new Outcome("已提交验证 · " + run.counts().total() + " 组", null, id, run.id(), true);
        return result(id, run.id());
    }

    Outcome result(String problem, String job) {
        var report = service.report(problem, job);
        Run run = report.run();
        if (run.status() == JobStatus.RUNNING || run.status() == JobStatus.QUEUED)
            return new Outcome("等待验证回执", null, problem, job, true);
        var proof = safe(report);
        var c = proof.counts();
        var title = switch (proof.target()) {
            case CURRENT -> "当前数据";
            case CANDIDATE -> "候选数据";
            case EXAMPLES -> "自编对照";
        };
        String summary = title + " · 已执行 " + c.executed() + "/" + c.total() + " 组，通过 " + c.passed() + " 组"
                + (c.skipped() > 0 ? "，未执行 " + c.skipped() + " 组" : "")
                + (c.unconfirmed() > 0 ? "，无法确认 " + c.unconfirmed() + " 组" : "")
                + (proof.reason() != null ? "。" + proof.reason() : "");
        return new Outcome(summary, json.writeValueAsString(proof), problem, job, false, !proof.passed());
    }

    static VerificationResult safe(Report report) {
        var run = report.run();
        boolean passed = run.status() == JobStatus.SUCCEEDED && run.counts().successful() && !run.stale();
        var bad = run.target() != VerificationTarget.EXAMPLES
                ? List.<Integer>of()
                : IntStream.range(0, report.points().size())
                        .filter(i -> switch (report.points().get(i).verdict()) {
                            case PASSED, SKIPPED, NODE_ERROR, COMPILE_ERROR -> false;
                            default -> true;
                        })
                        .map(i -> i + 1)
                        .boxed()
                        .toList();
        var verdicts = new LinkedHashMap<String, Integer>();
        for (var point : report.points()) verdicts.merge(point.verdict().name(), 1, Integer::sum);
        String reason = null;
        if (run.stale()) reason = "报告已过期，请重新核对。";
        else if (!passed) {
            var failures = new StringJoiner("，", "", "。").setEmptyValue("未获得完整验证回执。");
            for (var verdict : VerificationVerdict.values()) {
                var count = verdicts.get(verdict.name());
                if (count != null && verdict != VerificationVerdict.PASSED)
                    failures.add(reason(verdict) + " " + count + " 组");
            }
            reason = failures.toString();
        }
        return new VerificationResult(
                run.id(),
                run.kind(),
                run.target(),
                passed,
                run.stale(),
                run.counts(),
                bad,
                reason,
                new VerificationCoverage(run.counts().total(), List.of(), List.of(), verdicts, 0, true));
    }

    private static String reason(VerificationVerdict verdict) {
        return switch (verdict) {
            case COMPILE_ERROR -> "验证程序编译失败";
            case TIMEOUT -> "运行超时";
            case MEMORY_LIMIT -> "内存超限";
            case OUTPUT_LIMIT -> "输出超限";
            case RUNTIME_ERROR -> "运行错误";
            case PROTOCOL_ERROR -> "未按约定返回 OK 或 FAIL";
            case MISMATCH -> "独立计算结果与预期不一致";
            case FORMAT_ERROR -> "输出格式不符";
            case REJECTED -> "验证程序拒绝";
            case NODE_ERROR -> "节点无可靠回执";
            case SKIPPED -> "跳过";
            case PASSED -> throw new IllegalArgumentException();
        };
    }
}
