package com.cherryoj.agent.persistence;

import com.cherryoj.agent.AgentRows.ConnectionRow;
import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface ModelProfileMapper {
    record Directory(String defaultConnectionId, long version) {}

    @Select("SELECT default_connection_id,version FROM agent_connection WHERE owner_id=#{owner}")
    Directory directory(String owner);

    @Select("SELECT version FROM agent_connection WHERE owner_id=#{owner} FOR SHARE")
    Long share(String owner);

    @Insert("""
        INSERT INTO agent_connection(owner_id,updated_at) VALUES(#{owner},#{now})
        ON DUPLICATE KEY UPDATE owner_id=owner_id
        """)
    void lock(String owner, Instant now);

    @Update("""
        UPDATE agent_connection SET default_connection_id=#{id},version=version+1,updated_at=#{now}
        WHERE owner_id=#{owner} AND version=#{version}
        """)
    int advance(String owner, String id, long version, Instant now);

    String PROFILE = """
        SELECT p.id,p.owner_id,p.name,p.base_url,p.model,p.encrypted_key
        FROM agent_model_profile p JOIN agent_connection c ON c.owner_id=p.owner_id
        WHERE p.owner_id=#{owner}
        """;

    @Select(PROFILE + " ORDER BY p.created_at,p.id")
    List<ConnectionRow> profiles(String owner);

    @Select("SELECT COUNT(*) FROM agent_model_profile WHERE owner_id=#{owner}")
    int count(String owner);

    @Select(PROFILE + " AND p.id=COALESCE(#{id},c.default_connection_id)")
    ConnectionRow resolve(String owner, String id);

    @Insert("""
        INSERT INTO agent_model_profile(owner_id,id,name,base_url,model,encrypted_key,created_at)
        VALUES(#{row.ownerId},#{row.id},#{row.name},#{row.baseUrl},#{row.model},#{row.encryptedKey},#{now})
        """)
    void insert(ConnectionRow row, Instant now);

    @Update("""
        UPDATE agent_model_profile SET name=#{name},base_url=#{baseUrl},model=#{model},encrypted_key=#{encryptedKey}
        WHERE owner_id=#{ownerId} AND id=#{id}
        """)
    void update(ConnectionRow row);

    @Select("SELECT EXISTS(SELECT 1 FROM agent_bot WHERE owner_id=#{owner} AND connection_id=#{id})")
    boolean bound(String owner, String id);

    @Delete("DELETE FROM agent_model_profile WHERE owner_id=#{owner} AND id=#{id}")
    int delete(String owner, String id);

    @Select("""
        SELECT c.id FROM agent_conversation c JOIN agent_bot b ON b.id=c.bot_id
        WHERE b.owner_id=#{owner}
          AND (b.connection_id=#{pinned} OR (#{followers} AND b.connection_id IS NULL))
          AND (EXISTS (SELECT 1 FROM agent_run r WHERE r.conversation_id=c.id AND r.status IN ('READY','RUNNING','WAITING'))
            OR EXISTS (SELECT 1 FROM agent_trigger t WHERE t.conversation_id=c.id AND (t.kind<>'ONCE' OR t.last_fired_at IS NULL)))
        ORDER BY b.id,c.id
        """)
    List<String> activeChats(String owner, String pinned, boolean followers);
}
