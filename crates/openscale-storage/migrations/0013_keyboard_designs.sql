-- OpenScale Schema v13 (0013_keyboard_designs.sql)
-- Persists keyboard designs per scale family and optional branch, allowing
-- multiple designs to share the same `menu_id` (KID) across branches/scales.

CREATE TABLE IF NOT EXISTS keyboard_designs (
    id              TEXT PRIMARY KEY NOT NULL,
    store_id        TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    family          TEXT NOT NULL DEFAULT 'avery_berkel_xs',
    branch_id       TEXT REFERENCES branches(id) ON DELETE SET NULL,
    menu_id         INTEGER NOT NULL,
    name            TEXT NOT NULL,
    capability_id   TEXT NOT NULL,
    keyboard_type   INTEGER NOT NULL,
    definition_json TEXT NOT NULL,
    raw_xml         TEXT,
    source_scale_id TEXT REFERENCES scales(id) ON DELETE SET NULL,
    sync_version    INTEGER NOT NULL DEFAULT 1,
    updated_at      TEXT NOT NULL,
    deleted_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_keyboard_designs_store_family_branch
    ON keyboard_designs(store_id, family, branch_id);

CREATE INDEX IF NOT EXISTS idx_keyboard_designs_lookup
    ON keyboard_designs(store_id, family, menu_id);
