package com.cherryoj.agent;

import static com.cherryoj.agent.AgentException.invalid;

import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.Tools.Input;
import com.cherryoj.agent.Tools.Outcome;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.agent.persistence.VerificationHistory;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.VerificationKind;
import com.cherryoj.contract.States.VerificationTarget;
import java.time.Instant;
import tools.jackson.databind.ObjectMapper;

/** 仅复用同一工作修订中通过的原始对照。不能用同组数、其他题或已过期程序的回执放行。 */
public record DataChecks(AgentMapper db, AgentEvents events, ObjectMapper json) {
    public static final String TOOL = "testdata_verify";

    static Outcome withCoverage(Step step, Outcome result, AgentStore store) {
        if (!TOOL.equals(step.tool()) || result.waiting() || result.result() == null) return result;
        var proof = store.json.readValue(result.result(), VerificationResult.class);
        if (proof.target() != VerificationTarget.EXAMPLES) return result;
        var run = store.db.run(step.conversationId(), step.runId());
        var checked = project(step, proof, store.db, store.json, run.revisedAt());
        // 工具本次执行的成败与整批交付结论独立。子集可以全部通过，但不能授权后续驱动验证。
        return new Outcome(
                VerificationReceipt.data(checked),
                store.json.writeValueAsString(checked),
                result.problemId(),
                result.jobId(),
                false,
                result.failed());
    }

    private static VerificationResult project(
            Step step, VerificationResult proof, VerificationHistory history, ObjectMapper json, Instant revisedAt) {
        if (proof == null || proof.target() != VerificationTarget.EXAMPLES) return proof;
        var arguments = json.readTree(step.arguments());
        String problem = arguments.required("problemId").asString();
        var cases = arguments.required("cases");
        String first = history.firstExampleCases(step.runId(), problem, revisedAt);
        String previous = history.previousExampleResult(step.runId(), problem, revisedAt, step.createdAt(), step.id());
        return ExampleCoverage.project(
                first == null ? cases : json.readTree(first),
                cases,
                proof,
                previous == null ? null : json.readValue(previous, VerificationResult.class));
    }

    static VerificationResult forWorkspace(Step step, AgentStore store, Instant revisedAt) {
        var latest = refresh(step, store.events, store.json);
        if (latest == null
                || !latest.stale()
                || latest.target() != VerificationTarget.CANDIDATE
                || step.status() != AgentActionStatus.SUCCEEDED
                || !latest.counts().successful()) return project(step, latest, store.db, store.json, revisedAt);
        // 同一工作刚刚应用该批候选时，历史验证仍然成功。它无法证明追加后的整套测试数据。
        String job =
                store.json.readTree(step.arguments()).required("candidateJobId").asString();
        if (!store.db.appliedAfterCheck(step.runId(), step.problemId(), job, step.updatedAt())) return latest;
        return new VerificationResult(
                latest.runId(),
                latest.kind(),
                latest.target(),
                true,
                true,
                latest.counts(),
                latest.failedOrdinals(),
                "这批候选已确认应用。验证只覆盖当时选取的候选组。",
                latest.coverage());
    }

    private static VerificationResult refresh(Step step, AgentEvents events, ObjectMapper json) {
        if (step == null || step.jobId() == null) return null;
        var receipt = events.jobResult(TOOL, step.problemId(), step.jobId());
        return receipt.waiting() || receipt.result() == null
                ? null
                : json.readValue(receipt.result(), VerificationResult.class);
    }

    public void requireExamples(Input input) {
        if (!input.scope().bot().tools().contains(TOOL)) return;
        var run = input.scope().run();
        var step = db.lastExampleCheck(run.id(), input.text("problemId"), run.revisedAt());
        if (step == null || step.status() != AgentActionStatus.SUCCEEDED)
            throw invalid("请先用 testdata_verify 的 ORACLE 模式独立核对自编边界预期，未消耗驱动轮次。");
        var args = json.readTree(step.arguments());
        if (!input.args().required("cases").equals(args.path("cases")))
            throw invalid("本批边界输入、顺序或期望已变化，请重新独立核对同批 cases。");
        var source = args.path("source").stringValue("");
        if (!source.isBlank()
                && (source.strip().equals(input.text("referenceSource").strip())
                        || source.strip().equals(input.text("wrongSource").strip())))
            throw invalid("独立答案程序不能直接复用驱动对照解。");
        var proof = project(step, refresh(step, events, json), db, json, run.revisedAt());
        if (proof != null && proof.coverage() != null && !proof.coverage().fullBatch())
            throw invalid("子集不能代替整批验证，请先按首批输入和顺序完整复验。");
        if (proof == null
                || proof.stale()
                || !proof.passed()
                || !proof.counts().successful()
                || proof.counts().total() != args.path("cases").size()
                || proof.target() != VerificationTarget.EXAMPLES
                || proof.kind() != VerificationKind.ORACLE) throw invalid("独立预期验证尚未通过或已失效，请核对后重试。");
    }
}
