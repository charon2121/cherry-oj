-- 只索引未结束的等待。参数、截止时间和授权版本随原步骤、工作区一同落库。
CREATE TABLE agent_condition_wait (
    step_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    language_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin,
    job_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    INDEX idx_wait_language (language_id),
    INDEX idx_wait_job (job_id),
    CHECK ((language_id IS NULL) <> (job_id IS NULL)),
    FOREIGN KEY (step_id) REFERENCES agent_step(id) ON DELETE CASCADE
) ENGINE=InnoDB;
