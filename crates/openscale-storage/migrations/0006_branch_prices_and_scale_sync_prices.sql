-- OpenScale Schema v6 (0006_branch_prices_and_scale_sync_prices.sql)
-- 1. Adds per-branch PLU price overrides (`branch_plu_prices`) so branches can have distinct prices
--    while still inheriting Master Catalog prices by default.
-- 2. Adds last-synced price columns to `scale_plu_checksums` so partial price sends and scale drift
--    can be inspected with the actual price currently stored on each scale.

CREATE TABLE IF NOT EXISTS branch_plu_prices (
    branch_id     TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    did           INTEGER NOT NULL,
    plu_number    INTEGER NOT NULL,
    price_1_cents INTEGER NOT NULL,
    price_2_cents INTEGER NOT NULL DEFAULT 0,
    price_3_cents INTEGER NOT NULL DEFAULT 0,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (branch_id, did, plu_number)
);
CREATE INDEX IF NOT EXISTS idx_branch_plu_prices_branch ON branch_plu_prices(branch_id);
CREATE INDEX IF NOT EXISTS idx_branch_plu_prices_key ON branch_plu_prices(did, plu_number);

ALTER TABLE scale_plu_checksums ADD COLUMN synced_price_1_cents INTEGER;
ALTER TABLE scale_plu_checksums ADD COLUMN synced_price_2_cents INTEGER;
ALTER TABLE scale_plu_checksums ADD COLUMN synced_price_3_cents INTEGER;
