-- Tabel {{pluralSnake}} (modul {{nounCap}}, kerangka dari `bun run qc make:module`, dengan soft delete).
-- EXPAND-ONLY: hanya tabel baru, idempoten (IF NOT EXISTS), tanpa DROP/RENAME. Waktu = teks ISO UTC.
-- `deleted_at` = '' selama hidup (BUKAN NULL: NULL tidak dijaga indeks unik); keunikan nama hanya di antara baris hidup
-- lewat indeks `{{pluralSnake}}_key_live` (key + deleted_at). Tabel ini juga wajib terdaftar di SOFT_DELETE_TABLES
-- (server/src/core/soft-delete.ts); generator sudah menyisipkannya.
CREATE TABLE IF NOT EXISTS {{pluralSnake}} (
  id CHAR(26) NOT NULL,
  name VARCHAR(120) NOT NULL,
  `key` VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at VARCHAR(30) NOT NULL,
  updated_at VARCHAR(30) NOT NULL,
  updated_by VARCHAR(254) NOT NULL DEFAULT '',
  deleted_at VARCHAR(30) NOT NULL DEFAULT '',
  deleted_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY {{pluralSnake}}_key_live (`key`, deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
