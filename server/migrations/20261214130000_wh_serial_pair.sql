-- Serial pair di Keluar Gudang (keputusan pemilik 2026-12-13; expand-only, idempoten): satu baris pengeluaran = satu unit.
-- `serial` tetap nomor ke-1 unit; `serial2` memuat nomor ke-2 unit berpasangan (kosong bila unit bernomor satu).
ALTER TABLE warehouse_dispatch_serials ADD COLUMN IF NOT EXISTS serial2 VARCHAR(64) NOT NULL DEFAULT '';
