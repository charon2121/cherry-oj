-- 验证只能读取数据。每次执行在已有任务中保留不可变的程序、数据指纹和逐组回执。
ALTER TABLE problem_authoring_job
    DROP CHECK ck_authoring_kind,
    ADD CONSTRAINT ck_authoring_kind_v17 CHECK (kind IN ('BUILD', 'PROPOSAL', 'VERIFY')),
    ADD KEY idx_verification_history (problem_id, kind, created_at, id);

CREATE TABLE problem_verification_program (
    problem_id BINARY(16) NOT NULL,
    kind VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version INT NOT NULL,
    source MEDIUMTEXT NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    PRIMARY KEY (problem_id, kind),
    CONSTRAINT fk_verification_problem FOREIGN KEY (problem_id) REFERENCES problem (id) ON DELETE CASCADE,
    CONSTRAINT ck_verification_kind CHECK (kind IN ('INPUT', 'ORACLE', 'CUSTOM')),
    CONSTRAINT ck_verification_source CHECK (OCTET_LENGTH(source) BETWEEN 1 AND 65536 AND version > 0)
) ENGINE = InnoDB;
