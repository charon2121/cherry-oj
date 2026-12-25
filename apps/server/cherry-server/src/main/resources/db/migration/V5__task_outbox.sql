CREATE TABLE task_outbox (
    event_id BINARY(16) NOT NULL PRIMARY KEY,
    kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    task_id BINARY(16) NOT NULL,
    attempt_no INT NOT NULL,
    available_at DATETIME(6) NOT NULL,
    published_at DATETIME(6) NULL,
    settled_at DATETIME(6) NULL,
    UNIQUE KEY uq_task_notification (kind, task_id, attempt_no),
    KEY ix_pending_publish (settled_at, published_at, available_at, event_id),
    CONSTRAINT ck_notification_attempt CHECK (
        (kind = 'JUDGE' AND attempt_no BETWEEN 1 AND 3)
        OR (kind = 'AUTHORING' AND attempt_no BETWEEN 1 AND 5)
    )
) ENGINE = InnoDB;
