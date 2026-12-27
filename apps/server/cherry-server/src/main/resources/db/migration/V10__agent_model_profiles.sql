-- 目录版本属于管理员，删除最后一个模型也不能让旧页面重放保存请求。
CREATE TABLE agent_model_profile (
    owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(60) NOT NULL,
    base_url VARCHAR(1024) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    model VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    encrypted_key VARBINARY(4125) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (owner_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 旧密文绑定管理员与规范化后的地址。两者原样保留，升级时不需要主密钥。
INSERT INTO agent_model_profile(owner_id,id,name,base_url,model,encrypted_key,created_at)
    SELECT owner_id,UUID(),LEFT(model,60),base_url,model,encrypted_key,updated_at
    FROM agent_connection WHERE encrypted_key IS NOT NULL;

ALTER TABLE agent_connection
    ADD COLUMN default_connection_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin;
UPDATE agent_connection c JOIN agent_model_profile p ON p.owner_id=c.owner_id
    SET c.default_connection_id=p.id;
ALTER TABLE agent_connection
    DROP CHECK agent_connection_chk_2,
    DROP COLUMN base_url,
    DROP COLUMN model,
    DROP COLUMN encrypted_key,
    ADD CONSTRAINT fk_agent_default_model FOREIGN KEY (owner_id, default_connection_id)
        REFERENCES agent_model_profile(owner_id, id);

-- 既有 Bot 继续跟随本人的默认模型。固定连接必须属于同一位管理员。
ALTER TABLE agent_bot
    ADD COLUMN connection_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    ADD CONSTRAINT fk_agent_bot_model FOREIGN KEY (owner_id, connection_id)
        REFERENCES agent_model_profile(owner_id, id);
