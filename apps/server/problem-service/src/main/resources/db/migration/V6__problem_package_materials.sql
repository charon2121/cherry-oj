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
