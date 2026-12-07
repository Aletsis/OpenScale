-- OpenScale Schema v12 (0012_xti_coexistence.sql)
-- Enables clean XS + XTi coexistence in the same store/branch:
-- 1. `scales.protocol_version` (e.g. "5.1.0.0" vs "5.3.0.0" for XTi MACH vs MODES)
-- 2. `scale_config_profiles.printer_params_json` (XTi LPC/PTR configuration)
-- 3. `stored_texts.category_id` (XTi STTID, default 1)
-- 4. `branch_operators.xti_role_id` (optional XTi ORID override)
-- 5. `barcode_formats` scoped by `family` (`UNIQUE(store_id, family, bid)`)
-- 6. `label_formats` scoped by `family` (`UNIQUE(store_id, family, pfid)`) + `raw_xml`

ALTER TABLE scales ADD COLUMN protocol_version TEXT;

ALTER TABLE scale_config_profiles ADD COLUMN printer_params_json TEXT;

ALTER TABLE stored_texts ADD COLUMN category_id INTEGER NOT NULL DEFAULT 1;

ALTER TABLE branch_operators ADD COLUMN xti_role_id INTEGER;

-- Rebuild `barcode_formats` with `family` column and UNIQUE(store_id, family, bid)
CREATE TABLE barcode_formats_v12 (
    id              TEXT PRIMARY KEY NOT NULL,
    store_id        TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    family          TEXT NOT NULL DEFAULT 'avery_berkel_xs',
    bid             INTEGER NOT NULL,
    name            TEXT NOT NULL,
    definition_json TEXT NOT NULL,
    sync_version    INTEGER NOT NULL DEFAULT 1,
    updated_at      TEXT NOT NULL,
    deleted_at      TEXT,
    UNIQUE(store_id, family, bid)
);

INSERT INTO barcode_formats_v12 (id, store_id, family, bid, name, definition_json, sync_version, updated_at, deleted_at)
SELECT id, store_id, 'avery_berkel_xs', bid, name, definition_json, sync_version, updated_at, deleted_at
FROM barcode_formats;

DROP TABLE barcode_formats;
ALTER TABLE barcode_formats_v12 RENAME TO barcode_formats;
CREATE INDEX IF NOT EXISTS idx_barcode_formats_store_family ON barcode_formats(store_id, family);

-- Rebuild `label_formats` with `family` + `raw_xml` columns and UNIQUE(store_id, family, pfid)
CREATE TABLE label_formats_v12 (
    id               TEXT PRIMARY KEY NOT NULL,
    store_id         TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    family           TEXT NOT NULL DEFAULT 'avery_berkel_xs',
    pfid             INTEGER NOT NULL,
    name             TEXT NOT NULL,
    width_tenths_mm  INTEGER NOT NULL,
    height_tenths_mm INTEGER NOT NULL,
    definition_json  TEXT NOT NULL,
    raw_binary       BLOB,
    raw_xml          TEXT,
    sync_version     INTEGER NOT NULL DEFAULT 1,
    updated_at       TEXT NOT NULL,
    deleted_at       TEXT,
    UNIQUE(store_id, family, pfid)
);

INSERT INTO label_formats_v12 (id, store_id, family, pfid, name, width_tenths_mm, height_tenths_mm, definition_json, raw_binary, raw_xml, sync_version, updated_at, deleted_at)
SELECT id, store_id, 'avery_berkel_xs', pfid, name, width_tenths_mm, height_tenths_mm, definition_json, raw_binary, NULL, sync_version, updated_at, deleted_at
FROM label_formats;

DROP TABLE label_formats;
ALTER TABLE label_formats_v12 RENAME TO label_formats;
CREATE INDEX IF NOT EXISTS idx_label_formats_store_family ON label_formats(store_id, family);
