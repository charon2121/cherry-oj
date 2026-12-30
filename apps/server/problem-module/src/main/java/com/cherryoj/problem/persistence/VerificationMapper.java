package com.cherryoj.problem.persistence;

import com.cherryoj.contract.States.JobStatus;
import com.cherryoj.contract.States.VerificationKind;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface VerificationMapper {
    record Stored(VerificationKind kind, int version, String source, LocalDateTime updatedAt) {}

    record History(
            String id,
            JobStatus status,
            long rowVersion,
            LocalDateTime createdAt,
            String binding,
            String counts,
            String reason) {}

    @Select("""
            SELECT kind, version, source, updated_at FROM problem_verification_program
            WHERE problem_id=UUID_TO_BIN(#{id}) ORDER BY kind
            """)
    List<Stored> programs(String id);

    @Insert("""
            INSERT INTO problem_verification_program(problem_id,kind,version,source,updated_at)
            VALUES(UUID_TO_BIN(#{id}),#{kind},#{version},#{source},#{now})
            ON DUPLICATE KEY UPDATE version=#{version},source=#{source},updated_at=#{now}
            """)
    void save(
            @Param("id") String id,
            @Param("kind") VerificationKind kind,
            @Param("version") int version,
            @Param("source") String source,
            @Param("now") LocalDateTime now);

    // 历史列表不读取源码、用例原文和差异。仅查看单个报告时才需要完整快照。
    @Select("""
            SELECT BIN_TO_UUID(id) AS id, status, row_version, created_at,
              JSON_EXTRACT(input_json,'$.binding') AS binding,
              JSON_EXTRACT(result_json,'$.counts') AS counts,
              JSON_VALUE(result_json,'$.reason') AS reason
            FROM problem_authoring_job
            WHERE problem_id=UUID_TO_BIN(#{id}) AND kind='VERIFY'
            ORDER BY created_at DESC, id DESC LIMIT #{limit} OFFSET #{offset}
            """)
    List<History> recent(@Param("id") String id, @Param("offset") int offset, @Param("limit") int limit);
}
