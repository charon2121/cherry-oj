-- 旧任务继续执行，不从历史消息猜测交付目标或重放操作。
ALTER TABLE agent_run
    ADD COLUMN dialogue BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN input_sequence BIGINT NULL,
    ADD COLUMN workspace JSON NULL,
    ADD COLUMN corrections INT NOT NULL DEFAULT 0,
    ADD COLUMN issue VARCHAR(1000) NULL;

-- 当管理员正在补充要求时，尚未投递的操作和计划一起留在数据库中。
ALTER TABLE agent_step ADD COLUMN held BOOLEAN NOT NULL DEFAULT FALSE;
