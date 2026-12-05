-- OpenScale Sync Outbox Enhancements (0005_sync_outbox.sql)
-- Adds error classification and retry tracking to sync_job_items for persistent outbox & auto-retry on reconnect.

ALTER TABLE sync_job_items ADD COLUMN error_kind TEXT;
ALTER TABLE sync_job_items ADD COLUMN retryable INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_job_items ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_sync_job_items_scale_status
    ON sync_job_items(scale_id, status, retryable);

CREATE INDEX IF NOT EXISTS idx_sync_job_items_scale_entity
    ON sync_job_items(scale_id, entity_type, entity_key);

CREATE INDEX IF NOT EXISTS idx_sync_jobs_store_created
    ON sync_jobs(store_id, created_at DESC);
