package com.cherryoj.messaging;

import static com.cherryoj.messaging.TaskMessage.Kind;
import static org.junit.jupiter.api.Assertions.*;

import com.cherryoj.id.UuidV7;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.mysql.MySQLContainer;

/** 使用单体的原始迁移脚本准备隔离库。业务内容仅为占位数据，不启动现有服务或执行用户程序。 */
final class TaskDatabase {
    final JdbcTemplate jdbc;
    final TransactionTemplate tx;
    final TaskOutbox outbox;

    TaskDatabase(MySQLContainer mysql) {
        var source = new DriverManagerDataSource(mysql.getJdbcUrl(), "root", mysql.getPassword());
        jdbc = new JdbcTemplate(source);
        tx = new TransactionTemplate(new DataSourceTransactionManager(source));
        outbox = new TaskOutbox(jdbc, new UuidV7(Clock.systemUTC(), new SecureRandom()), tx.getTransactionManager());
        Flyway.configure().dataSource(source).load().migrate();
        assertEquals(41, count("""
                SELECT COUNT(*) FROM information_schema.tables
                 WHERE table_schema=DATABASE() AND table_name <> 'flyway_schema_history'
                """));
        assertTrue(count("SELECT COUNT(*) FROM language") > 0);
    }

    int count(String query, Object... params) {
        return jdbc.queryForObject(query, Integer.class, params);
    }

    void accept(TaskMessage message) {
        String id = message.taskId().toString();
        String actor = UUID.randomUUID().toString();
        String problem = UUID.randomUUID().toString();
        if (message.kind() == Kind.JUDGE) {
            String submission = UUID.randomUUID().toString();
            jdbc.update("""
                INSERT INTO submission(id,user_id,problem_id,status,read_model,source,created_at)
                VALUES(?,?,?,'PENDING','{}','private source',UTC_TIMESTAMP(6))
                """, submission, actor, problem);
            jdbc.update("INSERT INTO judge_input VALUES(?,JSON_OBJECT('completeSource','private source'))", submission);
            jdbc.update(
                    "INSERT INTO submission_request VALUES(?,UUID(),REPEAT('a',64),?,UTC_TIMESTAMP(6))",
                    actor,
                    submission);
            jdbc.update("""
                INSERT INTO judge_task(id,submission_id,status,next_attempt_at,deadline_at,created_at,trace_id)
                VALUES(?,?,'READY',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)+INTERVAL 8 MINUTE,UTC_TIMESTAMP(6),REPLACE(UUID(),'-',''))
                """, id, submission);
        } else {
            jdbc.update("""
                INSERT INTO problem(id,slug,visibility,status,code_mode,title,statement_markdown,input_description_markdown,
                  output_description_markdown,difficulty,tags_json,checker_type,created_by,created_at,updated_at)
                VALUES(UUID_TO_BIN(?),?,'PRIVATE','ACTIVE','ACM','A+B','add','two','sum','EASY','[]','DEFAULT',
                  UUID_TO_BIN(?),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
                """, problem, problem, actor);
            jdbc.update("""
                INSERT INTO problem_authoring_job(id,problem_id,request_digest,snapshot_digest,row_version,kind,status,
                  stage,attempt,input_json,created_at,updated_at)
                VALUES(UUID_TO_BIN(?),UUID_TO_BIN(?),REPEAT('a',64),REPEAT('b',64),0,'BUILD','QUEUED',
                  'QUEUED',1,JSON_OBJECT('input','private data'),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
                """, id, problem);
        }
        enqueue(message, 0);
    }

    void enqueue(TaskMessage message, long delayMicros) {
        var due =
                jdbc.queryForObject("SELECT UTC_TIMESTAMP(6)+INTERVAL ? MICROSECOND", LocalDateTime.class, delayMicros);
        outbox.enqueue(
                message.eventId().toString(), message.kind(), message.taskId().toString(), message.attemptNo(), due);
    }

    List<UUID> recoverUnconfirmed() {
        return jdbc.query("""
            SELECT BIN_TO_UUID(event_id) FROM task_outbox WHERE published_at IS NULL AND settled_at IS NULL
            """, (row, index) -> UUID.fromString(row.getString(1)));
    }

    TaskMessage notification(UUID eventId) {
        return jdbc.queryForObject(
                """
            SELECT kind,BIN_TO_UUID(task_id),attempt_no FROM task_outbox
            WHERE event_id=UUID_TO_BIN(?) AND published_at IS NULL AND settled_at IS NULL AND available_at<=UTC_TIMESTAMP(6)
            """,
                (row, index) -> new TaskMessage(
                        1, eventId, Kind.valueOf(row.getString(1)), UUID.fromString(row.getString(2)), row.getInt(3)),
                eventId.toString());
    }

    void published(UUID id) {
        jdbc.update(
                "UPDATE task_outbox SET published_at=UTC_TIMESTAMP(6) WHERE event_id=UUID_TO_BIN(?)", id.toString());
    }

    String startJudge(TaskMessage message) {
        return tx.execute(status -> {
            String task = message.taskId().toString();
            String lease = UUID.randomUUID().toString();
            if (message.kind() != Kind.JUDGE
                    || count("""
                SELECT COUNT(*) FROM task_outbox WHERE event_id=UUID_TO_BIN(?) AND kind='JUDGE'
                AND task_id=UUID_TO_BIN(?) AND attempt_no=? AND settled_at IS NULL AND available_at<=UTC_TIMESTAMP(6)
                """, message.eventId().toString(), task, message.attemptNo()) != 1) return null;
            if (jdbc.update("""
                UPDATE judge_task SET status='RUNNING',attempt_no=?,lease_token=?,lease_until=UTC_TIMESTAMP(6)+INTERVAL 30 SECOND
                WHERE id=? AND status IN ('READY','RETRY_WAITING') AND attempt_no=? AND deadline_at>UTC_TIMESTAMP(6)
                AND next_attempt_at<=UTC_TIMESTAMP(6)
                """, message.attemptNo(), lease, task, message.attemptNo() - 1) == 0) return null;
            jdbc.update(
                    "INSERT INTO judge_attempt(task_id,attempt_no,lease_token,status,started_at) VALUES(?,?,?,'RUNNING',UTC_TIMESTAMP(6))",
                    task,
                    message.attemptNo(),
                    lease);
            return lease;
        });
    }

    // 以一次状态更新模拟执行结果，不需要运行 Go judge。
    boolean finishJudge(TaskMessage message, String lease) {
        return Boolean.TRUE.equals(tx.execute(status -> {
            String task = message.taskId().toString();
            if (jdbc.update("""
                UPDATE judge_task SET status='DONE',lease_until=NULL,lease_token=NULL WHERE id=? AND status='RUNNING'
                AND attempt_no=? AND lease_token=? AND lease_until>UTC_TIMESTAMP(6) AND deadline_at>UTC_TIMESTAMP(6)
                """, task, message.attemptNo(), lease) == 0) return false;
            assertEquals(1, jdbc.update("""
                UPDATE judge_attempt SET status='COMPLETED',finished_at=UTC_TIMESTAMP(6)
                WHERE task_id=? AND attempt_no=? AND lease_token=? AND status='RUNNING'
                """, task, message.attemptNo(), lease));
            settle(message);
            String submission =
                    jdbc.queryForObject("SELECT submission_id FROM judge_task WHERE id=?", String.class, task);
            assertEquals(1, jdbc.update("""
                UPDATE submission SET status='DONE',task_id=?,attempt_no=?,row_version=row_version+1
                WHERE id=? AND status='PENDING'
                """, task, message.attemptNo(), submission));
            return true;
        }));
    }

    void retryExpired(TaskMessage first, String oldLease, TaskMessage retry) {
        String id = first.taskId().toString();
        tx.executeWithoutResult(status -> {
            assertEquals(1, jdbc.update("""
                UPDATE judge_task SET status='RETRY_WAITING',lease_token=NULL,lease_until=NULL,
                  next_attempt_at=UTC_TIMESTAMP(6)+INTERVAL 100000 MICROSECOND
                WHERE id=? AND status='RUNNING' AND lease_token=? AND lease_until<=UTC_TIMESTAMP(6)
                  AND deadline_at>UTC_TIMESTAMP(6)
                """, id, oldLease));
            assertEquals(1, jdbc.update("""
                UPDATE judge_attempt SET status='ABANDONED',finished_at=UTC_TIMESTAMP(6)
                WHERE task_id=? AND lease_token=?
                """, id, oldLease));
            settle(first);
            enqueue(retry, 100000);
        });
    }

    void expireDeadline(TaskMessage message, String lease) {
        String id = message.taskId().toString();
        tx.executeWithoutResult(status -> {
            assertEquals(1, jdbc.update("""
                UPDATE judge_task SET status='DONE',lease_token=NULL,lease_until=NULL
                WHERE id=? AND status='RUNNING' AND lease_token=? AND deadline_at<=UTC_TIMESTAMP(6)
                """, id, lease));
            assertEquals(1, jdbc.update("""
                UPDATE judge_attempt SET status='FAILED',finished_at=UTC_TIMESTAMP(6)
                WHERE task_id=? AND lease_token=?
                """, id, lease));
            String submission =
                    jdbc.queryForObject("SELECT submission_id FROM judge_task WHERE id=?", String.class, id);
            assertEquals(1, jdbc.update("""
                UPDATE submission SET status='DONE',read_model=JSON_OBJECT('verdict','SE')
                WHERE id=? AND status<>'DONE'
                """, submission));
            settle(message);
        });
    }

    void settle(TaskMessage message) {
        assertEquals(
                1,
                jdbc.update(
                        """
            UPDATE task_outbox SET settled_at=UTC_TIMESTAMP(6) WHERE event_id=UUID_TO_BIN(?)
            AND kind=? AND task_id=UUID_TO_BIN(?) AND attempt_no=? AND settled_at IS NULL
            """,
                        message.eventId().toString(),
                        message.kind().name(),
                        message.taskId().toString(),
                        message.attemptNo()));
    }
}
