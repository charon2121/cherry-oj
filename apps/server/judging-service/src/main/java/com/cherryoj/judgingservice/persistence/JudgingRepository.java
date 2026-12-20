package com.cherryoj.judgingservice.persistence;

import com.cherryoj.judgingservice.limits.LimitSetting;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JudgingRepository {
    private final JdbcTemplate jdbc;

    public JudgingRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void insertManualLimits(
            String id,
            String limitSetId,
            LimitSetting setting,
            String actorId,
            String supersedesId,
            LocalDateTime now) {
        insertCalibration(id, limitSetId, setting, "VALID", "MANUAL", actorId, now, supersedesId, now);
    }

    public void insertRunningCalibration(String id, String limitSetId, LimitSetting setting, LocalDateTime now) {
        insertCalibration(id, limitSetId, setting, "RUNNING", "BENCHMARK", null, null, null, now);
    }

    private void insertCalibration(
            String id,
            String limitSetId,
            LimitSetting setting,
            String status,
            String source,
            String actorId,
            LocalDateTime approvedAt,
            String supersedesId,
            LocalDateTime now) {
        jdbc.update(
                """
                INSERT INTO language_calibration
                  (id, problem_id, limit_set_id, language_id, kind, test_data_digest, status, source_type,
                   cpu_ns, memory_bytes, clock_ns, approved_by, approved_at, supersedes_id,
                   created_at, updated_at)
                VALUES (UUID_TO_BIN(?), UUID_TO_BIN(?), COALESCE(UUID_TO_BIN(?), X''), ?, ?, ?, ?, ?,
                        ?, ?, ?, UUID_TO_BIN(?), ?, UUID_TO_BIN(?), ?, ?)
                """,
                id,
                setting.problemId(),
                limitSetId,
                setting.languageId(),
                setting.kind(),
                setting.testDataDigest(),
                status,
                source,
                setting.cpuNs(),
                setting.memoryBytes(),
                setting.clockNs(),
                actorId,
                approvedAt,
                supersedesId,
                now,
                now);
    }

    public CalibrationRow findCalibration(String id) {
        List<CalibrationRow> rows =
                jdbc.query(calibrationSelect() + " WHERE id = UUID_TO_BIN(?)", JudgingRepository::calibration, id);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    /** 保留已停用语言的基准和旧指纹的直接限制，分别用于推导和核对。 */
    public List<CalibrationRow> findAllValid(String problemId, String limitSetId) {
        return jdbc.query(calibrationSelect() + """
                 WHERE problem_id = UUID_TO_BIN(?) AND limit_set_id = COALESCE(UUID_TO_BIN(?), X'')
                   AND valid_slot = 1
                """, JudgingRepository::calibration, problemId, limitSetId);
    }

    public CalibrationRow findValid(String problemId, String languageId, String limitSetId, boolean lock) {
        List<CalibrationRow> rows = jdbc.query(
                calibrationSelect() + """
                 WHERE problem_id = UUID_TO_BIN(?) AND limit_set_id = COALESCE(UUID_TO_BIN(?), X'')
                   AND language_id = ? AND valid_slot = 1
                """ + (lock ? " FOR UPDATE" : ""),
                JudgingRepository::calibration,
                problemId,
                limitSetId,
                languageId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    /** 题目当前有效的基础标定（不管对应哪份测试数据），没有则为 null。 */
    public CalibrationRow findValidBase(String problemId, String limitSetId, boolean lock) {
        List<CalibrationRow> rows = jdbc.query(
                calibrationSelect() + """
                 WHERE problem_id = UUID_TO_BIN(?) AND limit_set_id = COALESCE(UUID_TO_BIN(?), X'')
                   AND base_valid_slot = 1
                """ + (lock ? " FOR UPDATE" : ""),
                JudgingRepository::calibration,
                problemId,
                limitSetId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    public List<CalibrationRow> lockRunningCalibrations(String problemId, String limitSetId, String digest) {
        return jdbc.query(calibrationSelect() + """
                 WHERE problem_id = UUID_TO_BIN(?) AND limit_set_id = COALESCE(UUID_TO_BIN(?), X'')
                   AND test_data_digest = ? AND status = 'RUNNING'
                 FOR UPDATE
                """, JudgingRepository::calibration, problemId, limitSetId, digest);
    }

    // 即使某组的所有覆盖均已撤销，也不能把该组号重新用于另一份数据。
    public boolean limitSetExists(String problemId, String limitSetId) {
        return !jdbc.queryForList("""
                SELECT id FROM language_calibration
                 WHERE problem_id = UUID_TO_BIN(?) AND limit_set_id = UUID_TO_BIN(?) LIMIT 1 FOR UPDATE
                """, problemId, limitSetId).isEmpty();
    }

    public int supersede(String id, LocalDateTime now, long rowVersion) {
        return jdbc.update("""
                UPDATE language_calibration SET status = 'SUPERSEDED', updated_at = ?, row_version = row_version + 1
                WHERE id = UUID_TO_BIN(?) AND status = 'VALID' AND row_version = ?
                """, now, id, rowVersion);
    }

    public int markCalibrationValid(
            String id, String actorId, String supersedesId, String summaryJson, LocalDateTime now) {
        return jdbc.update("""
                UPDATE language_calibration SET status = 'VALID', benchmark_summary_json = CAST(? AS JSON),
                    approved_by = UUID_TO_BIN(?), approved_at = ?, supersedes_id = UUID_TO_BIN(?),
                    error_message = NULL, updated_at = ?, row_version = row_version + 1
                WHERE id = UUID_TO_BIN(?) AND status = 'RUNNING'
                """, summaryJson, actorId, now, supersedesId, now, id);
    }

    public int markCalibrationFailed(String id, String summaryJson, String error, LocalDateTime now) {
        return jdbc.update("""
                UPDATE language_calibration SET status = 'FAILED', benchmark_summary_json = CAST(? AS JSON),
                    error_message = ?, updated_at = ?, row_version = row_version + 1
                WHERE id = UUID_TO_BIN(?) AND status = 'RUNNING'
                """, summaryJson, error, now, id);
    }

    public void insertAudit(
            String id,
            String aggregateType,
            String aggregateId,
            String actorId,
            String action,
            String traceId,
            String detailJson,
            LocalDateTime now) {
        jdbc.update("""
                INSERT INTO judging_audit_event
                  (id, aggregate_type, aggregate_id, actor_user_id, action, trace_id, detail_json, created_at)
                VALUES (UUID_TO_BIN(?), ?, UUID_TO_BIN(?), UUID_TO_BIN(?), ?, ?, CAST(? AS JSON), ?)
                """, id, aggregateType, aggregateId, actorId, action, traceId, detailJson, now);
    }

    private static String calibrationSelect() {
        return """
                SELECT BIN_TO_UUID(id) id, BIN_TO_UUID(problem_id) problem_id,
                       language_id, kind, test_data_digest, status, source_type,
                       cpu_ns, memory_bytes, clock_ns, CAST(benchmark_summary_json AS CHAR) benchmark_summary_json,
                       error_message, created_at, updated_at, row_version, approved_at
                FROM language_calibration
                """;
    }

    private static CalibrationRow calibration(ResultSet rs, int ignored) throws SQLException {
        Long clock = rs.getObject("clock_ns", Long.class);
        return new CalibrationRow(
                rs.getString("id"),
                rs.getString("problem_id"),
                rs.getString("language_id"),
                rs.getString("kind"),
                rs.getString("test_data_digest"),
                rs.getString("status"),
                rs.getString("source_type"),
                rs.getObject("cpu_ns", Long.class),
                rs.getObject("memory_bytes", Long.class),
                clock,
                rs.getString("benchmark_summary_json"),
                rs.getString("error_message"),
                rs.getObject("created_at", LocalDateTime.class),
                rs.getObject("updated_at", LocalDateTime.class),
                rs.getLong("row_version"),
                rs.getObject("approved_at", LocalDateTime.class));
    }

    public record CalibrationRow(
            String id,
            String problemId,
            String languageId,
            String kind,
            String testDataDigest,
            String status,
            String sourceType,
            Long cpuNs,
            Long memoryBytes,
            Long clockNs,
            String benchmarkSummaryJson,
            String errorMessage,
            LocalDateTime createdAt,
            LocalDateTime updatedAt,
            long rowVersion,
            LocalDateTime approvedAt) {}
}
