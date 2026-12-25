CREATE TABLE submission (
    id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    user_id CHAR(36) CHARACTER SET ascii NOT NULL,
    problem_id CHAR(36) CHARACTER SET ascii NOT NULL,
    status VARCHAR(16) NOT NULL,
    read_model JSON NOT NULL,
    source MEDIUMTEXT NOT NULL,
    task_id CHAR(36) CHARACTER SET ascii NULL,
    attempt_no INT NOT NULL DEFAULT 0,
    row_version BIGINT NOT NULL DEFAULT 0,
    created_at DATETIME(6) NOT NULL,
    INDEX submission_owner (user_id, created_at),
    INDEX submission_pending (status, created_at),
    INDEX submission_owner_problem (user_id, problem_id),
    INDEX submission_problem_status (problem_id, status)
);
CREATE TABLE judge_input (
    submission_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    payload JSON NOT NULL,
    FOREIGN KEY (submission_id) REFERENCES submission(id)
);
CREATE TABLE submission_request (
    user_id CHAR(36) CHARACTER SET ascii NOT NULL,
    idempotency_key CHAR(36) CHARACTER SET ascii NOT NULL,
    request_digest CHAR(64) CHARACTER SET ascii NOT NULL,
    submission_id CHAR(36) CHARACTER SET ascii NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (user_id, idempotency_key),
    FOREIGN KEY (submission_id) REFERENCES submission(id)
);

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
