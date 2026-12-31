-- 重试复用步骤编号。历史任务只有汇总，无法据此还原各次调用的用量。
CREATE TABLE agent_model_usage (
    step_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    attempt_no INT NOT NULL,
    input_tokens INT NOT NULL,
    output_tokens INT NOT NULL,
    PRIMARY KEY (step_id, attempt_no),
    CHECK (attempt_no BETWEEN 1 AND 3),
    CHECK (input_tokens BETWEEN 0 AND 10000000),
    CHECK (output_tokens BETWEEN 0 AND 10000000),
    FOREIGN KEY (step_id) REFERENCES agent_step(id) ON DELETE CASCADE
) ENGINE=InnoDB;
