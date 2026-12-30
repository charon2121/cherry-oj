package com.cherryoj.agent.persistence;

import com.cherryoj.agent.AgentRows.Step;
import java.time.Instant;
import org.apache.ibatis.annotations.Select;

/** 以实际提交的首批对照为准。未获批、参数校验失败的工具调用不产生验证范围。 */
public interface VerificationHistory {
    String EXAMPLES = """
        WHERE run_id=#{run} AND problem_id=#{problem} AND tool='testdata_verify'
            AND created_at >= COALESCE(#{revisedAt},created_at)
            AND job_id IS NOT NULL AND baseline IS NOT NULL AND JSON_VALUE(baseline,'$.target')='EXAMPLES'
        """;

    @Select("SELECT JSON_EXTRACT(arguments,'$.cases') FROM agent_step " + EXAMPLES + " ORDER BY created_at,id LIMIT 1")
    String firstExampleCases(String run, String problem, Instant revisedAt);

    @Select(AgentMapper.STEPS + EXAMPLES + " ORDER BY created_at DESC,id DESC LIMIT 1")
    Step lastSubmittedExamples(String run, String problem, Instant revisedAt);

    @Select("SELECT result FROM agent_step " + EXAMPLES + """
        AND (created_at,id) < (#{createdAt},#{id}) AND result IS NOT NULL
        ORDER BY created_at DESC,id DESC LIMIT 1
        """)
    String previousExampleResult(String run, String problem, Instant revisedAt, Instant createdAt, String id);
}
