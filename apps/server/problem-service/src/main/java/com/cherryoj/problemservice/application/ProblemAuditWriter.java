package com.cherryoj.problemservice.application;

import com.cherryoj.persistence.UuidV7;
import com.cherryoj.problemservice.persistence.AdminProblemMapper;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.Map;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
public class ProblemAuditWriter {
    private final AdminProblemMapper problems;
    private final UuidV7 ids;
    private final Clock clock;
    private final ObjectMapper json;

    ProblemAuditWriter(AdminProblemMapper problems, UuidV7 ids, Clock clock, ObjectMapper json) {
        this.problems = problems;
        this.ids = ids;
        this.clock = clock;
        this.json = json;
    }

    void append(String problemId, String actorUserId, String action, Map<String, Object> detail) {
        append(ids.next().toString(), problemId, actorUserId, action, DatabaseTime.utcMicros(clock), detail);
    }

    /** 数据切换用同一审计编号和时间，在事务提交结果不明时可以按编号回查。 */
    void append(
            String auditId,
            String problemId,
            String actorUserId,
            String action,
            LocalDateTime at,
            Map<String, Object> detail) {
        problems.insertAudit(auditId, problemId, actorUserId, action, null, json.writeValueAsString(detail), at);
    }
}
