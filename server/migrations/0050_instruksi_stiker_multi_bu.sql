-- Label BU jamak pada foto instruksi stiker (expand-only; bu_id tetap diisi id pertama untuk kompatibilitas).
ALTER TABLE item_sticker_photos ADD COLUMN IF NOT EXISTS bu_ids TEXT NOT NULL DEFAULT '';
