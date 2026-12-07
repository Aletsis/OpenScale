-- OpenScale Schema v11 (0011_operator_key_assignment.sql)
-- Adds optional physical XS keyboard key assignment to branch_operators:
--   key_keyboard_type : NULL (unassigned), 54 (XS 58-key standard), or 55 (XS TK 104-key)
--   key_position      : NULL (unassigned) or 1..=104 (1..=58 for XS standard, 1..=104 for XS TK)

ALTER TABLE branch_operators ADD COLUMN key_keyboard_type INTEGER NULL CHECK (key_keyboard_type IS NULL OR key_keyboard_type IN (54, 55));
ALTER TABLE branch_operators ADD COLUMN key_position INTEGER NULL CHECK (key_position IS NULL OR (key_position >= 1 AND key_position <= 104));
