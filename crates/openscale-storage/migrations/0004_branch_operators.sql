-- OpenScale Schema v4 (0004_branch_operators.sql)
-- Adds per-branch scale operators (slots 1..99).
-- payroll_number is written to XS scales as the operator name;
-- name is an administrative field stored only in OpenScale.

CREATE TABLE IF NOT EXISTS branch_operators (
    id             TEXT PRIMARY KEY NOT NULL,
    store_id       TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    branch_id      TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    operator_id    INTEGER NOT NULL CHECK (operator_id >= 1 AND operator_id <= 99),
    payroll_number TEXT NOT NULL DEFAULT '',
    name           TEXT NOT NULL DEFAULT '',
    sync_version   INTEGER NOT NULL DEFAULT 1,
    updated_at     TEXT NOT NULL,
    deleted_at     TEXT,
    UNIQUE(branch_id, operator_id)
);

CREATE INDEX IF NOT EXISTS idx_branch_operators_branch
    ON branch_operators(store_id, branch_id, operator_id);
