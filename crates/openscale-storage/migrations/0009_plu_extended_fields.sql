-- Add extended MXBusiness PLU attributes JSON column (barcoding flags, media/logo,
-- pricing modifiers/cost/margin, traceability, weighing/quantity, label messages,
-- nutrition, and promotions).
ALTER TABLE plus ADD COLUMN extended_json TEXT NOT NULL DEFAULT '{}';
