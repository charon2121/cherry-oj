-- 同一工作的模型步骤可跨进程继续，恢复策略不能只存在单次请求的错误里。
ALTER TABLE agent_run ADD COLUMN authoring_interrupted BOOLEAN NOT NULL DEFAULT FALSE;
