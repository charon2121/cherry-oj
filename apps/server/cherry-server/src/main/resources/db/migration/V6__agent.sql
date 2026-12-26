ALTER TABLE task_outbox DROP CHECK ck_notification_attempt,
    ADD CONSTRAINT ck_task_delivery_attempt CHECK (
        (kind IN ('JUDGE','AGENT') AND attempt_no BETWEEN 1 AND 3)
        OR (kind = 'AUTHORING' AND attempt_no BETWEEN 1 AND 5)
    );

CREATE TABLE agent_bot (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(40) NOT NULL,
    avatar VARCHAR(16) NOT NULL,
    instructions TEXT NOT NULL,
    tools JSON NOT NULL,
    memory_enabled BOOLEAN NOT NULL,
    max_steps INT NOT NULL,
    token_budget INT NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    updated_at DATETIME(6) NOT NULL,
    KEY ix_agent_bot_owner (owner_id, updated_at, id),
    CHECK (max_steps BETWEEN 1 AND 32 AND token_budget BETWEEN 1024 AND 500000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE agent_conversation (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    bot_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    title VARCHAR(100) NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    updated_at DATETIME(6) NOT NULL,
    KEY ix_agent_conversation_bot (bot_id, updated_at, id),
    FOREIGN KEY (bot_id) REFERENCES agent_bot(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE agent_run (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    conversation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    parent_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    root_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    bot_version BIGINT NOT NULL,
    objective VARCHAR(1000) NOT NULL,
    status VARCHAR(16) NOT NULL,
    steps INT NOT NULL DEFAULT 0,
    input_tokens INT NOT NULL DEFAULT 0,
    output_tokens INT NOT NULL DEFAULT 0,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    KEY ix_agent_ready (conversation_id, status, created_at, id),
    KEY ix_agent_children (root_id, id),
    FOREIGN KEY (conversation_id) REFERENCES agent_conversation(id),
    FOREIGN KEY (parent_id) REFERENCES agent_run(id),
    CHECK (status IN ('READY','RUNNING','WAITING','COMPLETED','FAILED','CANCELLED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE agent_artifact (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    run_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    title VARCHAR(160) NOT NULL,
    content MEDIUMTEXT NOT NULL,
    created_at DATETIME(6) NOT NULL,
    FOREIGN KEY (run_id) REFERENCES agent_run(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE agent_message (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    conversation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    sequence BIGINT NOT NULL,
    role VARCHAR(16) NOT NULL,
    text MEDIUMTEXT NOT NULL,
    client_message_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    artifact_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    run_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    created_at DATETIME(6) NOT NULL,
    UNIQUE KEY uq_agent_sequence (conversation_id, sequence),
    UNIQUE KEY uq_agent_resend (conversation_id, client_message_id),
    FOREIGN KEY (conversation_id) REFERENCES agent_conversation(id),
    FOREIGN KEY (run_id) REFERENCES agent_run(id),
    FOREIGN KEY (artifact_id) REFERENCES agent_artifact(id),
    CHECK (role IN ('USER','ASSISTANT','SYSTEM'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE agent_step (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    conversation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    run_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    kind VARCHAR(12) NOT NULL,
    tool VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    arguments MEDIUMTEXT,
    baseline MEDIUMTEXT,
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    approved BOOLEAN,
    decided_at DATETIME(6),
    status VARCHAR(16) NOT NULL,
    attempt_no INT NOT NULL DEFAULT 1,
    lease_until DATETIME(6),
    summary VARCHAR(1000) NOT NULL,
    result MEDIUMTEXT,
    problem_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    job_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    KEY ix_agent_step_run (run_id, status, created_at),
    KEY ix_agent_step_job (job_id, status),
    KEY ix_agent_step_conversation (conversation_id, kind, status, created_at, id),
    FOREIGN KEY (conversation_id) REFERENCES agent_conversation(id),
    FOREIGN KEY (run_id) REFERENCES agent_run(id),
    CHECK (kind IN ('MODEL','TOOL','ALARM')),
    CHECK (attempt_no BETWEEN 1 AND 3),
    CHECK (status IN ('PENDING','READY','RUNNING','WAITING','SUCCEEDED','REJECTED','FAILED','CANCELLED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE agent_memory (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    bot_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    text VARCHAR(1000) NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    updated_at DATETIME(6) NOT NULL,
    KEY ix_agent_memory_bot (bot_id, updated_at, id),
    FOREIGN KEY (bot_id) REFERENCES agent_bot(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE agent_trigger (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    conversation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    bot_version BIGINT NOT NULL,
    kind VARCHAR(32) NOT NULL,
    instruction VARCHAR(1000) NOT NULL,
    due_at DATETIME(6),
    last_fired_at DATETIME(6),
    created_at DATETIME(6) NOT NULL,
    KEY ix_agent_trigger_kind (kind, last_fired_at),
    FOREIGN KEY (conversation_id) REFERENCES agent_conversation(id),
    CHECK ((kind = 'ONCE' AND due_at IS NOT NULL) OR (kind = 'NODE_REGISTERED' AND due_at IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
