-- 地址与限制组在同一行切换；旧数据及未切换过的题目使用原限制组。
ALTER TABLE problem
    ADD COLUMN limit_set_id BINARY(16) NULL,
    ADD COLUMN limit_write_id BINARY(16) NULL,
    ADD COLUMN limit_write_until DATETIME(6) NULL;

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
