-- OpenScale Schema v7 (0007_operator_security_fields.sql)
-- Adds XS scale operator security & session fields to branch_operators:
--   pin            : 0..=7 ASCII digits (empty = no PIN)
--   security_level : 0..=9 (0 = basic, 9 = supervisor/admin)
--   training_mode  : 0 = Venta normal (default), 1 = Aprendizaje
--   logged_on      : 1 = Entra en sistema (default), 0 = Abandona sistema

ALTER TABLE branch_operators ADD COLUMN pin TEXT NOT NULL DEFAULT '';
ALTER TABLE branch_operators ADD COLUMN security_level INTEGER NOT NULL DEFAULT 0 CHECK (security_level >= 0 AND security_level <= 9);
ALTER TABLE branch_operators ADD COLUMN training_mode INTEGER NOT NULL DEFAULT 0 CHECK (training_mode IN (0, 1));
ALTER TABLE branch_operators ADD COLUMN logged_on INTEGER NOT NULL DEFAULT 1 CHECK (logged_on IN (0, 1));
