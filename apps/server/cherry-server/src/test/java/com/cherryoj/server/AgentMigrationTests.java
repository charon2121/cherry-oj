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
    void extendsOutboxWithoutDroppingUnconfirmedNotifications() {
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
        var current = Flyway.configure().dataSource(source).load();
        current.migrate();
        current.validate();
        assertThat(jdbc.queryForList(pending, String.class)).isEqualTo(before);
        assertThat(jdbc.update(insert, "AGENT", 1)).isOne();
        assertThat(jdbc.update(insert, "AGENT", 3)).isOne();
        assertThatThrownBy(() -> jdbc.update(insert, "AGENT", 0)).hasRootCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> jdbc.update(insert, "AGENT", 4)).hasRootCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> jdbc.update(insert, "JUDGE", 4)).hasRootCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> jdbc.update(insert, "AUTHORING", 6)).hasRootCauseInstanceOf(SQLException.class);
        assertThat(current.migrate().migrationsExecuted).isZero();
    }
}
