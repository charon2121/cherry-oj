package com.cherryoj.problem.integration.judging;

import com.cherryoj.error.FailureKind;
import com.cherryoj.problem.api.ProblemApiException;

public final class JudgingFailures {
    private JudgingFailures() {}

    public static ProblemApiException from(FailureKind kind, String code) {
        if (kind == FailureKind.UNAVAILABLE) {
            String detail = switch (code) {
                case "NO_ONLINE_JUDGE_NODE" -> "当前没有在线判题节点，请启动节点并等待注册后重试。";
                case "JUDGE_NODE_UNREACHABLE" -> "判题节点暂时无法连接，请等待节点恢复后重试。";
                default -> null;
            };
            if (detail != null) return new ProblemApiException(FailureKind.UNAVAILABLE, code, detail);
        }
        if (kind == FailureKind.CONFLICT) {
            if ("TEST_DATA_CHANGED".equals(code))
                return new ProblemApiException(FailureKind.CONFLICT, code, "测试数据已变化，请刷新运行限制。");
            String detail = switch (code) {
                case "CALIBRATION_STATE_CONFLICT" -> "运行限制已变化，请刷新后重试。";
                case "OVERRIDE_ON_BASE_LANGUAGE" -> "当前基准语言不能单独覆盖，请修改基准限制。";
                default -> "判题资源状态冲突。";
            };
            return new ProblemApiException(FailureKind.CONFLICT, "JUDGING_STATE_CONFLICT", detail);
        }
        if (kind == FailureKind.INVALID || kind == FailureKind.MALFORMED) {
            String detail = switch (code) {
                case "LANGUAGE_NOT_BASE_ELIGIBLE" -> "该语言不能作为基准，请选择其他语言。";
                case "LIMIT_ABOVE_PLATFORM" -> "单点运行限制或整题执行预算超过平台上限，请调低限制或减少测试点后重试。";
                default -> "判题服务拒绝了请求数据。";
            };
            return new ProblemApiException(FailureKind.INVALID, "JUDGING_VALIDATION_FAILED", detail);
        }
        if (kind == FailureKind.UNAVAILABLE || kind == FailureKind.UPSTREAM_FAILURE || kind == FailureKind.TIMEOUT)
            return new ProblemApiException(FailureKind.UNAVAILABLE, "JUDGING_UNAVAILABLE", "判题服务暂时不可用。");
        return new ProblemApiException(FailureKind.UPSTREAM_FAILURE, "JUDGING_REJECTED", "判题服务拒绝了请求。");
    }
}
