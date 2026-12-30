package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.Workspace;
import com.cherryoj.agent.AgentDtos.WorkspaceLanguage;
import com.cherryoj.agent.AgentRows.Step;
import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentDelivery;
import com.cherryoj.contract.States.AgentDriverStatus;
import java.util.*;

/** 交付、纠偏、用量耗尽和进度查询共用同一份已核对事实。 */
final class WorkOutcome {
    private WorkOutcome() {}

    static boolean needsInspection(Workspace ws) {
        return ws != null && ws.problemId() != null;
    }

    static boolean needsCheck(WorkspaceLanguage language) {
        var check = language.driverVerification();
        return check != null && check.status() != AgentDriverStatus.PASSED;
    }

    private static boolean unfinishedVerification(Workspace ws) {
        return ws.dataVerification() != null && !ws.dataVerification().passed()
                || ws.languages().stream()
                        .anyMatch(l -> needsCheck(l) && l.driverVerification().attempts() > 0);
    }

    static boolean delivered(Workspace ws) {
        return missing(ws).isEmpty();
    }

    static String missing(Workspace ws) {
        if (ws == null) return "";
        if (ws.waiting() != null) return ws.waiting().reason();
        if (ws.dataVerification() != null && !ws.dataVerification().passed())
            return VerificationReceipt.data(ws.dataVerification());

        boolean checking = unfinishedVerification(ws);
        if (ws.delivery() == AgentDelivery.GENERAL && !checking) return "";
        if (ws.problemId() == null) return "还没有保存目标题目。";
        if (ws.checkedAt() == null) return "还没有核对最新题目状态。";
        if (ws.delivery() == AgentDelivery.DRAFT && ws.published()) return "该题已经公开，不能作为私有草稿交付。";

        if (ws.delivery() == AgentDelivery.DRAFT && !checking) return "";
        if (ws.testcaseCount() == 0) return "还没有正式测试数据，题面样例不能代替测试点。";

        if (ws.delivery() == AgentDelivery.TEST_DATA && !checking) return "";
        var pending = ws.languages().stream()
                .filter(l -> !l.ready())
                .map(l -> l.displayName() + "（" + l.reason() + "）")
                .toList();
        if (!pending.isEmpty()) return "尚未就绪的语言有 " + String.join("、", pending) + "。";
        if (!ws.limitsReady()) return "当前测试数据还没有有效的运行限制。";
        var drivers = ws.languages().stream().filter(WorkOutcome::needsCheck).toList();
        if (!drivers.isEmpty()) {
            var first = drivers.getFirst();
            var detail = first.driverVerification();
            String reason = detail.reason() == null ? "" : detail.reason();
            return first.displayName() + (drivers.size() > 1 ? " 等 " + drivers.size() + " 门语言" : "") + "的驱动尚未验证通过。"
                    + reason;
        }
        if (!ws.ready()) return "还没有通过公开检查。";

        return ws.delivery() == AgentDelivery.PUBLISHED && !ws.published() ? "题目仍为私有，尚未公开。" : "";
    }

    static String report(Workspace ws) {
        if (ws == null) return "";
        if (ws.waiting() != null) return ws.waiting().reason();
        // 验证已完成而发布前的模型调用中断时，保留验证结果并分开说明交付状态。

        if (ws.checkedAt() == null && ws.dataVerification() != null)
            return VerificationReceipt.data(ws.dataVerification());
        if (ws.checkedAt() != null) {
            var receipt = VerificationReceipt.text(ws);
            if (receipt != null) {
                if (unfinishedVerification(ws)
                        || delivered(ws)
                        || ws.delivery() == AgentDelivery.PUBLISHED && ws.ready() && !ws.published()) return receipt;
                return receipt + missing(ws);
            }
        }
        if (ws.delivery() == AgentDelivery.GENERAL) return "";
        if (ws.delivery() == AgentDelivery.PUBLISHED && delivered(ws))
            return VerificationReceipt.status(ws) + "共 " + ws.testcaseCount() + " 组测试数据。";
        String saved = ws.problemId() == null || ws.checkedAt() == null
                ? ""
                : (ws.published() ? "题目已公开" : "已保存私有草稿")
                        + (ws.testcaseCount() > 0 ? "，含 " + ws.testcaseCount() + " 组测试数据" : "") + "。";
        return saved + (delivered(ws) ? "" : missing(ws));
    }

    // 状态就绪不代表已执行本次要求。只在本次修订对同一目标的最后操作完成交付时收尾。
    static boolean completedByReceipt(Work run, Workspace ws, Tools tools, List<Step> history, boolean atBudget) {
        if (ws == null || ws.problemId() == null || !delivered(ws) || history.isEmpty()) return false;
        Step last = history.getFirst();
        if (last.status() != AgentActionStatus.SUCCEEDED
                || !ws.problemId().equals(last.problemId())
                || run.revisedAt() != null && last.createdAt().isBefore(run.revisedAt())) return false;

        // 只依赖当前目标实际需要的凭证。无驱动的目标不要求补造一次驱动实测。
        return switch (ws.delivery()) {
            case PUBLISHED -> "problem_publish".equals(last.tool());
            case READY ->
                DriverChecks.TOOL.equals(last.tool())
                                && ws.languages().stream().anyMatch(l -> l.driverVerification() != null)
                        || atBudget && tools.policy(last.tool()).mutation();
            case DRAFT -> atBudget && ("problem_create".equals(last.tool()) || "problem_update".equals(last.tool()));
            case TEST_DATA ->
                atBudget
                        && ("testdata_apply".equals(last.tool())
                                || "testdata_edit".equals(last.tool())
                                || DataChecks.TOOL.equals(last.tool()) && ws.dataVerification() != null);
            case GENERAL ->
                atBudget
                        && ws.dataVerification() != null
                        && (DataChecks.TOOL.equals(last.tool())
                                || "testdata_apply".equals(last.tool())
                                        && ws.dataVerification().stale());
        };
    }
}
