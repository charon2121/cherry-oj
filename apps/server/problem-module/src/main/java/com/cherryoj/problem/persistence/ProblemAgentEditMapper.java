package com.cherryoj.problem.persistence;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface ProblemAgentEditMapper {
    record Summary(String problemId, long afterVersion, String fields, boolean reverted) {}

    record Snapshot(String problemId, long afterVersion, String beforeJson, String afterJson, boolean reverted) {
        @Override
        public String toString() {
            return "Snapshot[problemId=" + problemId + ", afterVersion=" + afterVersion + "]";
        }
    }

    @Insert("""
        INSERT INTO problem_agent_edit
            (action_id, problem_id, owner_id, bot_id, run_id, before_version, after_version, before_json, after_json, created_at)
        VALUES (UUID_TO_BIN(#{actionId}), UUID_TO_BIN(#{problemId}), UUID_TO_BIN(#{owner}),
                UUID_TO_BIN(#{botId}), UUID_TO_BIN(#{runId}), #{beforeVersion}, #{afterVersion},
                #{beforeJson}, #{afterJson}, #{createdAt})
        """)
    void insert(
            String actionId,
            String problemId,
            String owner,
            String botId,
            String runId,
            long beforeVersion,
            long afterVersion,
            String beforeJson,
            String afterJson,
            LocalDateTime createdAt);

    @Select("""
        SELECT BIN_TO_UUID(problem_id) AS problem_id, after_version, CAST(JSON_KEYS(before_json) AS CHAR) AS fields,
               reverted_at IS NOT NULL AS reverted
        FROM problem_agent_edit
        WHERE action_id = UUID_TO_BIN(#{actionId}) AND owner_id = UUID_TO_BIN(#{owner}) AND bot_id = UUID_TO_BIN(#{botId})
        """)
    Summary describe(String owner, String botId, String actionId);

    @Select("""
        SELECT BIN_TO_UUID(problem_id) AS problem_id, after_version, CAST(before_json AS CHAR) AS before_json,
               CAST(after_json AS CHAR) AS after_json, reverted_at IS NOT NULL AS reverted
        FROM problem_agent_edit
        WHERE action_id = UUID_TO_BIN(#{actionId}) AND owner_id = UUID_TO_BIN(#{owner}) AND bot_id = UUID_TO_BIN(#{botId})
        FOR UPDATE
        """)
    Snapshot lock(String owner, String botId, String actionId);

    @Update("""
        UPDATE problem_agent_edit SET reverted_at = #{now}
        WHERE action_id = UUID_TO_BIN(#{actionId}) AND owner_id = UUID_TO_BIN(#{owner})
          AND bot_id = UUID_TO_BIN(#{botId}) AND after_version = #{version} AND reverted_at IS NULL
        """)
    int markReverted(String owner, String botId, String actionId, long version, LocalDateTime now);
}
