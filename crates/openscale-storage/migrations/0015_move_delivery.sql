-- OpenScale Schema v15 (0015_move_delivery.sql)
-- Work each scale still has to do after a department move, and departments the user chose to keep
-- out of a scale family that does not accept their number.

CREATE TABLE IF NOT EXISTS scale_move_tasks (
    id            TEXT PRIMARY KEY NOT NULL,
    move_id       TEXT NOT NULL REFERENCES department_moves(id) ON DELETE CASCADE,
    scale_id      TEXT NOT NULL REFERENCES scales(id) ON DELETE CASCADE,
    -- Order within the scale
    seq           INTEGER NOT NULL,
    -- 'department', 'upsert_plu', 'default_department' or 'delete_plu'
    action        TEXT NOT NULL,
    -- Department or PLU to write or delete. For 'default_department', the number to assign once known.
    did           INTEGER,
    plu_number    INTEGER,
    -- Task that must finish first, so a PLU is never removed before its new copy exists
    depends_on    TEXT,
    -- 'pending', 'rejected' (needs the user) or 'done'
    status        TEXT NOT NULL DEFAULT 'pending',
    error_message TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scale_move_tasks_scale
    ON scale_move_tasks(scale_id, status);

CREATE INDEX IF NOT EXISTS idx_scale_move_tasks_move
    ON scale_move_tasks(move_id);

CREATE TABLE IF NOT EXISTS department_family_exclusions (
    store_id   TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    family     TEXT NOT NULL,
    did        INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (store_id, family, did)
);

-- Queued writes that only made sense while department 0 was renumbered in flight for XTi: that
-- department itself, and the keys it was sent under. The next sync works out what is still missing.
UPDATE sync_job_items
SET status = 'dismissed', retryable = 0
WHERE entity_type = 'plu'
  AND action IN ('upsert', 'price_change')
  AND status IN ('pending', 'failed_retryable', 'rejected')
  AND scale_id IN (SELECT id FROM scales WHERE family = 'avery_berkel_xti')
  AND (
      entity_key LIKE '0:%'
      OR NOT EXISTS (
          SELECT 1 FROM plus
          WHERE plus.deleted_at IS NULL
            AND plus.did || ':' || plus.plu_number = sync_job_items.entity_key
      )
  );
