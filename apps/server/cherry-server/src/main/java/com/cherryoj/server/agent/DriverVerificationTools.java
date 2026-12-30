package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentDtos.DriverVerification;
import com.cherryoj.agent.AgentDtos.Tool;
import com.cherryoj.agent.AgentEvents;
import com.cherryoj.agent.DriverChecks;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.States.ProblemStatus;
import com.cherryoj.contract.States.Visibility;
import com.cherryoj.contract.judging.ProblemJudgeSnapshot;
import com.cherryoj.contract.judging.VerificationCounts;
import com.cherryoj.judging.application.DriverVerifier;
import com.cherryoj.judging.application.ExecutionProfileService;
import com.cherryoj.judging.judge.JudgeGateway.TrialCase;
import com.cherryoj.judging.problem.ProblemTestDataClient;
import com.cherryoj.judging.problem.ProblemTestDataException;
import com.cherryoj.problem.application.AdminProblemService;
import com.cherryoj.submission.application.JudgeSources;
import com.cherryoj.text.Utf8;
import java.util.List;
import tools.jackson.databind.ObjectMapper;

/** 只接收模型编写的对照解和边界用例。驱动、前缀、数据位置和资源限制全部由服务端提供。 */
record DriverVerificationTools(
        ObjectMapper json,
        AgentEvents events,
        AdminProblemService admin,
        ProblemLanguageTools languages,
        com.cherryoj.agent.DataChecks checks,
        DriverEvidence evidence,
        ExecutionProfileService profiles,
        ProblemTestDataClient data,
        DriverVerifier verifier)
        implements Provider {
    @Override
    public void register(Tools tools) {
        tools.register(
                new Tool(
                        DriverChecks.TOOL,
                        "验证评测驱动",
                        "运行与标定",
                        "仅在用私有 CORE 题。提供同签名正确解、每点故意答错的解、1–8 组边界用例。隔离运行边界和正式数据。每门最多三轮，只能修复失败的语言后复验。",
                        true),
                Tools.workParameters(json).required(DriverChecks.TOOL),
                events::sandboxEnabled,
                Tools.Policy.of(WORK, RELEASE, DELEGATE),
                Execution.EXTERNAL,
                this::review,
                this::verify);
    }

    private record Binding(
            long rowVersion,
            String languageId,
            String fingerprint,
            String testDataDigest,
            int testcaseCount,
            int attempts) {}

    private List<TrialCase> cases(Input i) {
        return i.args()
                .required("cases")
                .valueStream()
                .map(row -> new TrialCase(
                        row.required("input").asString(),
                        row.required("expected").asString()))
                .toList();
    }

    private String review(Input i) {
        if (!events.sandboxEnabled()) throw invalid("当前环境没有受信隔离沙箱。");
        if (i.text("referenceSource").isBlank()
                || i.text("wrongSource").isBlank()
                || i.text("referenceSource")
                        .strip()
                        .equals(i.text("wrongSource").strip())) throw invalid("请提供不同的正确解和错解。");
        for (var row : cases(i)) {
            if (!Utf8.fits(row.input(), States.DRIVER_CASE_BYTES)
                    || !Utf8.fits(row.expected(), States.DRIVER_CASE_BYTES))
                throw invalid("边界用例输入与期望输出各限 16 KiB UTF-8。");
        }
        String id = i.text("problemId");
        String languageId = i.text("languageId");
        checks.requireExamples(i);
        var problem = admin.getProblem(id);
        if (problem.status() != ProblemStatus.ACTIVE
                || problem.visibility() != Visibility.PRIVATE
                || problem.codeMode() != CodeMode.CORE) throw invalid("只能验证在用私有 CORE 题的评测驱动。");
        if (!languages.targets(i, problem).contains(languageId)) throw invalid("语言不在本次目标内。");
        var state = evidence.inspect(i.scope(), problem, List.of(languageId));
        var result = state.results().get(languageId);
        if (result.status() == AgentDriverStatus.PASSED) throw invalid("这门语言的当前驱动已经验证通过。");
        if (result.attempts() >= States.DRIVER_ATTEMPT_LIMIT) throw invalid("此语言的驱动验证已达到本次上限。");
        String fingerprint = state.fingerprints().get(languageId);
        if (fingerprint == null) throw invalid("请先配置语言、测试数据和有效的运行限制。");
        return json.writeValueAsString(new Binding(
                problem.rowVersion(),
                languageId,
                fingerprint,
                problem.testData().digest(),
                problem.testData().testcaseCount(),
                result.attempts()));
    }

    private Outcome verify(Input i) {
        String id = i.text("problemId");
        var binding = json.readValue(i.baseline(), Binding.class);
        String languageId = binding.languageId();
        var problem = admin.getProblem(id);
        if (problem.rowVersion() != binding.rowVersion()
                || problem.visibility() != Visibility.PRIVATE
                || problem.status() != ProblemStatus.ACTIVE
                || problem.testData() == null) throw conflict("题目状态已变化，请重新核对。");
        var language = problem.allowedLanguages().stream()
                .filter(row -> row.id().equals(languageId))
                .findFirst()
                .orElseThrow(() -> conflict("语言配置已变化。"));
        var snapshot = new ProblemJudgeSnapshot(
                id,
                problem.title(),
                languageId,
                problem.codeMode().name(),
                language.judgeTemplate(),
                language.solutionPrefix());
        if (problem.codeMode() != CodeMode.CORE || !JudgeSources.consistent(snapshot)) throw invalid("评测驱动或前缀不完整。");
        var reference = JudgeSources.of(snapshot, i.text("referenceSource"));
        var wrong = JudgeSources.of(snapshot, i.text("wrongSource"));
        DriverVerifier.Result result;
        try {
            var profile = profiles.resolve(id, languageId, ExecutionProfileService.Purpose.FORMAL);
            if (!binding.testDataDigest().equals(profile.testDataDigest())
                    || !binding.fingerprint()
                            .equals(evidence.fingerprint(
                                    problem, language, profile.languageCalibrationId(), profile.effectiveLimits())))
                throw conflict("驱动、测试数据或限制已变化，请重新核对。");
            var files = data.byDigest(id, binding.testDataDigest());
            if (files.testcaseCount() != binding.testcaseCount()) throw conflict("测试数据已变化。");
            result = verifier.verify(
                    profile,
                    files,
                    reference.mainFileSource(),
                    reference.solutionFileSource(),
                    wrong.solutionFileSource(),
                    cases(i),
                    i.guard());
        } catch (ExecutionProfileService.Rejected | ProblemTestDataException unavailable) {
            throw conflict("评测条件已变化，请检查语言节点、测试数据和限制。");
        }
        i.guard().run();
        if (!i.baseline().equals(review(i))) throw conflict("验证过程中题目或限制发生变化，结果无效。");
        var status = result.blocked()
                ? AgentDriverStatus.BLOCKED
                : result.success() ? AgentDriverStatus.PASSED : AgentDriverStatus.FAILED;
        String receipt = counts(result);
        String reason = result.success() ? null : result.reason() + receipt;
        var verification = new DriverVerification(
                status,
                binding.attempts() + 1,
                result.passed(),
                result.total(),
                reason,
                receipt(result.edge()),
                receipt(result.formal()));
        String summary = language.displayName()
                + (result.success() ? " 驱动验证通过。" + receipt : (result.blocked() ? " 驱动验证受阻，" : " 驱动未通过，") + reason);
        return new Outcome(summary, json.writeValueAsString(verification), id, null, false, !result.success());
    }

    private static VerificationCounts receipt(DriverVerifier.Counts counts) {
        return VerificationCounts.finished(counts.total(), counts.executed(), counts.passed(), counts.unconfirmed());
    }

    private static String counts(DriverVerifier.Result result) {
        int executed = result.edge().executed() + result.formal().executed();
        int unknown = result.edge().unconfirmed() + result.formal().unconfirmed();
        int skipped = result.total() - executed - unknown;
        return "已执行 " + executed + " 项（边界 " + result.edge().executed() + "，正式数据 "
                + result.formal().executed()
                + "），符合预期 " + result.passed() + " 项"
                + (skipped > 0 ? "，未执行 " + skipped + " 项" : "")
                + (unknown > 0 ? "，无法确认 " + unknown + " 项" : "") + "。";
    }
}
