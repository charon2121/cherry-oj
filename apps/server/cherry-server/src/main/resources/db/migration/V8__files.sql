-- 对象仅按服务端生成的 id 存取。引用随业务事务切换，上传未完成或已解除引用的对象仍有回收期限。
CREATE TABLE stored_file (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    purpose VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    content_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    size_bytes INT UNSIGNED NOT NULL,
    sha256 BINARY(32) NOT NULL,
    available BOOLEAN NOT NULL DEFAULT FALSE,
    reference_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    created_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6),
    KEY ix_stored_file_expiry (expires_at, id),
    UNIQUE KEY uq_stored_file_reference (purpose, reference_id),
    CHECK (size_bytes > 0),
    CHECK ((reference_id IS NULL AND expires_at IS NOT NULL)
        OR (reference_id IS NOT NULL AND available = TRUE AND expires_at IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
