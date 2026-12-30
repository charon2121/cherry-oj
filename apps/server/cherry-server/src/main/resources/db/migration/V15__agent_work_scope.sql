-- 发布范围与任务绑定。模型进展和重新投递都不能解除；已有任务沿用原授权。
ALTER TABLE agent_run
    ADD COLUMN publish_only BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN revised_at DATETIME(6) NULL;
