-- Rotasi tampilan foto instruksi stiker (0, 90, 180, 270 derajat searah jarum jam).
-- EXPAND-ONLY, kompatibel mundur: kolom baru NOT NULL dengan nilai bawaan 0 (tanpa rotasi).
ALTER TABLE item_sticker_photos ADD COLUMN IF NOT EXISTS rotation SMALLINT UNSIGNED NOT NULL DEFAULT 0;
