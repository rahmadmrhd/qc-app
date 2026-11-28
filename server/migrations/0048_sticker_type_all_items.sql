-- Jenis stiker aturan BU: berlaku otomatis untuk semua item di BU yang tertaut (expand-only; bawaan 0 menjaga
-- perilaku jenis yang sudah ada: stiker hanya berlaku lewat penanda instruksi item).
ALTER TABLE sticker_types ADD COLUMN IF NOT EXISTS applies_to_all_items TINYINT(1) NOT NULL DEFAULT 0;
