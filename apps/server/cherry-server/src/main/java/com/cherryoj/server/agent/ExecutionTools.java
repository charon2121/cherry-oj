package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;
import static com.cherryoj.agent.Tools.*;
import static com.cherryoj.agent.Tools.Execution.EXTERNAL;
import static com.cherryoj.agent.Tools.Trait.*;

import com.cherryoj.agent.AgentEvents;
import com.cherryoj.agent.Tools;
import com.cherryoj.contract.States.CalibrationStatus;
import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ProblemJudgeSnapshot;
import com.cherryoj.judging.application.ExecutionProfileService;
import com.cherryoj.judging.trial.CustomRunDtos;
import com.cherryoj.judging.trial.CustomRunService;
import com.cherryoj.problem.api.LimitRequests.CalibrateProblemRequest;
import com.cherryoj.problem.application.ProblemCalibrationService;
import com.cherryoj.problem.application.ProblemCalibrationService.DraftApproval;
import com.cherryoj.problem.application.ProblemJudgeSnapshotService;
import com.cherryoj.server.submissions.TrialAdmission;
import com.cherryoj.submission.application.JudgeSources;
import com.cherryoj.text.Utf8;
import jakarta.validation.Validator;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/** 只能提交新生成的代码，不提供查询用户源码、运行命令或读取执行日志的能力。 */
record ExecutionTools(
        AgentEvents events,
        ObjectMapper json,
        Validator validator,
        ProblemCalibrationService limits,
        ProblemJudgeSnapshotService problems,
        ExecutionProfileService profiles,
        TrialAdmission admission,
        CustomRunService trials,
        @Value("${cherry.custom-run.enabled}") boolean trialsEnabled)
        implements Provider {
    private static final String GROUP = "运行与标定";
    private static final Field PROBLEM = id("problemId");

    @Override
    public void register(Tools tools) {
        tools.addWhen(
                () -> trialsEnabled && events.sandboxEnabled(),
                "code_run",
                "自测生成的代码",
                GROUP,
                "对可作答的公开题用自带输入进行一次沙箱运行。返回执行状态、耗时、内存和与所给期望输出逐字比较的结果，不产生正式提交。",
                true,
                Tools.Policy.of(DELEGATE),
                EXTERNAL,
                i -> trial(i).baseline(),
                this::run,
                PROBLEM,
                field("languageId", "题目支持的语言", 32),
                field("source", "本轮生成的程序或 CORE 核心代码", 36000),
                field("input", "自带输入", 10000),
                field("expectedOutput", "预期输出，含换行", 10000));
        tools.add(
                "problem_limits",
                "查看运行限制",
                GROUP,
                "读取生效的基准、推导或覆盖限制，不读取历史代码。",
                false,
                Tools.Policy.of(READ, RELEASE),
                EXTERNAL,
                i -> null,
                this::readLimits,
                PROBLEM);
        tools.addWhen(
                events::sandboxEnabled,
                "calibration_run",
                "执行标定",
                GROUP,
                "在私有题当前测试数据上运行生成的标程，成功后将实际变更运行限制。",
                true,
                Tools.Policy.of(MUTATION),
                EXTERNAL,
                this::reviewCalibration,
                this::calibrate,
                PROBLEM,
                field(
                        "request",
                        "JSON 对象字符串，字段 languageId、kind（BASE 或 OVERRIDE）、cpuNs、clockNs（正整数或 null）、memoryBytes、referenceSource（生成的代码）",
                        48000));
    }

    private record Trial(ProblemJudgeSnapshot snapshot, ExecutionProfile profile, String baseline) {}

    private void sandbox() {
        if (!events.sandboxEnabled()) throw invalid("此环境未授权 Agent 使用隔离沙箱。");
    }

    private Trial trial(Input i) {
        sandbox();
        if (!trialsEnabled) throw invalid("当前部署未开放自测。");
        if (i.text("source").isBlank()) throw invalid("请提供本轮生成的代码。");
        String problem = i.text("problemId"), language = i.text("languageId");
        var snapshot = problems.resolve(problem, language);
        if (!JudgeSources.consistent(snapshot)) throw conflict("题目当前不可运行。");
        try {
            var profile = profiles.resolve(problem, language, ExecutionProfileService.Purpose.TRIAL);
            var state = json.createObjectNode()
                    .put("problemId", problem)
                    .put("testDataDigest", profile.testDataDigest())
                    .put("configuration", Utf8.sha256(json.writeValueAsString(snapshot)))
                    .put("calibrationId", profile.languageCalibrationId());
            state.set("limits", json.valueToTree(profile.effectiveLimits()));
            return new Trial(snapshot, profile, json.writeValueAsString(state));
        } catch (ExecutionProfileService.Rejected e) {
            throw conflict("自测需要有效的运行限制和在线节点。");
        }
    }

    private Outcome run(Input i) {
        return admission.run(i.owner(), deadline -> {
            var target = trial(i);
            if (!target.baseline().equals(i.baseline())) throw conflict("题目或执行条件已变化。");
            var files = JudgeSources.of(target.snapshot(), i.text("source"));
            var run = trials.run(
                    new CustomRunDtos.Request(
                            UUID.fromString(i.text("problemId")),
                            i.text("languageId"),
                            files.mainFileSource(),
                            files.solutionFileSource(),
                            files.solutionPrefixLineCount(),
                            i.text("input"),
                            deadline),
                    null,
                    target.profile());
            var result = json.createObjectNode()
                    .put("status", run.status())
                    .put("cpuNs", run.cpuNs())
                    .put("memoryBytes", run.memoryBytes());
            if (run.stdout() != null)
                result.put("truncated", run.stdout().truncated())
                        .put(
                                "outputMatches",
                                !run.stdout().truncated()
                                        && i.text("expectedOutput")
                                                .equals(run.stdout().text()));
            return Outcome.done("自测结果 " + run.status(), json.writeValueAsString(result));
        });
    }

    private Outcome readLimits(Input i) {
        var data = json.createArrayNode();
        for (var row : limits.limits(i.text("problemId"), i.owner()).languages()) {
            data.addObject()
                    .put("languageId", row.languageId())
                    .put("source", row.limitSource())
                    .put("method", row.method())
                    .put("cpuNs", row.cpuNs())
                    .put("memoryBytes", row.memoryBytes())
                    .put("clockNs", row.clockNs());
        }
        return Outcome.done("已读取运行限制", json.writeValueAsString(data));
    }

    private CalibrateProblemRequest calibration(Input i) {
        try {
            var body = json.readValue(i.text("request"), CalibrateProblemRequest.class);
            if (body == null || !validator.validate(body).isEmpty()) throw invalid("请检查标程、语言及运行限制。");
            return body;
        } catch (JacksonException error) {
            throw invalid("标定参数格式无效。");
        }
    }

    private String reviewCalibration(Input i) {
        sandbox();
        calibration(i);
        return json.writeValueAsString(limits.reviewDraft(i.text("problemId"), i.owner()));
    }

    private Outcome calibrate(Input i) {
        var result = limits.calibrate(
                i.text("problemId"),
                calibration(i),
                i.owner(),
                null,
                json.readValue(i.baseline(), DraftApproval.class),
                i.guard());
        var data = json.createObjectNode()
                .put("id", result.id())
                .put("status", result.status().name());
        var stats = result.benchmarkSummary();
        if (stats != null)
            data.put("verdict", stats.verdict().name())
                    .put("maxCpuNs", stats.maxCpuNs())
                    .put("maxMemoryBytes", stats.maxMemoryBytes())
                    .put("maxClockNs", stats.maxClockNs());
        boolean failed = result.status() != CalibrationStatus.VALID;
        return new Outcome(
                failed ? "标定未通过" : "标定已生效", json.writeValueAsString(data), result.problemId(), null, false, failed);
    }
}
