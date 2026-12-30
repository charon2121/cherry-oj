package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.VerificationResult;
import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.VerificationTarget;
import java.util.List;
import java.util.StringJoiner;
import java.util.stream.Collectors;

/** 聊天里的验证结论只取已核实的回执。模型可以决定接下来做什么，不能替代实际执行记录。 */
final class VerificationReceipt {
    private VerificationReceipt() {}

    static String text(Workspace ws) {
        if (ws == null) return null;
        String detail = drivers(ws);
        if (ws.dataVerification() == null) return detail;
        String verified = data(ws.dataVerification());
        if (ws.dataVerification().stale() && ws.dataVerification().passed())
            verified += "题目当前有 " + ws.testcaseCount() + " 组测试数据。";
        if (detail != null) return verified + "\n" + detail;
        if (ws.delivery() == AgentDelivery.READY || ws.delivery() == AgentDelivery.PUBLISHED) verified += status(ws);
        return verified + "数据验证未创建正式提交。";
    }

    static String data(VerificationResult result) {
        var c = result.counts();
        String target = switch (result.target()) {
            case CURRENT -> "已保存的测试数据";
            case CANDIDATE -> "候选数据";
            case EXAMPLES -> "自编对照";
        };
        String method = switch (result.kind()) {
            case INPUT -> "输入检查";
            case CUSTOM -> "自定义验证";
            case ORACLE -> "独立答案核对";
        };
        String detail = target + "的" + method
                + (c.executed() == c.total() && c.total() > 0
                        ? "实测 " + c.passed() + "/" + c.total() + " 通过。"
                        : "共 " + c.total() + " 组，实际执行 " + c.executed() + " 组，通过 " + c.passed() + " 组"
                                + (c.skipped() > 0 ? "，未执行 " + c.skipped() + " 组" : "")
                                + (c.unconfirmed() > 0 ? "，无法确认 " + c.unconfirmed() + " 组" : "") + "。");
        var batch = result.coverage();
        if (batch != null && result.target() == VerificationTarget.EXAMPLES) {
            if (!batch.fullBatch()) {
                detail += "首批共 " + batch.originalTotal() + " 组，本次未完整覆盖。";
                if (!batch.originalOrdinals().isEmpty()) {
                    detail += "本次对应原序号 " + numbers(batch.originalOrdinals()) + "。";
                }
            }
            if (!batch.changedOrdinals().isEmpty()) detail += "相对首批修改了第 " + numbers(batch.changedOrdinals()) + " 组预期。";
            if (batch.unchangedRounds() > 0) detail += "相同范围连续 " + batch.unchangedRounds() + " 轮通过数未增加。";
        }
        if (!result.failedOrdinals().isEmpty()) {
            var failed = result.failedOrdinals();
            if (batch != null
                    && !batch.fullBatch()
                    && batch.originalOrdinals().size() == c.total()
                    && !batch.originalOrdinals().contains(0)) {
                var original = failed.stream()
                        .map(n -> batch.originalOrdinals().get(n - 1))
                        .toList();
                detail += "原第 " + numbers(original) + " 组未通过。";
            } else detail += "本次第 " + numbers(failed) + " 组未通过。";
        }
        return detail + (result.reason() == null ? "" : result.reason());
    }

    private static String numbers(List<Integer> ordinals) {
        return ordinals.stream().map(i -> i == 0 ? "无法定位" : i.toString()).collect(Collectors.joining("、"));
    }

    static String drivers(Workspace ws) {
        if (ws == null || ws.checkedAt() == null || ws.languages().isEmpty()) return null;
        var rows = new StringJoiner("\n");
        boolean attempted = false;
        int count = 0;
        for (var language : ws.languages()) {
            var proof = language.driverVerification();
            if (proof == null) continue;
            if (proof.status() != AgentDriverStatus.PASSED) {
                if (proof.attempts() == 0) continue;
                attempted = true;
                rows.add(language.displayName() + " · " + proof.attempts() + " 轮，驱动尚未验证通过。"
                        + (proof.reason() == null ? "" : proof.reason()));
                continue;
            }
            count++;
            attempted |= proof.attempts() > 0;
            String origin = proof.attempts() == 0 ? "复用上次结果" : "第 " + proof.attempts() + " 轮";
            String score = proof.passed() + "/" + proof.total() + " 项符合预期";
            // 既有通过记录保证两份解都完整执行。失败或缺失明细时不能从计划总数推算实际执行量。
            int formal = proof.formal() == null
                    ? 2 * ws.testcaseCount()
                    : proof.formal().executed();
            int edges =
                    proof.edge() == null ? proof.total() - formal : proof.edge().executed();
            String detail = edges > 0 && formal > 0 ? "（边界 " + edges + " 项，正式数据 " + formal + " 项）" : "";
            rows.add(language.displayName() + " · " + origin + "，" + score + detail);
        }
        if (rows.length() == 0
                || !attempted && ws.delivery() != AgentDelivery.READY && ws.delivery() != AgentDelivery.PUBLISHED)
            return null;
        String outcome = status(ws);
        String title = count == ws.languages().size()
                ? count + " 门目标语言的驱动均已验证通过。"
                : count + "/" + ws.languages().size() + " 门目标语言的驱动验证通过。";
        return title + outcome + "\n" + rows + "\n正确解和错解分别计数，驱动验证未创建正式提交。";
    }

    static String status(Workspace ws) {
        return ws.published() ? ws.ready() ? "题目已公开，可以正式提交。" : "题目已公开。" : ws.ready() ? "题目已通过公开检查，仍为私有。" : "题目仍为私有。";
    }
}
