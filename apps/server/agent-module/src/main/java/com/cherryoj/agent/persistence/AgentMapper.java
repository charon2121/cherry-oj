package com.cherryoj.agent.persistence;

import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.agent.AgentRows.*;
import com.cherryoj.contract.States.AgentActionStatus;
import com.cherryoj.contract.States.AgentRunStatus;
import com.cherryoj.contract.States.AgentTriggerKind;
import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface AgentMapper extends VerificationHistory, WorkHistory {
    String BOT = """
        SELECT b.id,c.id AS conversation_id,b.owner_id,b.name,b.avatar,b.avatar_file_id,b.connection_id,b.autonomy,b.problem_scope AS scope,b.instructions,
               b.tools,b.memory_enabled,b.max_steps,b.token_budget,b.version,b.policy_version,b.updated_at,b.enabled
        FROM agent_bot b JOIN agent_conversation c ON c.bot_id=b.id
        """;

    @Select(BOT + " WHERE b.owner_id=#{owner} ORDER BY b.updated_at DESC,b.id DESC")
    List<BotRow> bots(String owner);

    @Select(BOT + " WHERE b.id=#{id} AND b.owner_id=#{owner} FOR UPDATE")
    BotRow lockBot(String owner, String id);

    @Select(BOT + " WHERE b.id=#{id} FOR UPDATE")
    BotRow lockCurrentBot(String id);

    @Select(BOT + " WHERE b.id=#{id}")
    BotRow bot(String id);

    @Insert("""
        INSERT INTO agent_bot(id,owner_id,name,avatar,avatar_file_id,connection_id,autonomy,problem_scope,instructions,tools,
                              memory_enabled,max_steps,token_budget,updated_at)
        VALUES(#{id},#{owner},#{b.name},#{b.avatar},#{b.avatarFileId},#{b.connectionId},#{b.autonomy},#{b.scope},#{b.instructions},#{tools},
               #{b.memoryEnabled},#{b.maxSteps},#{b.tokenBudget},#{now})
        """)
    void addBot(String id, String owner, BotRequest b, String tools, Instant now);

    @Update("""
        UPDATE agent_bot SET name=#{b.name},avatar=#{b.avatar},avatar_file_id=#{b.avatarFileId},
            connection_id=#{b.connectionId},autonomy=#{b.autonomy},problem_scope=#{b.scope},
            instructions=#{b.instructions},tools=#{tools},memory_enabled=#{b.memoryEnabled},
            max_steps=#{b.maxSteps},token_budget=#{b.tokenBudget},version=version+1,
            policy_version=#{policyVersion},updated_at=#{now}
        WHERE id=#{id} AND owner_id=#{owner} AND version=#{b.version}
        """)
    int editBot(String id, String owner, BotUpdate b, String tools, long policyVersion, Instant now);

    @Update("""
        UPDATE agent_bot SET enabled=#{enabled},version=version+1,updated_at=#{now}
        WHERE id=#{id} AND owner_id=#{owner} AND version=#{version}
        """)
    int changeState(String owner, String id, long version, boolean enabled, Instant now);

    @Delete("DELETE FROM agent_bot WHERE id=#{id} AND owner_id=#{owner} AND version=#{version}")
    int deleteBot(String owner, String id, long version);

    @Delete("DELETE FROM agent_memory WHERE bot_id=#{bot}")
    void deleteMemories(String bot);

    @Select("SELECT id,text,version,updated_at FROM agent_memory WHERE bot_id=#{bot} ORDER BY updated_at DESC,id DESC")
    List<Memory> memories(String bot);

    @Select("SELECT id,text,version,updated_at FROM agent_memory WHERE bot_id=#{bot} AND id=#{id}")
    Memory memory(String bot, String id);

    @Insert("INSERT INTO agent_memory(id,bot_id,text,updated_at) VALUES(#{id},#{bot},#{text},#{now})")
    void addMemory(String id, String bot, String text, Instant now);

    @Update("""
        UPDATE agent_memory SET text=#{change.text},version=version+1,updated_at=#{now}
        WHERE bot_id=#{bot} AND id=#{id} AND version=#{change.version}
        """)
    int editMemory(String bot, String id, MemoryUpdate change, Instant now);

    @Delete("DELETE FROM agent_memory WHERE bot_id=#{bot} AND id=#{id} AND version=#{version}")
    int deleteMemory(String bot, String id, long version);

    String CHAT = """
        SELECT c.id,c.bot_id,c.revision,c.updated_at,
          EXISTS(SELECT 1 FROM agent_run r WHERE r.conversation_id=c.id AND r.status IN ('READY','RUNNING','WAITING')) AS active,
          EXISTS(SELECT 1 FROM agent_step s WHERE s.conversation_id=c.id AND s.kind='TOOL' AND s.status='PENDING') AS needs_approval,
          LEFT(m.text,100) AS last_message,m.created_at AS last_message_at,
          (SELECT COUNT(*) FROM agent_message u WHERE u.conversation_id=c.id
               AND u.sequence>c.read_sequence AND u.role<>'USER') AS unread_count
        FROM agent_conversation c JOIN agent_bot b ON b.id=c.bot_id
        LEFT JOIN agent_message m ON m.conversation_id=c.id
          AND m.sequence=(SELECT MAX(sequence) FROM agent_message WHERE conversation_id=c.id)
        """;

    @Select(CHAT + " WHERE b.owner_id=#{owner} ORDER BY COALESCE(m.created_at,c.created_at) DESC,c.id DESC")
    List<Conversation> conversations(String owner);

    @Select(CHAT + " WHERE b.owner_id=#{owner} AND c.id=#{id}")
    Conversation chat(String owner, String id);

    @Select("SELECT bot_id FROM agent_conversation WHERE id=#{id} FOR UPDATE")
    String lock(String id);

    @Insert("INSERT INTO agent_conversation(id,bot_id,created_at,updated_at) VALUES(#{id},#{bot},#{now},#{now})")
    void addConversation(String id, String bot, Instant now);

    @Delete("DELETE FROM agent_message WHERE conversation_id=#{chat}")
    void deleteMessages(String chat);

    @Delete("""
        DELETE a FROM agent_artifact a JOIN agent_run r ON r.id=a.run_id
        WHERE r.conversation_id=#{chat}
        """)
    void deleteArtifacts(String chat);

    @Delete("DELETE FROM agent_step WHERE conversation_id=#{chat}")
    void deleteSteps(String chat);

    @Delete("DELETE FROM agent_trigger WHERE conversation_id=#{chat}")
    void deleteTriggers(String chat);

    @Update("UPDATE agent_run SET parent_id=NULL WHERE conversation_id=#{chat} AND parent_id IS NOT NULL")
    void unlinkChildren(String chat);

    @Delete("DELETE FROM agent_run WHERE conversation_id=#{chat}")
    void deleteRuns(String chat);

    @Delete("DELETE FROM agent_conversation WHERE id=#{chat} AND bot_id=#{bot}")
    void deleteConversation(String bot, String chat);

    @Update("UPDATE agent_conversation SET revision=revision+1,updated_at=#{now} WHERE id=#{id}")
    void touch(String id, Instant now);

    @Update("UPDATE agent_conversation SET read_sequence=#{sequence} WHERE id=#{id} AND read_sequence<#{sequence}")
    int markRead(String id, long sequence);

    @Select("SELECT revision FROM agent_conversation WHERE id=#{id}")
    long revision(String id);

    String MESSAGES = """
        SELECT id,sequence,role,text,client_message_id,artifact_id,run_id,created_at
        FROM agent_message WHERE conversation_id=#{chat}
        """;

    @Select(MESSAGES + " AND role='USER' AND run_id=#{run} AND sequence<=#{seen} ORDER BY sequence")
    List<Message> inputs(String chat, String run, long seen);

    @Select("""
        <script>
        SELECT text FROM agent_message WHERE conversation_id=#{chat} AND role='USER'
            AND sequence IN <foreach collection="sources" item="s" open="(" separator="," close=")">#{s}</foreach>
        ORDER BY sequence DESC
        </script>
        """)
    List<String> sourceTexts(String chat, List<Long> sources);

    @Select(MESSAGES + " AND role='USER' AND sequence=#{sequence}")
    Message input(String chat, long sequence);

    @Select(MESSAGES + " AND sequence < #{before} ORDER BY sequence DESC LIMIT #{limit}")
    List<Message> recent(String chat, long before, int limit);

    @Select("""
      SELECT LEFT(text,160) FROM agent_message
      WHERE conversation_id=#{chat} AND sequence<#{before} AND role='USER'
      ORDER BY sequence DESC LIMIT 12
      """)
    List<String> excerpts(String chat, long before);

    @Select(
            "SELECT EXISTS(SELECT 1 FROM agent_message WHERE conversation_id=#{chat} AND sequence>#{seen} AND role='USER')")
    boolean hasNewInput(String chat, long seen);

    @Select("""
        SELECT EXISTS(SELECT 1 FROM agent_run r JOIN agent_message m ON m.run_id=r.id
          WHERE r.conversation_id=#{chat} AND r.status='READY' AND r.steps=0 AND m.role='USER')
        """)
    boolean hasQueuedInput(String chat);

    @Select(MESSAGES + " AND client_message_id=#{client}")
    Message resend(String chat, String client);

    @Select("SELECT COALESCE(MAX(sequence),0) FROM agent_message WHERE conversation_id=#{chat}")
    long lastSequence(String chat);

    @Insert("""
        INSERT INTO agent_message(id,conversation_id,sequence,role,text,client_message_id,artifact_id,run_id,created_at)
        VALUES(#{m.id},#{chat},#{m.sequence},#{m.role},#{m.text},#{m.clientMessageId},#{m.artifactId},#{m.runId},#{m.createdAt})
        """)
    void addMessage(String chat, Message m);

    @Select("""
        SELECT a.id,a.run_id,a.title,a.content,a.created_at FROM agent_artifact a
        JOIN agent_run r ON r.id=a.run_id WHERE r.conversation_id=#{chat} AND a.id=#{id}
        """)
    Note artifact(String chat, String id);

    String ARTIFACTS = """
        SELECT a.id,a.run_id,a.title,a.created_at FROM agent_artifact a
        JOIN agent_run r ON r.id=a.run_id WHERE r.conversation_id=#{chat} ORDER BY a.created_at DESC,a.id DESC
        """;

    @Select(ARTIFACTS + " LIMIT 11 OFFSET #{offset}")
    List<Artifact> artifactPage(String chat, int offset);

    @Select(ARTIFACTS)
    List<Artifact> artifacts(String chat);

    @Select(ARTIFACTS + " LIMIT 12")
    List<Artifact> recentArtifacts(String chat);

    @Insert(
            "INSERT INTO agent_artifact(id,run_id,title,content,created_at) VALUES(#{id},#{run},#{title},#{content},#{now})")
    void addArtifact(String id, String run, String title, String content, Instant now);

    String TRIGGERS = """
        SELECT id,conversation_id,bot_version,kind,instruction,due_at,last_fired_at,created_at FROM agent_trigger
        """;

    @Select(TRIGGERS
            + " WHERE conversation_id=#{chat} AND (kind<>'ONCE' OR last_fired_at IS NULL) ORDER BY created_at,id")
    List<Alarm> triggers(String chat);

    @Select(TRIGGERS + " WHERE id=#{id} AND conversation_id=#{chat}")
    Alarm trigger(String chat, String id);

    @Select(TRIGGERS + """
        WHERE kind=#{kind} AND (last_fired_at IS NULL OR last_fired_at<#{before})
          AND EXISTS (SELECT 1 FROM agent_conversation c JOIN agent_bot b ON b.id=c.bot_id
                      WHERE c.id=agent_trigger.conversation_id AND b.enabled)
        ORDER BY conversation_id,id
        """)
    List<Alarm> subscriptions(AgentTriggerKind kind, Instant before);

    @Insert("""
        INSERT INTO agent_trigger(id,conversation_id,bot_version,kind,instruction,due_at,last_fired_at,created_at)
        VALUES(#{t.id},#{chat},#{t.botVersion},#{t.kind},#{t.instruction},#{t.dueAt},#{t.lastFiredAt},#{t.createdAt})
        """)
    void addTrigger(String chat, Alarm t);

    @Update("UPDATE agent_trigger SET last_fired_at=#{now} WHERE id=#{id}")
    void fired(String id, Instant now);

    @Delete("DELETE FROM agent_trigger WHERE conversation_id=#{chat} AND id=#{id}")
    int deleteTrigger(String chat, String id);

    String RUNS = """
        SELECT id,conversation_id,parent_id,root_id,bot_version,objective,status,steps,input_tokens,output_tokens,created_at,updated_at,
               dialogue,input_sequence,workspace AS workspace_json,corrections,issue,publish_only,revised_at,authoring_interrupted
        FROM agent_run WHERE conversation_id=#{chat}
        """;

    @Select(RUNS + " AND id=#{id}")
    Work run(String chat, String id);

    @Select(RUNS + " ORDER BY created_at DESC,id DESC LIMIT 11 OFFSET #{offset}")
    List<Work> runPage(String chat, int offset);

    @Select(RUNS + " ORDER BY created_at DESC,id DESC")
    List<Work> runs(String chat);

    @Select(RUNS + " ORDER BY created_at DESC,id DESC LIMIT 24")
    List<Work> recentRuns(String chat);

    @Select(RUNS + " AND status IN ('READY','RUNNING','WAITING') ORDER BY created_at,id")
    List<Work> active(String chat);

    @Select("SELECT COUNT(*) FROM agent_run WHERE root_id=#{root}")
    int familySize(String root);

    @Insert("""
        INSERT INTO agent_run(id,conversation_id,parent_id,root_id,bot_version,objective,status,created_at,updated_at)
        VALUES(#{id},#{chat},#{parent},#{root},#{version},#{objective},'READY',#{now},#{now})
        """)
    void addRun(String id, String chat, String parent, String root, long version, String objective, Instant now);

    @Update("UPDATE agent_run SET dialogue=TRUE,input_sequence=#{sequence} WHERE id=#{id}")
    void dialogue(String id, long sequence);

    @Update("""
        UPDATE agent_run SET dialogue=FALSE,objective=#{objective},workspace=#{workspace},input_sequence=#{sequence},
            corrections=0,issue=NULL,publish_only=#{publishOnly},updated_at=#{now} WHERE id=#{id}
        """)
    void start(String id, String objective, String workspace, long sequence, boolean publishOnly, Instant now);

    @Update("""
        UPDATE agent_run SET workspace=#{workspace},corrections=0,issue=NULL,status='READY',
            publish_only=publish_only OR #{publishOnly},revised_at=#{now},updated_at=#{now} WHERE id=#{id}
        """)
    void revise(String id, String workspace, boolean publishOnly, Instant now);

    @Update("UPDATE agent_run SET workspace=#{workspace},updated_at=#{now} WHERE id=#{id}")
    void workspace(String id, String workspace, Instant now);

    @Update("UPDATE agent_run SET authoring_interrupted=TRUE,updated_at=#{now} WHERE id=#{id}")
    void markAuthoringInterrupted(String id, Instant now);

    @Update("UPDATE agent_run SET corrections=#{count},issue=#{issue},updated_at=#{now} WHERE id=#{id}")
    void correction(String id, int count, String issue, Instant now);

    @Update("UPDATE agent_run SET status=#{status},updated_at=#{now} WHERE id=#{id}")
    void state(String id, AgentRunStatus status, Instant now);

    @Update("""
        UPDATE agent_run SET steps=steps+#{steps},input_tokens=input_tokens+#{input},output_tokens=output_tokens+#{output},updated_at=#{now}
        WHERE id=#{id}
        """)
    void usage(String id, int steps, int input, int output, Instant now);

    @Select("SELECT EXISTS(SELECT 1 FROM agent_model_usage WHERE step_id=#{step} AND attempt_no=#{attempt})")
    boolean hasUsage(String step, int attempt);

    @Insert("""
        INSERT INTO agent_model_usage(step_id,attempt_no,input_tokens,output_tokens)
        VALUES(#{step},#{attempt},#{input},#{output})
        """)
    void addUsage(String step, int attempt, int input, int output);

    String STEPS = """
        SELECT id,conversation_id,run_id,kind,tool,arguments,baseline,digest,approved,decided_at,status,attempt_no,
            lease_until,summary,result,problem_id,job_id,created_at,updated_at FROM agent_step
        """;

    @Select("""
        SELECT c.bot_id FROM agent_step s JOIN agent_conversation c ON c.id=s.conversation_id
        WHERE s.id=#{id}
        """)
    String stepBot(String id);

    @Select(STEPS + " WHERE conversation_id=#{chat} AND id=#{id} FOR UPDATE")
    Step lockStep(String chat, String id);

    @Select(STEPS + " WHERE conversation_id=#{chat} AND id=#{id}")
    Step step(String chat, String id);

    @Select(STEPS + " WHERE run_id=#{run} AND status IN ('PENDING','READY','RUNNING','WAITING')")
    List<Step> outstanding(String run);

    @Select(STEPS + """
        WHERE run_id=#{run} AND status='SUCCEEDED' AND tool IN ('problem_create','problem_update','problem_set_languages','testdata_edit','testdata_generate')
        ORDER BY created_at DESC,id DESC LIMIT 8
        """)
    List<Step> authored(String run);

    @Select("""
        SELECT arguments FROM agent_step WHERE run_id=#{run} AND problem_id=#{problem} AND tool='problem_verify_driver'
            AND status='FAILED' AND baseline IS NOT NULL AND result IS NOT NULL
            AND created_at >= COALESCE(#{revisedAt},created_at)
        ORDER BY updated_at DESC,id DESC LIMIT 8
        """)
    List<String> verificationInputs(String run, String problem, Instant revisedAt);

    @Select(STEPS + """
        WHERE run_id=#{run} AND problem_id=#{problem} AND tool='testdata_verify'
            AND created_at >= COALESCE(#{revisedAt},created_at)
            AND status IN ('SUCCEEDED','FAILED','REJECTED')
        ORDER BY updated_at DESC,id DESC LIMIT 1
        """)
    Step lastDataCheck(String run, String problem, Instant revisedAt);

    @Select("""
        SELECT EXISTS(SELECT 1 FROM agent_step WHERE run_id=#{run} AND problem_id=#{problem}
            AND tool='testdata_apply' AND job_id=#{candidate} AND status='SUCCEEDED' AND approved=TRUE
            AND created_at>=#{checkedAt})
        """)
    boolean appliedAfterCheck(String run, String problem, String candidate, Instant checkedAt);

    @Select(STEPS + """
        WHERE run_id=#{run} AND kind='TOOL' AND tool IN ('testdata_verify','problem_verify_driver')
            AND created_at >= COALESCE(#{revisedAt},created_at)
        ORDER BY created_at DESC,id DESC LIMIT 1
        """)
    Step lastVerification(String run, Instant revisedAt);

    @Select("""
        SELECT CASE WHEN tool='condition_wait' AND status='FAILED' THEN summary END FROM agent_step
        WHERE run_id=#{run} AND kind='TOOL' AND created_at >= COALESCE(#{revisedAt},created_at)
        ORDER BY created_at DESC,id DESC LIMIT 1
        """)
    String lastWaitFailure(String run, Instant revisedAt);

    @Select(STEPS + """
        WHERE run_id=#{run} AND problem_id=#{problem} AND tool='testdata_verify'
            AND created_at >= COALESCE(#{revisedAt},created_at)
            AND baseline IS NOT NULL AND JSON_VALUE(baseline,'$.target')='EXAMPLES'
            AND JSON_VALUE(baseline,'$.kind')='ORACLE'
        ORDER BY created_at DESC,id DESC LIMIT 1
        """)
    Step lastExampleCheck(String run, String problem, Instant revisedAt);

    @Select("""
        SELECT arguments FROM agent_step
        WHERE run_id=#{run} AND problem_id=#{problem} AND status='SUCCEEDED' AND tool='problem_set_languages'
            AND created_at >= COALESCE(#{revisedAt}, created_at)
        """)
    List<String> configuredLanguages(String run, String problem, Instant revisedAt);

    // 同一 Bot 的唯一会话即证据边界。只查服务端写入的快照和摘要，不读取模型源码。
    @Select("""
        WITH checks AS (
            SELECT id,updated_at,created_at,run_id,status,result,
                JSON_UNQUOTE(JSON_EXTRACT(baseline,'$.languageId')) AS language_id,
                JSON_UNQUOTE(JSON_EXTRACT(baseline,'$.fingerprint')) AS fingerprint
            FROM agent_step WHERE conversation_id=#{chat} AND problem_id=#{problem}
                AND kind='TOOL' AND tool='problem_verify_driver' AND baseline IS NOT NULL
                AND status IN ('SUCCEEDED','FAILED')
        ), ranked AS (
            SELECT language_id,fingerprint,status,result,
                ROW_NUMBER() OVER (PARTITION BY language_id ORDER BY updated_at DESC,id DESC) AS position_no,
                COUNT(CASE WHEN run_id=#{run} AND created_at >= COALESCE(#{revisedAt},created_at)
                    THEN 1 END) OVER (PARTITION BY language_id) AS attempts
            FROM checks
        )
        SELECT language_id,fingerprint,status,result,attempts FROM ranked WHERE position_no=1
        """)
    List<DriverAttempt> driverAttempts(String chat, String problem, String run, Instant revisedAt);

    @Select("""
        SELECT EXISTS(SELECT 1 FROM agent_step WHERE run_id=#{run} AND tool='problem_verify_driver'
            AND baseline IS NOT NULL AND status IN ('SUCCEEDED','FAILED')
            AND created_at >= COALESCE(#{revisedAt},created_at))
        """)
    boolean verificationStarted(String run, Instant revisedAt);

    @Update("UPDATE agent_step SET held=#{held} WHERE id=#{id} AND status='READY'")
    void hold(String id, boolean held);

    @Update("""
        UPDATE agent_step SET baseline=#{baseline}
        WHERE id=#{id} AND status='READY' AND held AND tool=#{tool} AND baseline=#{previous}
          AND digest IS NULL AND approved IS NULL
        """)
    void advanceBaseline(String id, String tool, String previous, String baseline);

    @Select("""
        SELECT id FROM agent_step WHERE conversation_id=#{chat} AND kind='TOOL' AND status='READY' AND held
        ORDER BY created_at,id LIMIT 1
        """)
    String nextTool(String chat);

    @Select("""
        SELECT EXISTS(SELECT 1 FROM agent_step WHERE conversation_id=#{chat} AND kind='TOOL'
            AND status IN ('READY','RUNNING') AND NOT held)
        """)
    boolean executingTool(String chat);

    @Select(STEPS + " WHERE run_id=#{run} AND kind='TOOL' ORDER BY created_at DESC,id DESC LIMIT 16")
    List<Step> history(String run);

    record Effect(String tool, String problemId, AgentActionStatus status, String arguments) {}

    /** 只查同一工作树本次修订相关操作的参数。模型上下文的展示上限不应截断业务判重。 */
    @Select("""
        <script>
        SELECT s.tool,s.problem_id,s.status,
          CASE WHEN s.tool IN
            <foreach item="name" collection="names" open="(" separator="," close=")">#{name}</foreach>
            THEN s.arguments END AS arguments
        FROM agent_step s JOIN agent_run r ON r.id=s.run_id
        WHERE r.root_id=#{root} AND s.kind='TOOL'
          AND s.status IN ('SUCCEEDED','FAILED','REJECTED')
          AND s.created_at >= COALESCE(#{revision},s.created_at)
          AND (s.tool IN
            <foreach item="name" collection="names" open="(" separator="," close=")">#{name}</foreach>
            <if test="!mutations.isEmpty()">
              OR (s.status='SUCCEEDED' AND s.tool IN
                <foreach item="name" collection="mutations" open="(" separator="," close=")">#{name}</foreach>)
            </if>
          )
        ORDER BY s.created_at DESC,s.id DESC
        </script>
        """)
    List<Effect> effects(String root, Instant revision, List<String> names, List<String> mutations);

    String ACTIONS = """
        SELECT id,run_id,tool,status,summary,digest,approved,decided_at,problem_id,job_id,attempt_no,created_at,updated_at
        FROM agent_step WHERE conversation_id=#{chat} AND kind='TOOL'
        """;
    String NEWEST_ACTIONS = " ORDER BY created_at DESC,id DESC";

    // 历史索引不纳入索引查询本身，避免每次翻页把已有记录向后推。
    @Select(ACTIONS + " AND tool!='environment_changes'" + NEWEST_ACTIONS + " LIMIT 11 OFFSET #{offset}")
    List<Action> actionPage(String chat, int offset);

    @Select("""
        SELECT id FROM agent_run WHERE conversation_id=#{chat} AND parent_id=#{run}
        ORDER BY created_at,id
        """)
    List<String> subTasks(String chat, String run);

    @Select("""
        SELECT a.id FROM agent_artifact a JOIN agent_run r ON r.id=a.run_id
        WHERE r.conversation_id=#{chat} AND r.id=#{run} ORDER BY a.created_at,a.id LIMIT 11 OFFSET #{offset}
        """)
    List<String> taskArtifacts(String chat, String run, int offset);

    record Backlog(String status, long count, Instant oldest) {}

    @Select("""
        SELECT status,COUNT(*) AS count,MIN(created_at) AS oldest FROM agent_run
        WHERE status IN ('READY','RUNNING','WAITING') GROUP BY status ORDER BY status
        """)
    List<Backlog> backlog();

    @Select("SELECT COUNT(*) FROM agent_step WHERE run_id=#{run} AND kind='TOOL'")
    int stepCount(String run);

    @Select(ACTIONS + NEWEST_ACTIONS)
    List<Action> actions(String chat);

    @Select(ACTIONS + NEWEST_ACTIONS + " LIMIT 24")
    List<Action> recentActions(String chat);

    @Select("SELECT id FROM agent_step WHERE job_id=#{job} AND status='WAITING' ORDER BY id")
    List<String> awaiting(String job);

    @Insert("""
        INSERT INTO agent_step(id,conversation_id,run_id,kind,tool,arguments,baseline,digest,status,summary,problem_id,created_at,updated_at)
        VALUES(#{id},#{chat},#{run},#{kind},#{tool},#{args},#{baseline},#{digest},#{status},#{summary},#{problem},#{now},#{now})
        """)
    void addStep(
            String id,
            String chat,
            String run,
            Kind kind,
            String tool,
            String args,
            String baseline,
            String digest,
            AgentActionStatus status,
            String summary,
            String problem,
            Instant now);

    @Update(
            "UPDATE agent_step SET approved=#{approval},decided_at=#{now},status=#{status},updated_at=#{now} WHERE id=#{id} AND status='PENDING'")
    int decide(String id, boolean approval, AgentActionStatus status, Instant now);

    @Update(
            "UPDATE agent_step SET status='RUNNING',lease_until=#{lease},updated_at=#{now} WHERE id=#{id} AND status='READY' AND attempt_no=#{attempt}")
    int claim(String id, int attempt, Instant lease, Instant now);

    @Update(
            "UPDATE agent_step SET status='READY',lease_until=NULL,attempt_no=attempt_no+1,result=#{reason},updated_at=#{now} WHERE id=#{id}")
    void retry(String id, String reason, Instant now);

    @Update("UPDATE agent_step SET problem_id=#{problem} WHERE id=#{id}")
    void linkProblem(String id, String problem);

    @Update("""
        UPDATE agent_step SET status=#{status},result=#{result},summary=#{summary},job_id=COALESCE(#{job},job_id),
            lease_until=NULL,updated_at=#{now} WHERE id=#{id}
        """)
    void finish(String id, AgentActionStatus status, String result, String summary, String job, Instant now);
}
