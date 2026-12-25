package com.cherryoj.problemservice.integration.judging;

import com.cherryoj.problemservice.api.ProblemApiException;
import org.springframework.http.HttpStatus;

public final class JudgingFailures {
    private JudgingFailures() {}

    public static ProblemApiException from(int status, String code) {
        if (status == 503) {
            String detail = switch (code) {
                case "NO_ONLINE_JUDGE_NODE" -> "当前没有在线判题节点，请启动节点并等待注册后重试。";
                case "JUDGE_NODE_UNREACHABLE" -> "判题节点暂时无法连接，请等待节点恢复后重试。";
                default -> null;
            };
            if (detail != null) return new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, code, detail);
        }
        if (status == 409) {
            if ("TEST_DATA_CHANGED".equals(code))
                return new ProblemApiException(HttpStatus.CONFLICT, code, "测试数据已变化，请刷新运行限制。");
            String detail = switch (code) {
                case "CALIBRATION_STATE_CONFLICT" -> "运行限制已变化，请刷新后重试。";
                case "OVERRIDE_ON_BASE_LANGUAGE" -> "当前基准语言不能单独覆盖，请修改基准限制。";
                default -> "判题资源状态冲突。";
            };
            return new ProblemApiException(HttpStatus.CONFLICT, "JUDGING_STATE_CONFLICT", detail);
        }
        if (status == 422 || status == 400) {
            String detail = switch (code) {
                case "LANGUAGE_NOT_BASE_ELIGIBLE" -> "该语言不能作为基准，请选择其他语言。";
                case "LIMIT_ABOVE_PLATFORM" -> "单点运行限制或整题执行预算超过平台上限，请调低限制或减少测试点后重试。";
                default -> "判题服务拒绝了请求数据。";
            };
            return new ProblemApiException(HttpStatus.UNPROCESSABLE_CONTENT, "JUDGING_VALIDATION_FAILED", detail);
        }
        if (status >= 500)
            return new ProblemApiException(HttpStatus.SERVICE_UNAVAILABLE, "JUDGING_UNAVAILABLE", "判题服务暂时不可用。");
        return new ProblemApiException(HttpStatus.BAD_GATEWAY, "JUDGING_REJECTED", "判题服务拒绝了请求。");
    }
}
