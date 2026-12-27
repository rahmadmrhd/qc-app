-- Barang Masuk tampilan Tipe-dahulu dan filter Tipe (spek 2026-12-26 §9). Expand-only, idempoten.
CREATE INDEX IF NOT EXISTS arrival_rows_item_entry ON arrival_rows (item_id, entry_id);
