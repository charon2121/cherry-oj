-- 旧联系人继续正常接收消息。启停只改变配置版本，保留提醒所绑定的授权版本。
ALTER TABLE agent_bot
    ADD COLUMN enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD CONSTRAINT ck_agent_bot_enabled CHECK (enabled IN (0,1));
