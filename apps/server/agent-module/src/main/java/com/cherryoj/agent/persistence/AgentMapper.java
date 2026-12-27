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
public interface AgentMapper {
    String CONNECTION = """
        SELECT owner_id,base_url,model,encrypted_key,version FROM agent_connection WHERE owner_id=#{owner}
        """;

    @Select(CONNECTION)
    ConnectionRow connection(String owner);

    @Select(CONNECTION + " FOR SHARE")
    ConnectionRow shareConnection(String owner);

    @Insert("""
        INSERT INTO agent_connection(owner_id,updated_at) VALUES(#{owner},#{now})
        ON DUPLICATE KEY UPDATE owner_id=owner_id
        """)
    void lockConnection(String owner, Instant now);

    @Update("""
        UPDATE agent_connection SET base_url=#{baseUrl},model=#{model},encrypted_key=#{encryptedKey},
            version=version+1,updated_at=#{now}
        WHERE owner_id=#{owner} AND version=#{version}
        """)
    int updateConnection(String owner, String baseUrl, String model, byte[] encryptedKey, long version, Instant now);

    @Select("""
        SELECT c.id FROM agent_conversation c JOIN agent_bot b ON b.id=c.bot_id
        WHERE b.owner_id=#{owner} AND (
            EXISTS (SELECT 1 FROM agent_run r WHERE r.conversation_id=c.id AND r.status IN ('READY','RUNNING','WAITING'))
            OR EXISTS (SELECT 1 FROM agent_trigger t WHERE t.conversation_id=c.id AND (t.kind<>'ONCE' OR t.last_fired_at IS NULL))
        ) ORDER BY b.id,c.id
        """)
    List<String> activeChats(String owner);

    String BOT = """
        SELECT b.id,c.id AS conversation_id,b.owner_id,b.name,b.avatar,b.avatar_file_id,b.instructions,
               b.tools,b.memory_enabled,b.max_steps,b.token_budget,b.version,b.policy_version,b.updated_at
        FROM agent_bot b JOIN agent_conversation c ON c.bot_id=b.id
        """;

    @Select(BOT + " WHERE b.owner_id=#{owner} ORDER BY b.updated_at DESC,b.id DESC")
    List<BotRow> bots(String owner);

    @Select(BOT + " WHERE b.id=#{id} AND b.owner_id=#{owner} FOR UPDATE")
    BotRow lockBot(String owner, String id);

    @Select(BOT + " WHERE b.id=#{id}")
    BotRow bot(String id);

    @Insert("""
        INSERT INTO agent_bot(id,owner_id,name,avatar,avatar_file_id,instructions,tools,
                              memory_enabled,max_steps,token_budget,updated_at)
        VALUES(#{id},#{owner},#{b.name},#{b.avatar},#{b.avatarFileId},#{b.instructions},#{tools},
               #{b.memoryEnabled},#{b.maxSteps},#{b.tokenBudget},#{now})
        """)
    void addBot(String id, String owner, BotRequest b, String tools, Instant now);

    @Update("""
        UPDATE agent_bot SET name=#{b.name},avatar=#{b.avatar},avatar_file_id=#{b.avatarFileId},
            instructions=#{b.instructions},tools=#{tools},memory_enabled=#{b.memoryEnabled},
            max_steps=#{b.maxSteps},token_budget=#{b.tokenBudget},version=version+1,
            policy_version=#{policyVersion},updated_at=#{now}
        WHERE id=#{id} AND owner_id=#{owner} AND version=#{b.version}
        """)
    int editBot(String id, String owner, BotUpdate b, String tools, long policyVersion, Instant now);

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

    @Select(TRIGGERS
            + " WHERE kind=#{kind} AND (last_fired_at IS NULL OR last_fired_at<#{before}) ORDER BY conversation_id,id")
    List<Alarm> subscriptions(AgentTriggerKind kind, Instant before);

    @Insert("""
        INSERT INTO agent_trigger(id,conversation_id,bot_version,kind,instruction,due_at,created_at)
        VALUES(#{id},#{chat},#{version},#{t.kind},#{t.instruction},#{t.dueAt},#{now})
        """)
    void addTrigger(String id, String chat, long version, TriggerRequest t, Instant now);

    @Update("UPDATE agent_trigger SET last_fired_at=#{now} WHERE id=#{id}")
    void fired(String id, Instant now);

    @Delete("DELETE FROM agent_trigger WHERE conversation_id=#{chat} AND id=#{id}")
    int deleteTrigger(String chat, String id);

    String RUNS = """
        SELECT id,conversation_id,parent_id,root_id,bot_version,objective,status,steps,input_tokens,output_tokens,created_at,updated_at
        FROM agent_run WHERE conversation_id=#{chat}
        """;

    @Select(RUNS + " AND id=#{id}")
    Work run(String chat, String id);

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

    @Update("UPDATE agent_run SET status=#{status},updated_at=#{now} WHERE id=#{id}")
    void state(String id, AgentRunStatus status, Instant now);

    @Update("""
        UPDATE agent_run SET steps=steps+#{steps},input_tokens=input_tokens+#{input},output_tokens=output_tokens+#{output},updated_at=#{now}
        WHERE id=#{id}
        """)
    void usage(String id, int steps, int input, int output, Instant now);

    String STEPS = """
        SELECT id,conversation_id,run_id,kind,tool,arguments,baseline,digest,approved,decided_at,status,attempt_no,
            lease_until,summary,result,problem_id,job_id,created_at,updated_at FROM agent_step
        """;

    @Select("SELECT conversation_id FROM agent_step WHERE id=#{id}")
    String location(String id);

    @Select(STEPS + " WHERE conversation_id=#{chat} AND id=#{id}")
    Step step(String chat, String id);

    @Select(STEPS + " WHERE run_id=#{run} AND status IN ('PENDING','READY','RUNNING','WAITING')")
    List<Step> outstanding(String run);

    @Select(STEPS + " WHERE run_id=#{run} AND kind='TOOL' ORDER BY created_at DESC,id DESC LIMIT 16")
    List<Step> history(String run);

    String ACTIONS = """
        SELECT id,run_id,tool,status,summary,digest,approved,decided_at,problem_id,job_id,attempt_no,created_at,updated_at
        FROM agent_step WHERE conversation_id=#{chat} AND kind='TOOL' ORDER BY created_at DESC,id DESC
        """;

    @Select(ACTIONS)
    List<Action> actions(String chat);

    @Select(ACTIONS + " LIMIT 24")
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
            "UPDATE agent_step SET status='READY',lease_until=NULL,attempt_no=attempt_no+1,updated_at=#{now} WHERE id=#{id}")
    void retry(String id, Instant now);

    @Update("UPDATE agent_step SET problem_id=#{problem} WHERE id=#{id}")
    void linkProblem(String id, String problem);

    @Update("""
        UPDATE agent_step SET status=#{status},result=#{result},summary=#{summary},job_id=COALESCE(#{job},job_id),
            lease_until=NULL,updated_at=#{now} WHERE id=#{id}
        """)
    void finish(String id, AgentActionStatus status, String result, String summary, String job, Instant now);
}
