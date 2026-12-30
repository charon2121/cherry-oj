package com.cherryoj.server.agent;

import static com.cherryoj.agent.AgentException.*;

import com.cherryoj.agent.AgentDtos.DriverVerification;
import com.cherryoj.agent.DriverChecks;
import com.cherryoj.agent.Tools.Scope;
import com.cherryoj.contract.States.AgentDriverStatus;
import com.cherryoj.contract.States.CodeMode;
import com.cherryoj.contract.judging.ExecutionProfile.JudgeLimits;
import com.cherryoj.contract.judging.JudgingDtos.LanguageLimits;
import com.cherryoj.problem.api.AdminProblemDtos.Language;
import com.cherryoj.problem.api.AdminProblemDtos.Problem;
import com.cherryoj.problem.application.ProblemCalibrationService;
import com.cherryoj.text.Utf8;
import java.util.*;
import tools.jackson.databind.ObjectMapper;

/** 审批另绑整题版本，验证证据只绑定影响这门语言的材料，修复其他驱动无需重跑。 */
record DriverEvidence(ObjectMapper json, ProblemCalibrationService limits, DriverChecks checks) {
    record Snapshot(Map<String, String> fingerprints, Map<String, DriverVerification> results) {
        void requirePassed(List<String> targets) {
            for (String id : targets) {
                var result = results.get(id);
                if (result == null || result.status() != AgentDriverStatus.PASSED)
                    throw conflict(id + " 评测驱动尚未验证通过，已保留私有草稿。");
            }
        }
    }

    Snapshot inspect(Scope scope, Problem problem, List<String> targets) {
        if (problem.codeMode() != CodeMode.CORE) return new Snapshot(Map.of(), Map.of());
        var effective = new HashMap<String, LanguageLimits>();
        if (problem.testData() != null) {
            for (var row : limits.limits(problem.id(), scope.owner()).languages()) effective.put(row.languageId(), row);
        }
        var fingerprints = new HashMap<String, String>();
        for (String id : targets) {
            var language = problem.allowedLanguages().stream()
                    .filter(row -> row.id().equals(id))
                    .findFirst()
                    .orElse(null);
            var limit = effective.get(id);
            fingerprints.put(
                    id,
                    language == null
                                    || limit == null
                                    || limit.calibrationId() == null
                                    || limit.cpuNs() == null
                                    || limit.memoryBytes() == null
                            ? null
                            : fingerprint(
                                    problem,
                                    language,
                                    limit.calibrationId(),
                                    new JudgeLimits(limit.cpuNs(), limit.memoryBytes(), limit.clockNs())));
        }
        return new Snapshot(fingerprints, checks.current(scope, problem.id(), fingerprints));
    }

    String fingerprint(Problem problem, Language language, String calibrationId, JudgeLimits effective) {
        return Utf8.sha256(json.writeValueAsString(List.of(
                problem.id(),
                language.id(),
                language,
                problem.samples(),
                problem.testData().digest(),
                calibrationId,
                effective)));
    }
}
