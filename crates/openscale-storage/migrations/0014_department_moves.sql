-- OpenScale Schema v14 (0014_department_moves.sql)
-- Remembers departments the user renumbered, and the key every PLU had before, so an old key
-- that comes back in a spreadsheet or from a scale can be recognised.

CREATE TABLE IF NOT EXISTS department_moves (
    id         TEXT PRIMARY KEY NOT NULL,
    store_id   TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    from_did   INTEGER NOT NULL,
    to_did     INTEGER NOT NULL,
    -- 'move' (free destination), 'merge' or 'replace'
    mode       TEXT NOT NULL,
    backup_id  TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_department_moves_store
    ON department_moves(store_id, created_at);

CREATE TABLE IF NOT EXISTS plu_moves (
    move_id         TEXT NOT NULL REFERENCES department_moves(id) ON DELETE CASCADE,
    from_did        INTEGER NOT NULL,
    from_plu_number INTEGER NOT NULL,
    to_did          INTEGER NOT NULL,
    to_plu_number   INTEGER NOT NULL,
    PRIMARY KEY (move_id, from_did, from_plu_number)
);

CREATE INDEX IF NOT EXISTS idx_plu_moves_from
    ON plu_moves(from_did, from_plu_number);
