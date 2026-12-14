-- Aturan stiker per tipe item (keputusan pemilik 2026-12-13; expand-only, idempoten).
-- `sticker_types.item_filter`: JSON kanonik `{include:[{field,pattern}],exclude:[...]}`; '' = tanpa batasan.
-- `items.model_compact` dan `items.firmware_compact`: tipe dan kode firmware dalam bentuk rapat (kunci tanpa spasi) agar
-- pola wildcard dapat dicocokkan di SQL (LIKE); diisi saat item ditulis dan oleh pengisi saat server start.
ALTER TABLE sticker_types ADD COLUMN IF NOT EXISTS item_filter TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN IF NOT EXISTS model_compact VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN IF NOT EXISTS firmware_compact VARCHAR(255) NOT NULL DEFAULT '';
