package com.cherryoj.problemservice.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

@Testcontainers
class ProblemMigrationTests {

    @Container
    static final MySQLContainer MYSQL = new MySQLContainer("mysql:8.4").withDatabaseName("cherry_problem_migration");

    @Test
    void initializesAnEmptyDatabaseAndKeepsLanguageEditsOnRestart() {
        var dataSource = new DriverManagerDataSource(MYSQL.getJdbcUrl(), MYSQL.getUsername(), MYSQL.getPassword());
        var current = Flyway.configure().dataSource(dataSource).load();
        current.migrate();
        current.validate();

        var jdbc = new JdbcTemplate(dataSource);
        assertThat(jdbc.queryForList("SELECT language_id FROM language", String.class))
                .containsExactlyInAnyOrder("cpp", "c", "pypy", "java");
        assertThat(jdbc.queryForObject("SELECT display_name FROM language WHERE language_id = 'java'", String.class))
                .isEqualTo("Java 21");
        assertThat(jdbc.queryForList("SELECT id FROM problem_authoring_queue", Integer.class))
                .containsExactly(1);
        jdbc.update("UPDATE language SET display_name = ? WHERE language_id = 'pypy'", "Existing PyPy label");

        assertThat(current.migrate().migrationsExecuted).isZero();
        assertThat(jdbc.queryForObject("SELECT display_name FROM language WHERE language_id = 'pypy'", String.class))
                .isEqualTo("Existing PyPy label");
    }
}
