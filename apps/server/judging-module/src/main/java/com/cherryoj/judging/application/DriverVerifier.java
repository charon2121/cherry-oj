package com.cherryoj.judging.application;

import com.cherryoj.contract.judging.ExecutionProfile;
import com.cherryoj.contract.judging.ProblemTestData;
import com.cherryoj.judging.formal.FormalProperties;
import com.cherryoj.judging.judge.JudgeGateway;
import com.cherryoj.judging.judge.JudgeGateway.JudgeCallException;
import com.cherryoj.judging.judge.JudgeGateway.JudgeRequest;
import com.cherryoj.judging.judge.JudgeGateway.JudgeResult;
import com.cherryoj.judging.judge.JudgeGateway.TrialCase;
import com.cherryoj.judging.judge.LanguageCatalog;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

/** 用正式限制运行两种解。测试点来源由判题协议的 mode 决定，所有运行都只占用自测配额。 */
@Service
public class DriverVerifier {
    private final JudgeNodeRouter nodes;
    private final JudgeGateway judge;
    private final FormalProperties budgets;
    private final LanguageCatalog languages;

    public DriverVerifier(
            JudgeNodeRouter nodes, JudgeGateway judge, FormalProperties budgets, LanguageCatalog languages) {
        this.nodes = nodes;
        this.judge = judge;
        this.budgets = budgets;
        this.languages = languages;
    }

    /** 一项是一个解在一个测试点上的回执。断线后无法确认的项不能算成未执行。 */
    public record Counts(int passed, int executed, int total, int unconfirmed) {
        public Counts {
            if (passed < 0 || passed > executed || unconfirmed < 0 || executed + unconfirmed > total)
                throw new IllegalArgumentException("Invalid verification counts");
        }

        Counts add(Stage stage) {
            return new Counts(
                    passed + stage.passed(), executed + stage.executed(), total, unconfirmed + stage.unconfirmed());
        }
    }

    public record Result(Counts edge, Counts formal, String reason, boolean blocked) {
        public int passed() {
            return edge.passed() + formal.passed();
        }

        public int total() {
            return edge.total() + formal.total();
        }

        public boolean success() {
            return !blocked && reason == null && total() > 0 && passed() == total();
        }
    }

    private record Stage(int passed, int executed, int unconfirmed, String reason, boolean blocked) {
        private static Stage blocked(int unconfirmed, String reason) {
            return new Stage(0, 0, unconfirmed, reason, true);
        }
    }

    public Result verify(
            ExecutionProfile profile,
            ProblemTestData data,
            String driver,
            String reference,
            String wrong,
            List<TrialCase> cases,
            Runnable guard) {
        Counts edges = new Counts(0, 0, 2 * cases.size(), 0);
        Counts formal = new Counts(0, 0, 2 * data.testcaseCount(), 0);
        if (!profile.testDataDigest().equals(data.digest()) || cases.isEmpty() || data.testcaseCount() < 1)
            return new Result(edges, formal, "测试数据已变化，请重新核对。", true);
        var limits = profile.effectiveLimits();
        long edgeBudget;
        try {
            edgeBudget = budgets.formalBudgetNs(
                    languages.requiresCompilation(profile.languageId()),
                    limits.cpuNs(),
                    limits.clockNs(),
                    cases.size());
        } catch (IllegalArgumentException | ArithmeticException limit) {
            return new Result(edges, formal, "边界用例超过单次执行预算，请精简自编用例。", true);
        }

        // 优先检查自编边界用例，失败时可明确指向该用例，且无需再加载正式数据。
        for (boolean edge : List.of(true, false)) {
            int count = edge ? cases.size() : data.testcaseCount();
            var budget = Duration.ofNanos(edge ? edgeBudget : profile.executionBudgetNs());
            for (boolean positive : List.of(true, false)) {
                guard.run();
                var request = new JudgeRequest(
                        UUID.randomUUID().toString(),
                        profile.problemId(),
                        edge ? null : data.location(),
                        profile.languageId(),
                        driver,
                        positive ? reference : wrong,
                        limits,
                        edge ? "trial" : "submit",
                        edge ? cases : null);
                var stage = run(request, budget, count, edge ? null : data.digest(), positive);
                if (edge) edges = edges.add(stage);
                else formal = formal.add(stage);
                if (stage.reason() != null) {
                    String label = (positive ? "正确解" : "错解") + (edge ? " · 边界用例" : " · 正式数据");
                    return new Result(edges, formal, label + "，" + stage.reason(), stage.blocked());
                }
            }
        }
        return new Result(edges, formal, null, false);
    }

    private Stage run(JudgeRequest request, Duration budget, int count, String digest, boolean positive) {
        try (var lease = nodes.acquire(request.languageId(), JudgeNodeRouter.Workload.TRIAL)) {
            if (lease == null) return Stage.blocked(0, "当前没有空闲的隔离节点，请稍后重试。");
            JudgeResult result;
            try {
                result = judge.judge(lease.node().endpoint(), request, null, budget);
            } catch (JudgeCallException failure) {
                if (!Thread.currentThread().isInterrupted() && failure.fault() == JudgeGateway.Fault.NODE)
                    lease.markFailed();
                String reason = failure.fault() == JudgeGateway.Fault.BUSY ? "隔离节点繁忙，请稍后重试。" : "判题请求未完成，请核对节点后重试。";
                return Stage.blocked(
                        switch (failure.fault()) {
                            case REQUEST, BUSY -> 0;
                            case CANCELLED, NODE -> count;
                        },
                        reason);
            }
            // 即使整体为 WA，也要排除错解在部分用例被驱动绕过、误判 AC 的情况。
            var checked = result == null ? null : result.checkedTests(count);
            if (checked == null) {
                lease.markFailed();
                return Stage.blocked(count, "节点异常或判定不一致，无法确认验证结果。");
            }
            if ("CE".equals(result.verdict())) return new Stage(0, 0, 0, "编译失败（CE），请核对文件名、类型定义和方法签名。", false);
            if (digest != null && !digest.equals(result.testDataDigest()))
                return Stage.blocked(count, "执行数据指纹不符，请重新核对。");
            if (checked.executed() == 0) return Stage.blocked(count, "逐点判定不完整，请重新验证。");
            String expected = positive ? "AC" : "WA";
            String reason = null;
            int matches = 0;
            for (var item : result.testcaseResults()) {
                if (expected.equals(item.verdict())) matches++;
                else if (reason == null) {
                    String position = digest == null ? "第 " + item.idx() + " 组" : "有测试点";
                    String hint = !positive && "AC".equals(item.verdict())
                            ? "请检查是否跳过了用户代码、忽略返回值，或错解恰好答对。"
                            : "请核对输入解析、调用签名、输出和对照解。";
                    reason = position + "得到 " + item.verdict() + "，预期 " + expected + "。" + hint;
                }
            }
            if (checked.executed() != count)
                return new Stage(matches, checked.executed(), count - checked.executed(), "逐点判定不完整，请重新验证。", true);
            return new Stage(matches, count, 0, reason, false);
        }
    }
}
