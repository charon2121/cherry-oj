package com.cherryoj.agent;

import com.cherryoj.agent.model.AgentModel.Function;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/** 对本次修订的真实结果做决策。历史最佳只供比较，只有领域重查通过的当前成果能约束下一步。 */
record WorkReview(WorkEvidence evidence, Map<String, String> completed) {
    private static final int INVESTIGATE_AFTER = 2;

    private boolean needsInvestigation() {
        return evidence.latestTool() != null
                && (evidence.regressed() || evidence.stagnant() >= INVESTIGATE_AFTER)
                && !evidence.investigated();
    }

    List<Function> available(List<Function> offered, Predicate<String> canInvestigate) {
        // 只从已授权、当前可执行的集合减去重复动作。没有探查授权时允许模型按已有回执纠错。
        boolean investigate = needsInvestigation()
                && offered.stream().anyMatch(f -> !completed.containsKey(f.name()) && canInvestigate.test(f.name()));
        return offered.stream()
                .filter(f -> !completed.containsKey(f.name()))
                .filter(f -> !investigate
                        || !evidence.latestTool().equals(f.name())
                                && !EnvironmentTools.DESCRIBE.equals(f.name())
                                && !"work_progress".equals(f.name()))
                .toList();
    }

    String advice() {
        if (needsInvestigation()) return "本次出现退步或多轮停滞。有权限调查时先核查相关资源、回执或版本。没有对应查询权限时利用已有回执纠错。只在有新依据时重试，无法继续则说明阻碍。";
        if (evidence.investigated() && evidence.stagnant() >= INVESTIGATE_AFTER)
            return "已调查。请根据新证据重新检查导致失败的假设。不同实现得到同一差异时，独立推导对照是否有误。区分只适用首轮的要求与始终不变的约束，只在原授权范围内修正，无法判断则说明原因。";
        if (evidence.stagnant() > 0 || evidence.regressed())
            return "请利用已有回执查明差异，保留已通过部分。区分原始要求与待核实的材料。反复观察到同一差异时，分别审查被测对象、检查方法和预期。只重试有新依据的改动，无法推进时报告阻碍。";
        return "";
    }

    String rejection(String name) {
        if (completed.containsKey(name)) return completed.get(name);
        if (needsInvestigation() && (name.equals(evidence.latestTool()) || name.equals(EnvironmentTools.DESCRIBE)))
            return advice();
        return null;
    }

    static String summarize(String receipt, WorkEvidence history) {
        String summary = history.summary();
        if (summary.isBlank()) return receipt;
        if (receipt == null || receipt.isBlank()) return summary;
        return receipt + "\n" + summary;
    }
}
