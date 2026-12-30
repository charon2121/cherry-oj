package com.cherryoj.agent.persistence;

import com.cherryoj.agent.AgentRows.Work;
import com.cherryoj.contract.States.AgentActionStatus;
import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 证据归并读取当前修订的全部终态，不能由模型上下文最近几步推算历史最佳。 */
public interface WorkHistory {
    @Select("""
        <script>
        """ + AgentMapper.RUNS + """
        AND id IN <foreach item="run" collection="runs" open="(" separator="," close=")">#{run}</foreach>
        </script>
        """)
    List<Work> referencedWork(@Param("chat") String chat, @Param("runs") List<String> runs);

    record Activity(
            String runId, Instant revisedAt, String tool, AgentActionStatus status, String summary, Instant updatedAt) {
        public boolean open() {
            return switch (status) {
                case PENDING, READY, RUNNING, WAITING -> true;
                default -> false;
            };
        }
    }

    // 追问和模型上下文共用。只读回执状态与条件等待摘要，不加载工具入参、源码或完整结果。
    @Select("""
        <script>
        SELECT s.run_id,r.revised_at,s.tool,s.status,IF(s.tool='condition_wait',s.summary,NULL) AS summary,s.updated_at
        FROM agent_step s JOIN agent_run r ON s.run_id=r.id AND s.conversation_id=r.conversation_id
        WHERE s.conversation_id=#{chat} AND s.kind='TOOL'
            AND s.run_id IN <foreach item="run" collection="runs" open="(" separator="," close=")">#{run}</foreach>
            AND s.created_at >= COALESCE(r.revised_at,s.created_at)
        ORDER BY s.run_id,s.created_at DESC,s.id DESC
        </script>
        """)
    List<Activity> workActivity(@Param("chat") String chat, @Param("runs") List<String> runs);

    record Entry(
            String runId,
            Instant revisedAt,
            String id,
            String tool,
            AgentActionStatus status,
            String problemId,
            String languageId,
            String reference,
            String resource,
            String selection,
            String binding,
            String receipt) {}

    // 范围只取摘要。独立核对允许改预期，驱动验证则必须比较输入和预期完全相同的批次。
    // 参数校验失败的记录可能不是 JSON。其他操作不下载源码、产物、记忆或输出正文。
    @Select("""
        <script>
        WITH actions AS (
            SELECT s.run_id,r.revised_at,s.id,s.tool,s.status,s.problem_id,s.created_at,s.baseline,s.result,
                IF(JSON_VALID(s.arguments),s.arguments,'{}') AS args
            FROM agent_step s JOIN agent_run r ON s.run_id=r.id AND s.conversation_id=r.conversation_id
            WHERE s.conversation_id=#{chat} AND s.kind='TOOL'
                AND s.run_id IN <foreach item="run" collection="runs" open="(" separator="," close=")">#{run}</foreach>
                AND s.created_at >= COALESCE(r.revised_at,s.created_at)
                AND (s.status IN ('SUCCEEDED','FAILED') OR (s.tool='code_run' AND s.status='REJECTED'))
        )
        SELECT run_id,revised_at,id,tool,status,
            COALESCE(CONVERT(problem_id USING utf8mb4) COLLATE utf8mb4_0900_bin,JSON_VALUE(args,'$.problemId')) AS problem_id,
            JSON_VALUE(args,'$.languageId') AS language_id,
            COALESCE(JSON_VALUE(args,'$.actionId'),JSON_VALUE(args,'$.candidateJobId'),JSON_VALUE(args,'$.jobId'),
                JSON_VALUE(args,'$.runId'),JSON_VALUE(args,'$.id')) AS reference,
            JSON_VALUE(args,'$.type') AS resource,
            CASE tool
                WHEN 'testdata_verify' THEN SHA2(JSON_EXTRACT(args,'$.cases[*].input','$.names'),256)
                WHEN 'problem_verify_driver' THEN SHA2(JSON_EXTRACT(args,'$.cases'),256)
                WHEN 'code_run' THEN SHA2(JSON_EXTRACT(args,'$.input','$.expectedOutput'),256)
                ELSE SHA2(args,256)
            END AS selection,
            CASE WHEN tool IN ('testdata_verify','problem_verify_driver') THEN baseline
                ELSE SHA2(baseline,256) END AS binding,
            CASE WHEN tool IN ('testdata_verify','problem_verify_driver','code_run') THEN result
                WHEN tool IN ('resource_list','resource_inspect','resource_relations','resource_compare','environment_changes','evidence_read')
                    AND JSON_VALID(result) THEN JSON_VALUE(result,'$.version')
                WHEN result IS NOT NULL THEN 'AVAILABLE'
            END AS receipt
        FROM actions ORDER BY run_id,created_at,id
        </script>
        """)
    List<Entry> workHistory(@Param("chat") String chat, @Param("runs") List<String> runs);
}
