-- 一个 Bot 对应一个联系人。清理旧多会话数据，保留独立的 agent_connection。
DELETE FROM task_outbox WHERE kind = 'AGENT';
DELETE FROM agent_step;
DELETE FROM agent_trigger;
DELETE FROM agent_memory;
DELETE FROM agent_message;
DELETE FROM agent_artifact;
UPDATE agent_run SET parent_id = NULL WHERE parent_id IS NOT NULL;
DELETE FROM agent_run;
DELETE FROM agent_conversation;
DELETE FROM agent_bot;

-- 任务只冻结授权和执行设置版本。修改昵称、头像仍受 version 并发保护。
ALTER TABLE agent_bot
    ADD COLUMN avatar_file_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    ADD COLUMN policy_version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE agent_conversation
    DROP COLUMN title,
    ADD COLUMN created_at DATETIME(6) NOT NULL,
    ADD COLUMN read_sequence BIGINT NOT NULL DEFAULT 0,
    ADD UNIQUE KEY uq_agent_contact (bot_id);
ALTER TABLE agent_conversation DROP INDEX ix_agent_conversation_bot;
