-- Permintaan akses dari halaman login (spek 2026-12-26 §4). Expand-only, idempoten: image sebelumnya tidak menyentuh
-- tabel ini. `decided_at` = '' selama menunggu, jadi indeks unik (email, decided_at) menahan lebih dari satu permintaan
-- menunggu per email.
CREATE TABLE IF NOT EXISTS access_requests (
  id VARCHAR(100) NOT NULL,
  email VARCHAR(254) NOT NULL,
  status VARCHAR(10) NOT NULL,
  created_at VARCHAR(30) NOT NULL,
  decided_at VARCHAR(30) NOT NULL DEFAULT '',
  decided_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY access_requests_pending (email, decided_at),
  KEY access_requests_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
