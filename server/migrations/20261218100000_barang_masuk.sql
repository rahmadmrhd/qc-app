-- Barang Masuk (gerbang tipe Serial Number; spek 2026-12-18). Expand-only, idempoten; image lama mengabaikan tabel baru.
CREATE TABLE IF NOT EXISTS arrival_entries (
  id VARCHAR(100) NOT NULL,
  number VARCHAR(40) NOT NULL DEFAULT '',
  status VARCHAR(10) NOT NULL DEFAULT 'draft',
  import_client_id VARCHAR(40) NOT NULL,
  arrived_on CHAR(10) NOT NULL,
  po_number VARCHAR(100) NOT NULL DEFAULT '',
  brand_id VARCHAR(100) NOT NULL,
  bu_id VARCHAR(100) NOT NULL,
  note TEXT NOT NULL,
  file_name VARCHAR(255) NOT NULL DEFAULT '',
  row_count INT NOT NULL DEFAULT 0,
  created_at VARCHAR(30) NOT NULL,
  created_by VARCHAR(254) NOT NULL,
  updated_at VARCHAR(30) NOT NULL,
  updated_by VARCHAR(254) NOT NULL,
  deleted_at VARCHAR(30) NOT NULL DEFAULT '',
  deleted_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY arrival_entries_import_live (import_client_id, deleted_at),
  KEY arrival_entries_number (number),
  KEY arrival_entries_bu (bu_id, arrived_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS arrival_rows (
  id VARCHAR(100) NOT NULL,
  entry_id VARCHAR(100) NOT NULL,
  serial VARCHAR(64) NOT NULL,
  sku VARCHAR(100) NOT NULL,
  item_id VARCHAR(100) NOT NULL,
  carton_id VARCHAR(64) NOT NULL DEFAULT '',
  seq INT NOT NULL,
  chunk_index INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY arrival_rows_serial (serial),
  UNIQUE KEY arrival_rows_entry_serial (entry_id, serial),
  KEY arrival_rows_entry_item (entry_id, item_id, seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS arrival_sku_map (
  brand_id VARCHAR(100) NOT NULL,
  sku_key VARCHAR(100) NOT NULL,
  item_id VARCHAR(100) NOT NULL,
  created_at VARCHAR(30) NOT NULL,
  created_by VARCHAR(254) NOT NULL,
  PRIMARY KEY (brand_id, sku_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
