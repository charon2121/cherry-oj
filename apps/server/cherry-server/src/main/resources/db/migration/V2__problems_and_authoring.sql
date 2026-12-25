-- 题目没有版本：题面、样例、语言和测试数据地址都直接属于 problem。
-- 测试数据只存地址（协议见 docs/protocols/testdata.md），数据本身与它的指纹、测试点数都在地址下的 testdata.json 里，
-- 数据库不再抄一份，避免两处不一致。
CREATE TABLE problem (
    id                              BINARY(16) NOT NULL,
    slug                            VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    visibility                      VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status                          VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    code_mode                       VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    title                           VARCHAR(512) NOT NULL,
    statement_markdown              MEDIUMTEXT NOT NULL,
    input_description_markdown      MEDIUMTEXT NOT NULL,
    output_description_markdown     MEDIUMTEXT NOT NULL,
    constraints_markdown            MEDIUMTEXT NULL,
    hint_markdown                   MEDIUMTEXT NULL,
    difficulty                      VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    tags_json                       JSON NOT NULL,
    checker_type                    VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    test_data_location              VARCHAR(1024) COLLATE utf8mb4_bin NULL,
    test_data_updated_at            DATETIME(6) NULL,
    -- 公开题切换数据时在同一行切换限制组。写租约保护跨服务调用期间的基线。
    limit_set_id                    BINARY(16) NULL,
    limit_write_id                  BINARY(16) NULL,
    limit_write_until               DATETIME(6) NULL,
    created_by                      BINARY(16) NOT NULL,
    created_at                      DATETIME(6) NOT NULL,
    updated_at                      DATETIME(6) NOT NULL,
    -- 第一次公开的时间。从没公开过的题目不可能有提交，所以只有它们可以被物理删除。
    published_at                    DATETIME(6) NULL,
    -- 乐观锁计数，与题目版本无关。
    row_version                     BIGINT NOT NULL DEFAULT 0,

    PRIMARY KEY (id),
    CONSTRAINT uq_problem_slug UNIQUE (slug),
    KEY idx_problem_listing (visibility, status, updated_at, id),
    CONSTRAINT ck_problem_visibility CHECK (visibility IN ('PRIVATE', 'PUBLIC')),
    CONSTRAINT ck_problem_status CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    CONSTRAINT ck_problem_code_mode CHECK (code_mode IN ('ACM', 'CORE')),
    CONSTRAINT ck_problem_difficulty CHECK (difficulty IN ('UNRATED', 'EASY', 'MEDIUM', 'HARD')),
    CONSTRAINT ck_problem_checker CHECK (checker_type IN ('DEFAULT')),
    CONSTRAINT ck_problem_tags CHECK (JSON_TYPE(tags_json) = 'ARRAY'),
    CONSTRAINT ck_problem_public CHECK (
        visibility <> 'PUBLIC' OR (test_data_location IS NOT NULL AND published_at IS NOT NULL)
    ),
    CONSTRAINT ck_problem_test_data CHECK (
        (test_data_location IS NULL) = (test_data_updated_at IS NULL)
    ),
    CONSTRAINT ck_problem_row_version CHECK (row_version >= 0),
    CONSTRAINT ck_problem_time_order CHECK (
        updated_at >= created_at
        AND (published_at IS NULL OR published_at >= created_at)
    )
) ENGINE = InnoDB;

CREATE TABLE problem_sample (
    id                          BINARY(16) NOT NULL,
    problem_id                  BINARY(16) NOT NULL,
    ordinal                     INT UNSIGNED NOT NULL,
    input_text                  MEDIUMTEXT NOT NULL,
    expected_output_text        MEDIUMTEXT NOT NULL,
    explanation_markdown        MEDIUMTEXT NULL,

    PRIMARY KEY (id),
    CONSTRAINT uq_problem_sample_ordinal UNIQUE (problem_id, ordinal),
    CONSTRAINT fk_problem_sample_problem FOREIGN KEY (problem_id)
        REFERENCES problem (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT ck_problem_sample_ordinal CHECK (ordinal > 0)
) ENGINE = InnoDB;

-- CORE 的用户文件由语言前缀与用户代码拼接。前缀以换行结尾，便于按换行数还原编辑器行号。
CREATE TABLE language (
    language_id             VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    display_name            VARCHAR(64) NOT NULL,
    solution_prefix         MEDIUMTEXT NOT NULL,
    updated_at              DATETIME(6) NOT NULL,

    PRIMARY KEY (language_id),
    CONSTRAINT ck_language_id CHECK (
        REGEXP_LIKE(language_id, '^[a-z][a-z0-9-]{0,31}$', 'c')
    ),
    CONSTRAINT ck_language_prefix CHECK (
        CHAR_LENGTH(solution_prefix) BETWEEN 1 AND 65536 AND RIGHT(solution_prefix, 1) = CHAR(10)
    )
) ENGINE = InnoDB;

INSERT INTO language (language_id, display_name, solution_prefix, updated_at)
VALUES ('cpp', 'C++', CONCAT('#include <bits/stdc++.h>', CHAR(10), 'using namespace std;', CHAR(10)), UTC_TIMESTAMP(6)),
       ('c', 'C', CONCAT('#include <stdio.h>', CHAR(10), '#include <stdlib.h>', CHAR(10),
                         '#include <string.h>', CHAR(10), '#include <math.h>', CHAR(10)), UTC_TIMESTAMP(6)),
       ('pypy', 'Python 3 (PyPy)', CONCAT('import sys', CHAR(10)), UTC_TIMESTAMP(6)),
       ('java', 'Java 21', CONCAT('import java.io.*;', CHAR(10), 'import java.util.*;', CHAR(10),
                                 'import java.math.*;', CHAR(10)), UTC_TIMESTAMP(6));

CREATE TABLE problem_language (
    problem_id              BINARY(16) NOT NULL,
    language_id             VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    display_order           SMALLINT UNSIGNED NOT NULL,
    starter_code            MEDIUMTEXT NOT NULL,
    -- CORE 的驱动代码（完整驱动文件），ACM 为 NULL；修改时间晚于标定时，管理端提示重新标定。
    judge_template          MEDIUMTEXT NULL,
    judge_template_updated_at DATETIME(6) NULL,

    PRIMARY KEY (problem_id, language_id),
    CONSTRAINT uq_problem_language_order UNIQUE (problem_id, display_order),
    CONSTRAINT fk_problem_language_problem FOREIGN KEY (problem_id)
        REFERENCES problem (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_problem_language_language FOREIGN KEY (language_id)
        REFERENCES language (language_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT ck_problem_language_id CHECK (
        REGEXP_LIKE(language_id, '^[a-z][a-z0-9-]{0,31}$', 'c')
    ),
    CONSTRAINT ck_problem_language_template CHECK (
        (judge_template IS NULL) = (judge_template_updated_at IS NULL)
    )
) ENGINE = InnoDB;

CREATE TABLE problem_audit_event (
    id                      BINARY(16) NOT NULL,
    problem_id              BINARY(16) NOT NULL,
    actor_user_id           BINARY(16) NOT NULL,
    action                  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    trace_id                VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
    detail_json             JSON NULL,
    created_at              DATETIME(6) NOT NULL,

    PRIMARY KEY (id),
    KEY idx_problem_audit_problem_created (problem_id, created_at, id),
    KEY idx_problem_audit_actor_created (actor_user_id, created_at, id),
    CONSTRAINT fk_problem_audit_problem FOREIGN KEY (problem_id)
        REFERENCES problem (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT ck_problem_audit_detail CHECK (
        detail_json IS NULL OR JSON_TYPE(detail_json) = 'OBJECT'
    )
) ENGINE = InnoDB;

-- 只为曾公开过的题目保留旧地址索引。仍须读取并核对目录中的 testdata.json。
CREATE TABLE problem_retired_test_data (
    problem_id BINARY(16) NOT NULL,
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    location VARCHAR(1024) COLLATE utf8mb4_bin NOT NULL,
    limit_set_id BINARY(16) NULL,
    retired_at DATETIME(6) NOT NULL,
    PRIMARY KEY (problem_id, digest),
    KEY idx_retired_test_data_age (retired_at),
    KEY idx_retired_test_data_location (location(255)),
    CONSTRAINT fk_retired_test_data_problem FOREIGN KEY (problem_id) REFERENCES problem (id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE problem_authoring_job (
    id BINARY(16) NOT NULL PRIMARY KEY,
    problem_id BINARY(16) NOT NULL,
    request_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    snapshot_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    row_version BIGINT NOT NULL,
    kind VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    stage VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    attempt INT NOT NULL,
    input_json JSON NOT NULL,
    result_json JSON NULL,
    error_code VARCHAR(40) NULL,
    report MEDIUMTEXT NULL,
    archive MEDIUMBLOB NULL,
    applied_json JSON NULL,
    applied_at DATETIME(6) NULL,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    CONSTRAINT fk_authoring_problem FOREIGN KEY (problem_id) REFERENCES problem (id) ON DELETE CASCADE,
    CONSTRAINT uq_authoring_request UNIQUE (problem_id, request_digest),
    CONSTRAINT ck_authoring_kind CHECK (kind IN ('BUILD', 'PROPOSAL')),
    CONSTRAINT ck_authoring_status CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
    CONSTRAINT ck_authoring_attempt CHECK (attempt BETWEEN 1 AND 5),
    KEY idx_authoring_listing (problem_id, created_at, id),
    KEY idx_authoring_queue (status, updated_at, id)
) ENGINE = InnoDB;

-- 单行租约序列化并发认领。尝试号隔离取消、重试之后才到达的进度和结果。
CREATE TABLE problem_authoring_queue (
    id INT NOT NULL PRIMARY KEY,
    job_id BINARY(16) NULL,
    attempt INT NULL,
    lease_until DATETIME(6) NULL,
    CONSTRAINT ck_authoring_queue_owner CHECK (
        (job_id IS NULL AND attempt IS NULL AND lease_until IS NULL)
        OR (job_id IS NOT NULL AND attempt IS NOT NULL AND lease_until IS NOT NULL)
    )
) ENGINE = InnoDB;
INSERT INTO problem_authoring_queue (id) VALUES (1);

-- 私有出题材料随题目销毁。当前开放语言的起始代码和驱动仍以 problem_language 为准。
CREATE TABLE problem_package_material (
    problem_id BINARY(16) NOT NULL PRIMARY KEY,
    authoring_json JSON NULL,
    limit_hints_json JSON NOT NULL,
    CONSTRAINT fk_package_material_problem FOREIGN KEY (problem_id) REFERENCES problem (id) ON DELETE CASCADE
) ENGINE = InnoDB;

CREATE TABLE problem_package_language (
    problem_id BINARY(16) NOT NULL,
    language_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    package_order INT UNSIGNED NOT NULL,
    reference_source MEDIUMTEXT NULL,
    inactive_starter MEDIUMTEXT NULL,
    inactive_template MEDIUMTEXT NULL,
    PRIMARY KEY (problem_id, language_id),
    CONSTRAINT fk_package_language_problem FOREIGN KEY (problem_id) REFERENCES problem (id) ON DELETE CASCADE,
    CONSTRAINT fk_package_language_catalog FOREIGN KEY (language_id) REFERENCES language (language_id)
) ENGINE = InnoDB;

-- 行在创建题目的同一事务内认领。即使题目后来改名或删除，重试也不会再次创建题目。
CREATE TABLE problem_package_import (
    actor_id BINARY(16) NOT NULL,
    idempotency_key BINARY(16) NOT NULL,
    request_digest BINARY(32) NOT NULL,
    problem_id BINARY(16) NOT NULL,
    result_slug VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (actor_id, idempotency_key)
) ENGINE = InnoDB;
