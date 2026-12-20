-- 串行化节点注册与续租，防止同一 nodeId 的两个进程竞争。
CREATE TABLE judge_node_registry_lock (id TINYINT NOT NULL PRIMARY KEY);
INSERT INTO judge_node_registry_lock (id) VALUES (1);

-- 每次注册都以当前进程的实际容量和墙钟倍率为准。
CREATE TABLE judge_node (
    node_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    session_id BINARY(16) NOT NULL,
    endpoint VARCHAR(512) COLLATE utf8mb4_bin NOT NULL,
    languages_json JSON NOT NULL,
    parallelism SMALLINT UNSIGNED NOT NULL,
    queue_size SMALLINT UNSIGNED NOT NULL,
    clock_ratio BIGINT NOT NULL,
    cooldown_until DATETIME(6) NULL,
    lease_expires_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    KEY idx_node_online (lease_expires_at, node_id),
    CONSTRAINT ck_node_id CHECK (REGEXP_LIKE(node_id, '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$', 'c')),
    CONSTRAINT ck_node_languages CHECK (JSON_TYPE(languages_json) = 'ARRAY'),
    CONSTRAINT ck_node_capacity CHECK (parallelism BETWEEN 1 AND 256 AND queue_size BETWEEN 1 AND 1024 AND clock_ratio > 0),
    CONSTRAINT ck_node_times CHECK (lease_expires_at > updated_at AND updated_at >= created_at)
) ENGINE = InnoDB;

-- 已被替换的进程不能通过重新注册夺回同一个 nodeId。
CREATE TABLE judge_node_session (
    node_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    session_id BINARY(16) NOT NULL,
    registered_at DATETIME(6) NOT NULL,
    PRIMARY KEY (node_id, session_id),
    CONSTRAINT fk_node_session_node FOREIGN KEY (node_id) REFERENCES judge_node(node_id)
) ENGINE = InnoDB;

-- 进程重启后旧租约仍可释放，但不计入新进程容量。
CREATE TABLE judge_node_dispatch (
    token BINARY(16) NOT NULL PRIMARY KEY,
    node_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    session_id BINARY(16) NOT NULL,
    workload VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY idx_dispatch_load (node_id, session_id, expires_at, workload),
    CONSTRAINT fk_dispatch_session FOREIGN KEY (node_id, session_id) REFERENCES judge_node_session(node_id, session_id),
    CONSTRAINT ck_dispatch_workload CHECK (workload IN ('FORMAL', 'TRIAL', 'CALIBRATION'))
) ENGINE = InnoDB;

-- 同一题目在每个限制组内最多一条有效基准，每门语言最多一条有效记录。
-- 初始组用空字节串，避免 NULL 绕过唯一约束，且不会与 16 字节的组号冲突。
CREATE TABLE language_calibration (
    id BINARY(16) NOT NULL,
    problem_id BINARY(16) NOT NULL,
    limit_set_id VARBINARY(16) NOT NULL DEFAULT X'',
    language_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    test_data_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    valid_slot TINYINT GENERATED ALWAYS AS (CASE WHEN status = 'VALID' THEN 1 ELSE NULL END) STORED,
    base_valid_slot TINYINT GENERATED ALWAYS AS (CASE WHEN status = 'VALID' AND kind = 'BASE' THEN 1 ELSE NULL END) STORED,
    source_type VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    cpu_ns BIGINT NULL,
    memory_bytes BIGINT NULL,
    clock_ns BIGINT NULL,
    benchmark_summary_json JSON NULL,
    approved_by BINARY(16) NULL,
    approved_at DATETIME(6) NULL,
    supersedes_id BINARY(16) NULL,
    error_message TEXT NULL,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    row_version BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    CONSTRAINT uq_calibration_one_valid UNIQUE (problem_id, limit_set_id, language_id, valid_slot),
    CONSTRAINT uq_calibration_one_valid_base UNIQUE (problem_id, limit_set_id, base_valid_slot),
    KEY idx_calibration_resolve (problem_id, language_id, status),
    KEY idx_calibration_supersedes (supersedes_id),
    CONSTRAINT fk_calibration_supersedes FOREIGN KEY (supersedes_id) REFERENCES language_calibration (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT ck_calibration_language CHECK (REGEXP_LIKE(language_id, '^[a-z][a-z0-9-]{0,31}$', 'c')),
    CONSTRAINT ck_calibration_digest CHECK (REGEXP_LIKE(test_data_digest, '^[a-f0-9]{64}$', 'c')),
    CONSTRAINT ck_calibration_status CHECK (status IN ('DRAFT', 'RUNNING', 'VALID', 'FAILED', 'SUPERSEDED')),
    CONSTRAINT ck_calibration_kind CHECK (kind IN ('BASE', 'OVERRIDE')),
    CONSTRAINT ck_calibration_source CHECK (source_type IN ('MANUAL', 'BENCHMARK')),
    CONSTRAINT ck_calibration_limits CHECK ((cpu_ns IS NULL OR cpu_ns > 0) AND (memory_bytes IS NULL OR memory_bytes > 0) AND (clock_ns IS NULL OR clock_ns > 0)),
    CONSTRAINT ck_calibration_valid CHECK (status <> 'VALID' OR (cpu_ns IS NOT NULL AND memory_bytes IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND error_message IS NULL)),
    CONSTRAINT ck_calibration_failed CHECK (status <> 'FAILED' OR error_message IS NOT NULL),
    CONSTRAINT ck_calibration_benchmark CHECK (benchmark_summary_json IS NULL OR JSON_TYPE(benchmark_summary_json) = 'OBJECT'),
    CONSTRAINT ck_calibration_error_length CHECK (error_message IS NULL OR CHAR_LENGTH(error_message) <= 8192),
    CONSTRAINT ck_calibration_row_version CHECK (row_version >= 0),
    CONSTRAINT ck_calibration_time CHECK (updated_at >= created_at),
    CONSTRAINT ck_calibration_set_id CHECK (OCTET_LENGTH(limit_set_id) IN (0, 16))
) ENGINE = InnoDB;

CREATE TABLE judging_audit_event (
    id BINARY(16) NOT NULL,
    aggregate_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    aggregate_id BINARY(16) NOT NULL,
    actor_user_id BINARY(16) NULL,
    action VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    trace_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
    detail_json JSON NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_judging_audit_aggregate (aggregate_type, aggregate_id, created_at, id),
    KEY idx_judging_audit_actor (actor_user_id, created_at, id),
    CONSTRAINT ck_judging_audit_aggregate CHECK (aggregate_type IN ('CALIBRATION', 'TASK')),
    CONSTRAINT ck_judging_audit_detail CHECK (detail_json IS NULL OR JSON_TYPE(detail_json) = 'OBJECT')
) ENGINE = InnoDB;

CREATE TABLE judge_task (
    id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    submission_id CHAR(36) CHARACTER SET ascii NOT NULL UNIQUE,
    status VARCHAR(20) NOT NULL,
    attempt_no INT NOT NULL DEFAULT 0,
    lease_token CHAR(36) CHARACTER SET ascii NULL,
    lease_until DATETIME(6) NULL,
    next_attempt_at DATETIME(6) NOT NULL,
    -- 首次取得冻结数据后固定预算。deadline_at 供到期扫描，派发及写回以事件时间和纳秒预算精确计算。
    execution_budget_ns BIGINT NULL,
    deadline_at DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    trace_id CHAR(32) CHARACTER SET ascii NOT NULL,
    trace_parent VARCHAR(55) NULL,
    INDEX task_ready(status,next_attempt_at,lease_until),
    INDEX task_deadline(status,deadline_at)
);

-- test_data_digest：这次判题实际读取的测试数据指纹（judge 随结果返回），用来追溯「拿哪份数据判的」。
CREATE TABLE judge_attempt (
    task_id CHAR(36) CHARACTER SET ascii NOT NULL,
    attempt_no INT NOT NULL,
    lease_token CHAR(36) CHARACTER SET ascii NOT NULL,
    -- 跨实例重试也要能避开失败节点。
    node_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    status VARCHAR(20) NOT NULL,
    error_code VARCHAR(64) NULL,
    test_data_digest CHAR(64) CHARACTER SET ascii NULL,
    started_at DATETIME(6) NOT NULL,
    finished_at DATETIME(6) NULL,
    PRIMARY KEY(task_id,attempt_no),
    FOREIGN KEY(task_id) REFERENCES judge_task(id)
);

CREATE TABLE outbox_event (
    event_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    message_key CHAR(36) CHARACTER SET ascii NOT NULL,
    payload JSON NOT NULL,
    trace_parent VARCHAR(55) NULL,
    published BOOLEAN NOT NULL DEFAULT FALSE,
    dead_lettered BOOLEAN NOT NULL DEFAULT FALSE,
    attempts INT NOT NULL DEFAULT 0,
    next_attempt_at DATETIME(6) NOT NULL,
    lease_token CHAR(36) CHARACTER SET ascii NULL,
    lease_until DATETIME(6) NULL,
    last_error VARCHAR(255) NULL,
    created_at DATETIME(6) NOT NULL,
    INDEX idx_outbox_event_message_key (message_key),
    INDEX outbox_pending (published, next_attempt_at),
    INDEX outbox_claim (published, dead_lettered, next_attempt_at, lease_until, created_at, event_id)
);

CREATE TABLE inbox_event (
    event_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    created_at DATETIME(6) NOT NULL
);
