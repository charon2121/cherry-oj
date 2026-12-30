package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.DriverVerification;
import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.persistence.WorkHistory.Entry;
import com.cherryoj.contract.States;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.VerificationTarget;
import com.cherryoj.contract.judging.VerificationCounts;
import java.util.Objects;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/** 将领域回执投影为可比较的结果。业务明细、程序和原始输出不进入汇总。 */
record ActionScore(
        String label,
        String basis,
        VerificationCounts counts,
        boolean stale,
        boolean reported,
        Integer unchangedRounds) {
    private ActionScore(String label, String basis, VerificationCounts counts, boolean stale) {
        this(label, basis, counts, stale, false, null);
    }

    int total() {
        return counts == null ? 0 : counts.total();
    }

    boolean comparable() {
        return !stale && total() > 0 && counts.executed() == total();
    }

    String display() {
        if (stale) return "已失效";
        if (counts == null) return "无完整回执";
        return counts.passed() + "/" + counts.total()
                + (comparable() ? "" : "（实跑 " + counts.executed() + "，未确认 " + counts.unconfirmed() + "）");
    }

    static boolean required(String tool) {
        return DataChecks.TOOL.equals(tool) || DriverChecks.TOOL.equals(tool) || "code_run".equals(tool);
    }

    int stagnantAfter(ActionScore previous, int stagnant) {
        if (!comparable()) return 0;
        // 自编批次的连续轮次按原组号和前一次实际核对决定。中间换过批次就已重置，不能跳过它重新累计。
        if (unchangedRounds != null) return unchangedRounds;
        return previous != null
                        && previous.comparable()
                        && !counts.successful()
                        && counts.passed() <= previous.counts().passed()
                ? stagnant + 1
                : 0;
    }

    /** 比较工具报告的业务结论，不能把工具调用成功直接算作每个检查点都成功。 */
    static ActionScore from(ObjectMapper json, Entry row, Workspace ws) {
        if (row.binding() != null && row.receipt() != null && row.selection() != null) {
            try {
                switch (row.tool()) {
                    case DataChecks.TOOL -> {
                        var result = json.readValue(row.receipt(), VerificationResult.class);
                        if (result == null
                                || result.target() == null
                                || result.kind() == null
                                || result.counts() == null) break;
                        var base = json.readTree(row.binding());
                        String target = switch (result.target()) {
                            case EXAMPLES ->
                                result.coverage() != null && result.coverage().fullBatch() ? "自编整批" : "自编局部";
                            case CURRENT -> "已保存数据";
                            case CANDIDATE -> "候选数据";
                        };
                        String kind = switch (result.kind()) {
                            case INPUT -> "输入检查";
                            case ORACLE -> "独立核对";
                            case CUSTOM -> "自定义验证";
                        };
                        // 自编批次的 testDataDigest 包括预期本身，修正预期仍属于原输入范围。
                        String basis = target + kind + "/" + base.required("rowVersion") + "/" + base.path("version")
                                + (result.target() == VerificationTarget.EXAMPLES
                                        ? ""
                                        : "/" + base.required("testDataDigest"));
                        var current = ws == null ? null : ws.dataVerification();
                        boolean stale = result.stale()
                                || current != null
                                        && current.stale()
                                        && current.runId().equals(result.runId());
                        // 当前报告由工作区负责展示。不同输入、报告或修订即使分数相同也不能合并。
                        boolean reported = current != null
                                && ws.waiting() == null
                                && Objects.equals(ws.problemId(), row.problemId())
                                && current.runId().equals(result.runId())
                                && current.counts().equals(result.counts());
                        Integer unchanged = result.target() == VerificationTarget.EXAMPLES && result.coverage() != null
                                ? result.coverage().unchangedRounds()
                                : null;
                        return new ActionScore(target + kind, basis, result.counts(), stale, reported, unchanged);
                    }
                    case DriverChecks.TOOL -> {
                        var result = json.readValue(row.receipt(), DriverVerification.class);
                        if (result == null || result.status() == null) break;
                        String fingerprint = json.readTree(row.binding())
                                .required("fingerprint")
                                .asString();
                        var counts = result.edge() == null || result.formal() == null
                                ? null
                                : VerificationCounts.finished(
                                        result.total(),
                                        result.edge().executed()
                                                + result.formal().executed(),
                                        result.passed(),
                                        result.edge().unconfirmed()
                                                + result.formal().unconfirmed());
                        return new ActionScore(
                                language(row) + "驱动验证",
                                fingerprint,
                                counts,
                                result.status() == AgentDriverStatus.PENDING || driverChanged(row, ws),
                                driverReported(row, ws, result),
                                null);
                    }
                    case "code_run" -> {
                        var result = json.readTree(row.receipt());
                        String status = result.required("status").asString();
                        if (!States.RunStatus.accepts(status)) break;
                        boolean finished = States.RunStatus.COMPLETED.name().equals(status);
                        boolean truncated = result.path("truncated").asBoolean(false);
                        boolean success = finished
                                && !truncated
                                && result.path("outputMatches").asBoolean(false);
                        String conclusion = !finished
                                ? status
                                : truncated
                                        ? "输出已截断"
                                        : !result.has("outputMatches") ? "缺少比对结果" : success ? "输出与预期一致" : "输出与预期不匹配";
                        return new ActionScore(
                                language(row) + "自测（本次" + conclusion + "）",
                                row.binding(),
                                VerificationCounts.finished(1, 1, success ? 1 : 0, 0),
                                false);
                    }
                }
            } catch (JacksonException | IllegalArgumentException missingProof) {
                // 旧版或残缺回执仅保留操作状态，不能据此比较执行成绩。
            }
        }
        if ("code_run".equals(row.tool())) {
            String reason = row.status() == AgentActionStatus.REJECTED ? "已拒绝，未执行" : "未确认执行结果";
            return new ActionScore(language(row) + "自测（本次" + reason + "）", row.binding(), null, false);
        }
        return new ActionScore("", row.binding(), null, false);
    }

    private static String language(Entry row) {
        return row.languageId() != null && row.languageId().matches(States.LANGUAGE_ID_PATTERN)
                ? row.languageId() + " "
                : "";
    }

    private static boolean driverChanged(Entry row, Workspace ws) {
        if (ws == null || ws.checkedAt() == null || !Objects.equals(row.problemId(), ws.problemId())) return false;
        for (var language : ws.languages()) {
            if (!language.languageId().equals(row.languageId())) continue;
            var current = language.driverVerification();
            return current != null && current.attempts() > 0 && current.status() == AgentDriverStatus.PENDING;
        }
        return false;
    }

    private static boolean driverReported(Entry row, Workspace ws, DriverVerification result) {
        if (ws == null
                || ws.checkedAt() == null
                || ws.waiting() != null
                || result.attempts() == 0
                || !Objects.equals(row.problemId(), ws.problemId())) return false;
        return ws.languages().stream()
                .anyMatch(l -> l.languageId().equals(row.languageId()) && result.equals(l.driverVerification()));
    }
}
