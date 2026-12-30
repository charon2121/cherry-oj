package com.cherryoj.submission.persistence;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import org.apache.ibatis.annotations.*;

public interface SubmissionRecords {
    record OutcomeCount(String status, String verdict, long total) {}

    @Select("""
        <script>
        SELECT status, CASE WHEN status='DONE' THEN read_model->>'$.verdict' END AS verdict, COUNT(*) AS total
        FROM submission WHERE created_at &gt;= #{since} AND status IN ('PENDING','JUDGING','DONE')
        <if test="before != null">AND created_at &lt; #{before}</if>
        <if test="problem != null">AND problem_id = #{problem}</if>
        GROUP BY status,verdict ORDER BY status,verdict
        </script>
        """)
    List<OutcomeCount> outcomesSince(LocalDateTime since, LocalDateTime before, String problem);

    record Row(
            String id, String userId, String status, String readModel, String taskId, int attemptNo, long rowVersion) {}

    record SourceRow(String id, String problemId, String readModel, String source) {
        @Override
        public String toString() {
            return "SourceRow[id=" + id + ", source=<redacted>]";
        }
    }

    record HistoryFilter(
            String problemId,
            String q,
            String languageId,
            LocalDateTime createdFrom,
            LocalDateTime createdBefore,
            String verdict) {}

    // 两个查询共用同一组条件。账号始终来自调用身份，题名、语言和判定均按该次提交读取。
    String HISTORY_WHERE = """
             FROM submission
             WHERE user_id = #{user}
             <if test="filter.problemId != null">AND problem_id = #{filter.problemId}</if>
             <if test="filter.createdFrom != null">AND created_at &gt;= #{filter.createdFrom}</if>
             <if test="filter.createdBefore != null">AND created_at &lt; #{filter.createdBefore}</if>
             <if test="filter.verdict != null">AND read_model->>'$.verdict' = #{filter.verdict}</if>
             <if test="filter.languageId != null">AND read_model->>'$.languageId' = #{filter.languageId}</if>
             <if test="filter.q != null">AND LOCATE(#{filter.q}, read_model->>'$.problemTitle') &gt; 0</if>
            """;

    @Select("<script>SELECT read_model " + HISTORY_WHERE
            + "ORDER BY created_at DESC, id DESC LIMIT #{size} OFFSET #{offset}</script>")
    List<String> history(
            @Param("user") String user,
            @Param("filter") HistoryFilter filter,
            @Param("size") int size,
            @Param("offset") long offset);

    @Select("<script>SELECT COUNT(*) " + HISTORY_WHERE + "</script>")
    long historyCount(@Param("user") String user, @Param("filter") HistoryFilter filter);

    @Select("SELECT id,problem_id,read_model,source FROM submission WHERE id=#{id} AND user_id=#{user}")
    SourceRow source(@Param("user") String user, @Param("id") String id);

    record ProgressRow(String problemId, boolean solved) {}

    @Select("""
            <script>
            SELECT problem_id,
                   MAX(CASE WHEN status = 'DONE' AND JSON_UNQUOTE(JSON_EXTRACT(read_model, '$.verdict')) = 'AC'
                            THEN 1 ELSE 0 END) AS solved
            FROM submission
            WHERE user_id = #{user} AND problem_id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            GROUP BY problem_id
            </script>
            """)
    List<ProgressRow> progress(@Param("user") String user, @Param("ids") Set<String> ids);

    record RequestRow(String requestDigest, String submissionId) {}

    @Select("SELECT id,user_id,status,read_model,task_id,attempt_no,row_version FROM submission WHERE id=#{id}")
    Row get(String id);

    @Select(
            "SELECT id,user_id,status,read_model,task_id,attempt_no,row_version FROM submission WHERE id=#{id} FOR UPDATE")
    Row lock(String id);

    @Select(
            "SELECT request_digest,submission_id FROM submission_request WHERE user_id=#{user} AND idempotency_key=#{key}")
    RequestRow request(@Param("user") String user, @Param("key") String key);

    @Select("SELECT payload FROM judge_input WHERE submission_id=#{id}")
    String getJudgeInputJson(String id);

    // 先按题号与非终态筛选，避免回收旧目录时逐份读取历史源码。
    @Select("""
            SELECT EXISTS (
                SELECT 1 FROM submission s
                JOIN judge_input j ON j.submission_id = s.id
                WHERE s.problem_id = #{problemId} AND s.status <> 'DONE'
                  AND j.payload->>'$.testDataDigest' = #{digest}
            )
            """)
    boolean hasUnfinishedInput(@Param("problemId") String problemId, @Param("digest") String digest);

    @Insert(
            "INSERT INTO submission(id,user_id,problem_id,status,read_model,source,created_at) VALUES(#{id},#{user},#{problem},'PENDING',#{model},#{source},#{now})")
    void put(
            @Param("id") String id,
            @Param("user") String user,
            @Param("problem") String problem,
            @Param("model") String model,
            @Param("source") String source,
            @Param("now") LocalDateTime now);

    @Insert("INSERT INTO judge_input VALUES(#{id},#{payload})")
    void putJudgeInput(@Param("id") String id, @Param("payload") String payload);

    @Insert("INSERT INTO submission_request VALUES(#{user},#{key},#{digest},#{id},#{now})")
    void putRequest(
            @Param("user") String user,
            @Param("key") String key,
            @Param("digest") String digest,
            @Param("id") String id,
            @Param("now") LocalDateTime now);

    @Update(
            "UPDATE submission SET status=#{status},read_model=#{model},task_id=#{task},attempt_no=#{attempt},row_version=row_version+1 WHERE id=#{id} AND row_version=#{version}")
    int update(
            @Param("id") String id,
            @Param("status") String status,
            @Param("model") String model,
            @Param("task") String task,
            @Param("attempt") int attempt,
            @Param("version") long version);
}
