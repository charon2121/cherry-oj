-- 已有 Bot 保留逐项审批和私有题写入范围。
ALTER TABLE agent_bot
    ADD COLUMN autonomy VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'COPILOT',
    ADD COLUMN problem_scope VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'PRIVATE',
    ADD CONSTRAINT ck_agent_autonomy CHECK (autonomy IN ('ADVISOR', 'COPILOT', 'AUTONOMOUS')),
    ADD CONSTRAINT ck_agent_problem_scope CHECK (problem_scope IN ('PRIVATE', 'ALL'));
