-- 清除连接时仅保留版本，避免旧页面重新写入已经移除的密钥。
CREATE TABLE agent_connection (
    owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    base_url VARCHAR(1024) CHARACTER SET ascii COLLATE ascii_bin,
    model VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin,
    encrypted_key VARBINARY(4125),
    version BIGINT NOT NULL DEFAULT 0,
    updated_at DATETIME(6) NOT NULL,
    CHECK (version >= 0),
    CHECK ((base_url IS NULL AND model IS NULL AND encrypted_key IS NULL)
        OR (base_url IS NOT NULL AND model IS NOT NULL AND encrypted_key IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
