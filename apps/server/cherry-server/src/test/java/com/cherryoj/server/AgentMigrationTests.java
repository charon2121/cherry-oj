package com.cherryoj.server;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.SQLException;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

@Testcontainers
class AgentMigrationTests {
    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("agent_upgrade");

    @Test
    void resetsOldBotThreadsWhileKeepingModelConnectionsAndOtherPendingTasks() {
        var source = new DriverManagerDataSource(MYSQL.getJdbcUrl(), MYSQL.getUsername(), MYSQL.getPassword());
        Flyway.configure().dataSource(source).target("5").load().migrate();
        var jdbc = new JdbcTemplate(source);
        String insert = """
            INSERT INTO task_outbox(event_id,kind,task_id,attempt_no,available_at)
            VALUES(UUID_TO_BIN(UUID()), ?, UUID_TO_BIN(UUID()), ?, UTC_TIMESTAMP(6))
            """;
        jdbc.update(insert, "JUDGE", 3);
        jdbc.update(insert, "AUTHORING", 5);
        var pending =
                "SELECT BIN_TO_UUID(event_id) FROM task_outbox WHERE published_at IS NULL AND settled_at IS NULL ORDER BY event_id";
        var before = jdbc.queryForList(pending, String.class);
        assertThat(before).hasSize(2);
        Flyway.configure().dataSource(source).target("7").load().migrate();
        jdbc.update(insert, "AGENT", 1);
        seedLegacyChats(jdbc);
        Flyway.configure().dataSource(source).target("9").load().migrate();
        assertThat(jdbc.queryForList(pending, String.class)).isEqualTo(before);
        assertThat(jdbc.queryForObject(
                        "SELECT model FROM agent_connection WHERE owner_id='owner' AND version=3", String.class))
                .isEqualTo("kept");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM agent_bot", Long.class))
                .isZero();
        jdbc.update(ADD_BOT);
        var chat = """
            INSERT INTO agent_conversation(id,bot_id,created_at,updated_at)
            VALUES(UUID(),'bot',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
            """;
        assertThat(jdbc.update(chat)).isOne();
        byte[] key =
                jdbc.queryForObject("SELECT encrypted_key FROM agent_connection WHERE owner_id='owner'", byte[].class);
        jdbc.update("INSERT INTO agent_connection(owner_id,version,updated_at) VALUES('cleared',7,UTC_TIMESTAMP(6))");
        var current = Flyway.configure().dataSource(source).load();
        current.migrate();
        current.validate();
        assertThat(jdbc.queryForObject("""
                SELECT p.encrypted_key FROM agent_connection c JOIN agent_model_profile p
                    ON p.owner_id=c.owner_id AND p.id=c.default_connection_id
                WHERE c.owner_id='owner' AND c.version=3 AND p.model='kept' AND p.base_url='https://example.org/v1'
                """, byte[].class)).isEqualTo(key);
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM agent_connection WHERE owner_id='cleared'
                    AND version=7 AND default_connection_id IS NULL
                """, Long.class)).isOne();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM agent_model_profile", Long.class))
                .isOne();
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM agent_bot b JOIN agent_conversation c ON b.id=c.bot_id
                WHERE b.id='bot' AND b.connection_id IS NULL AND b.enabled=TRUE
                """, Long.class)).isOne();
        assertThatThrownBy(() -> jdbc.update(chat)).hasRootCauseInstanceOf(SQLException.class);
        assertThat(jdbc.update(insert, "AGENT", 1)).isOne();
        assertThat(jdbc.update(insert, "AGENT", 3)).isOne();
        assertThatThrownBy(() -> jdbc.update(insert, "AGENT", 0)).hasRootCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> jdbc.update(insert, "AGENT", 4)).hasRootCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> jdbc.update(insert, "JUDGE", 4)).hasRootCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> jdbc.update(insert, "AUTHORING", 6)).hasRootCauseInstanceOf(SQLException.class);
        assertThat(current.migrate().migrationsExecuted).isZero();
    }

    private static final String ADD_BOT = """
        INSERT INTO agent_bot(id,owner_id,name,avatar,instructions,tools,memory_enabled,max_steps,token_budget,updated_at)
        VALUES('bot','owner','助手','BOOK','',JSON_ARRAY(),TRUE,3,4096,UTC_TIMESTAMP(6))
        """;

    private void seedLegacyChats(JdbcTemplate jdbc) {
        jdbc.update("""
            INSERT INTO agent_connection(owner_id,base_url,model,encrypted_key,version,updated_at)
            VALUES('owner','https://example.org/v1','kept',RANDOM_BYTES(32),3,UTC_TIMESTAMP(6))
            """);
        jdbc.update(ADD_BOT);
        jdbc.update("""
            INSERT INTO agent_conversation(id,bot_id,title,updated_at)
            VALUES('chat','bot','旧对话',UTC_TIMESTAMP(6)),('second','bot','另一条',UTC_TIMESTAMP(6))
            """);
        jdbc.update("""
            INSERT INTO agent_run(id,conversation_id,parent_id,root_id,bot_version,objective,status,created_at,updated_at)
            VALUES('root','chat',NULL,'root',0,'任务','WAITING',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)),
                  ('child','chat','root','root',0,'子任务','RUNNING',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
            """);
        jdbc.update("""
            INSERT INTO agent_step(id,conversation_id,run_id,kind,status,summary,created_at,updated_at)
            VALUES('step','chat','child','MODEL','READY','待执行',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
            """);
        jdbc.update("""
            INSERT INTO agent_artifact(id,run_id,title,content,created_at)
            VALUES('note','child','草稿','正文',UTC_TIMESTAMP(6))
            """);
        jdbc.update("""
            INSERT INTO agent_message(id,conversation_id,sequence,role,text,artifact_id,run_id,created_at)
            VALUES('message','chat',1,'USER','查看草稿','note','child',UTC_TIMESTAMP(6))
            """);
        jdbc.update("""
            INSERT INTO agent_memory(id,bot_id,text,updated_at) VALUES('memory','bot','记忆',UTC_TIMESTAMP(6))
            """);
        jdbc.update("""
            INSERT INTO agent_trigger(id,conversation_id,bot_version,kind,instruction,created_at)
            VALUES('trigger','chat',0,'NODE_REGISTERED','订阅',UTC_TIMESTAMP(6))
            """);
    }
}
