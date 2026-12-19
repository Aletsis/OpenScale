-- OpenScale Schema v16 (0016_scale_department_review.sql)
-- Scales added or pointed at another device whose departments have not been compared with the
-- catalog yet. They receive nothing until the user resolves what clashes.

CREATE TABLE IF NOT EXISTS scale_department_reviews (
    scale_id   TEXT PRIMARY KEY NOT NULL REFERENCES scales(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);
