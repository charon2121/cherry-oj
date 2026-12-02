ALTER TABLE problem_sample
    ADD COLUMN intentionally_empty BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT ck_problem_sample_intentionally_empty CHECK (
        intentionally_empty = FALSE OR (
            intentionally_empty = TRUE AND LENGTH(input_text) = 0 AND LENGTH(expected_output_text) = 0
        )
    );
