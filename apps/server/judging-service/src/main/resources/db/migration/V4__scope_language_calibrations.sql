-- 旧记录和未传组号的调用使用空字节串，不能用 NULL（会绕过唯一约束）或与合法 UUID 共用哨兵。
ALTER TABLE language_calibration
    ADD COLUMN limit_set_id VARBINARY(16) NOT NULL DEFAULT X'' AFTER problem_id,
    ADD CONSTRAINT ck_calibration_set_id CHECK (OCTET_LENGTH(limit_set_id) IN (0, 16)),
    DROP INDEX uq_calibration_one_valid,
    DROP INDEX uq_calibration_one_valid_base,
    ADD CONSTRAINT uq_calibration_one_valid UNIQUE (problem_id, limit_set_id, language_id, valid_slot),
    ADD CONSTRAINT uq_calibration_one_valid_base UNIQUE (problem_id, limit_set_id, base_valid_slot);
