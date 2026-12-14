-- Serial pair (keputusan pemilik 2026-12-13; expand-only, idempoten): satu unit boleh punya dua nomor serial setara.
-- `serial_numbers` memuat SEMUA nomor unit (slot 1 = cermin `serials.serial`, slot 2 = nomor ke-2 bila berpasangan);
-- `deleted_at`/`deleted_by` ikut induknya (soft delete). Indeks unik `(serial, deleted_at)` yang menjaga keunikan
-- lintas slot dan lintas unit TIDAK dibuat di sini: `ensureSerialNumbersIndex` memasangnya bersyarat saat start
-- (pola `ensureSerialUniqueIndex`), setelah `backfillSerialNumbers` mengisi slot 1 semua catatan lama.
-- `items.serial_count`: 1 (bawaan) atau 2 (tipe yang dijual berpasangan).
CREATE TABLE IF NOT EXISTS serial_numbers (
  serial_id VARCHAR(100) NOT NULL,
  slot TINYINT NOT NULL,
  serial VARCHAR(64) NOT NULL,
  deleted_at VARCHAR(30) NOT NULL DEFAULT '',
  deleted_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (serial_id, slot),
  KEY serial_numbers_serial (serial)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
ALTER TABLE items ADD COLUMN IF NOT EXISTS serial_count TINYINT NOT NULL DEFAULT 1;
