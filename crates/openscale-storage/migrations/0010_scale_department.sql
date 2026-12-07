-- OpenScale Schema v10 (0010_scale_department.sql)
-- Links scales to catalog departments so scales can be grouped by department
-- and inherit department-level configuration templates.

ALTER TABLE scales ADD COLUMN department_id TEXT REFERENCES departments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_scales_department ON scales(department_id);
