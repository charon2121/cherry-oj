ALTER TABLE outbox_event
    ADD COLUMN lease_token CHAR(36) CHARACTER SET ascii NULL AFTER next_attempt_at,
    ADD COLUMN lease_until DATETIME(6) NULL AFTER lease_token,
    ADD COLUMN dead_lettered BOOLEAN NOT NULL DEFAULT FALSE AFTER published,
    ADD COLUMN last_error VARCHAR(255) NULL AFTER lease_until,
    ADD INDEX outbox_claim (published, dead_lettered, next_attempt_at, lease_until, created_at, event_id);
