package com.cherryoj.submissionservice.persistence;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import org.apache.ibatis.annotations.*;

@Mapper
public interface SubmissionMapper {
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

    record PendingOutbox(String eventId, String messageKey, String payload, String traceParent, int attempts) {}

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

    @Insert(
            "INSERT INTO outbox_event(event_id,message_key,payload,trace_parent,next_attempt_at,created_at) VALUES(#{event},#{id},#{payload},#{traceParent},#{now},#{now})")
    void putOutbox(
            @Param("event") String event,
            @Param("id") String id,
            @Param("payload") String payload,
            @Param("traceParent") String traceParent,
            @Param("now") LocalDateTime now);

    @Select(
            "SELECT event_id,message_key,payload,trace_parent,attempts FROM outbox_event WHERE published=FALSE AND dead_lettered=#{recovery} AND next_attempt_at<=#{now} AND (lease_until IS NULL OR lease_until<=#{now}) ORDER BY next_attempt_at ASC,created_at ASC,event_id ASC LIMIT #{limit} FOR UPDATE SKIP LOCKED")
    List<PendingOutbox> lockPending(
            @Param("now") LocalDateTime now, @Param("recovery") boolean recovery, @Param("limit") int limit);

    @Update("""
        <script>
        UPDATE outbox_event SET lease_token=#{token},lease_until=#{leaseUntil}
        WHERE event_id IN <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
        </script>
        """)
    void claimOutbox(
            @Param("ids") List<String> ids,
            @Param("token") String token,
            @Param("leaseUntil") LocalDateTime leaseUntil);

    @Update(
            "UPDATE outbox_event SET published=TRUE,dead_lettered=FALSE,next_attempt_at=#{now},lease_token=NULL,lease_until=NULL,last_error=NULL WHERE event_id=#{id} AND lease_token=#{token}")
    void markPublished(@Param("id") String id, @Param("token") String token, @Param("now") LocalDateTime now);

    record StalledRequest(String eventId, String messageKey, String status) {}

    @Select("""
            SELECT o.event_id, o.message_key, s.status
            FROM submission s STRAIGHT_JOIN outbox_event o ON s.id=o.message_key
            WHERE s.status IN ('PENDING','JUDGING') AND s.created_at<=#{cutoff}
              AND o.published=TRUE AND o.next_attempt_at<=#{cutoff}
            ORDER BY o.next_attempt_at, o.event_id
            LIMIT 32 FOR UPDATE SKIP LOCKED
            """)
    List<StalledRequest> lockStalled(@Param("cutoff") LocalDateTime cutoff);

    @Update("""
            <script>
            UPDATE outbox_event SET published=FALSE, next_attempt_at=#{now}
            WHERE published=TRUE AND event_id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            </script>
            """)
    void requeueRequests(@Param("ids") List<String> ids, @Param("now") LocalDateTime now);

    @Update(
            "UPDATE outbox_event SET attempts=#{attempts},dead_lettered=#{dead},next_attempt_at=#{nextAttemptAt},lease_token=NULL,lease_until=NULL,last_error=#{error} WHERE event_id=#{id} AND lease_token=#{token}")
    int retryOutbox(
            @Param("id") String id,
            @Param("token") String token,
            @Param("attempts") int attempts,
            @Param("dead") boolean dead,
            @Param("nextAttemptAt") LocalDateTime nextAttemptAt,
            @Param("error") String error);

    @Update("""
        <script>
        UPDATE outbox_event SET lease_token=NULL,lease_until=NULL
        WHERE lease_token=#{token} AND event_id IN
        <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
        </script>
        """)
    void releaseOutboxLease(@Param("ids") List<String> ids, @Param("token") String token);

    @Insert("INSERT IGNORE INTO inbox_event VALUES(#{id},UTC_TIMESTAMP(6))")
    int inbox(String id);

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
