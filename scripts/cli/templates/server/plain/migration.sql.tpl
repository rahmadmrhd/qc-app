-- Tabel {{pluralSnake}} (modul {{nounCap}}, kerangka dari `bun run qc make:module`).
-- EXPAND-ONLY: hanya tabel baru, idempoten (IF NOT EXISTS), tanpa DROP/RENAME. Waktu = teks ISO UTC.
CREATE TABLE IF NOT EXISTS {{pluralSnake}} (
  id CHAR(26) NOT NULL,
  name VARCHAR(120) NOT NULL,
  `key` VARCHAR(255) NOT NULL,
@@loc:   location_id VARCHAR(100) NOT NULL,
  created_at VARCHAR(30) NOT NULL,
  updated_at VARCHAR(30) NOT NULL,
  updated_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
@@loc:   KEY {{pluralSnake}}_location (location_id),
  UNIQUE KEY {{pluralSnake}}_key (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
