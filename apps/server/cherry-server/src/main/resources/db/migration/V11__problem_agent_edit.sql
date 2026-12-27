-- 仅保存一次公开题面操作实际改动的字段，供原管理员在题面未再修改时撤销。
-- 助手模块与题目模块各自写入，跨模块只传操作标识，不建立跨模块外键。
CREATE TABLE problem_agent_edit (
    action_id BINARY(16) NOT NULL PRIMARY KEY,
    problem_id BINARY(16) NOT NULL,
    owner_id BINARY(16) NOT NULL,
    bot_id BINARY(16) NOT NULL,
    run_id BINARY(16) NOT NULL,
    before_version BIGINT NOT NULL,
    after_version BIGINT NOT NULL,
    before_json JSON NOT NULL,
    after_json JSON NOT NULL,
    created_at DATETIME(6) NOT NULL,
    reverted_at DATETIME(6),
    CONSTRAINT fk_agent_edit_problem FOREIGN KEY (problem_id) REFERENCES problem (id) ON DELETE CASCADE,
    CONSTRAINT ck_agent_edit_version CHECK (before_version >= 0 AND after_version = before_version + 1),
    CONSTRAINT ck_agent_edit_patch CHECK (
        JSON_TYPE(before_json) = 'OBJECT' AND JSON_TYPE(after_json) = 'OBJECT'
        AND JSON_LENGTH(before_json) > 0 AND JSON_LENGTH(before_json) = JSON_LENGTH(after_json)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
