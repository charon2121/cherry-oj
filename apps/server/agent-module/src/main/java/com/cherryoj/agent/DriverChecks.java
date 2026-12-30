package com.cherryoj.agent;

import com.cherryoj.agent.AgentDtos.DriverVerification;
import com.cherryoj.agent.AgentRows.DriverAttempt;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.agent.persistence.AgentMapper;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentAutonomy;
import com.cherryoj.contract.States.AgentDriverStatus;
import java.util.HashMap;
import java.util.Map;
import tools.jackson.databind.ObjectMapper;

/** 只采信执行步骤的回执。同一会话可跨工作复用最新通过记录，尝试次数只统计当前修订。 */
public final class DriverChecks {
    public static final String TOOL = "problem_verify_driver";

    private final AgentMapper db;
    private final AgentEvents events;
    private final ObjectMapper json;

    public DriverChecks(AgentMapper db, AgentEvents events, ObjectMapper json) {
        this.db = db;
        this.events = events;
        this.json = json;
    }

    public Map<String, DriverVerification> current(Scope scope, String problem, Map<String, String> fingerprints) {
        var run = scope.run();
        var history = new HashMap<String, DriverAttempt>();
        for (var row : db.driverAttempts(scope.conversationId(), problem, run.id(), run.revisedAt()))
            history.put(row.languageId(), row);
        String unavailable = null;
        if (!events.sandboxEnabled()) unavailable = "当前环境没有受信隔离沙箱。";
        else if (scope.bot().autonomy() == AgentAutonomy.ADVISOR
                || !scope.bot().tools().contains(TOOL)) unavailable = "此 Bot 未获准验证评测驱动。";
        var checks = new HashMap<String, DriverVerification>();
        for (var entry : fingerprints.entrySet()) {
            var row = history.get(entry.getKey());
            checks.put(entry.getKey(), verification(row, entry.getValue(), unavailable));
        }
        return Map.copyOf(checks);
    }

    private DriverVerification verification(DriverAttempt row, String fingerprint, String unavailable) {
        int attempts = row == null ? 0 : row.attempts();
        if (unavailable != null) return new DriverVerification(AgentDriverStatus.BLOCKED, attempts, 0, 0, unavailable);
        if (row == null || fingerprint == null || !fingerprint.equals(row.fingerprint()))
            return new DriverVerification(
                    AgentDriverStatus.PENDING, attempts, 0, 0, row == null ? "待验证评测驱动。" : "驱动或评测条件已变化，需重新验证。");
        if (row.result() == null)
            return new DriverVerification(AgentDriverStatus.BLOCKED, attempts, 0, 0, "上次验证未完成，请重新核对。");
        var result = json.readValue(row.result(), DriverVerification.class);
        boolean pass = row.status() == AgentActionStatus.SUCCEEDED
                && result.status() == AgentDriverStatus.PASSED
                && result.passed() == result.total()
                && result.total() > 0;
        // 执行中断、平台故障或回执不一致都不能授权修改驱动。
        boolean failed = row.status() == AgentActionStatus.FAILED && result.status() == AgentDriverStatus.FAILED;
        return new DriverVerification(
                pass ? AgentDriverStatus.PASSED : failed ? AgentDriverStatus.FAILED : AgentDriverStatus.BLOCKED,
                attempts,
                result.passed(),
                result.total(),
                result.reason(),
                result.edge(),
                result.formal());
    }
}
