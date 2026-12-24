-- Form QC kustom: definisi form (qc_forms) + versi bidang (qc_form_versions), tautan Tipe (items.qc_form_id), dan hasil pengisian per serial (serial_qc_results).
-- EXPAND-ONLY, idempoten, kompatibel mundur dengan image sebelumnya (hanya tabel dan kolom baru yang nullable/berbawaan).

CREATE TABLE IF NOT EXISTS qc_forms (
  id VARCHAR(100) NOT NULL,
  name VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  current_version_id VARCHAR(100) NOT NULL DEFAULT '',
  created_at VARCHAR(30) NOT NULL DEFAULT '',
  created_by VARCHAR(255) NOT NULL DEFAULT '',
  updated_at VARCHAR(30) NOT NULL DEFAULT '',
  updated_by VARCHAR(255) NOT NULL DEFAULT '',
  deleted_at VARCHAR(30) NOT NULL DEFAULT '',
  deleted_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY qc_forms_name_live (name, deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS qc_form_versions (
  id VARCHAR(100) NOT NULL,
  form_id VARCHAR(100) NOT NULL,
  version INT NOT NULL,
  fields_json LONGTEXT NOT NULL,
  created_at VARCHAR(30) NOT NULL DEFAULT '',
  created_by VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY qc_form_versions_form_version (form_id, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

ALTER TABLE items ADD COLUMN IF NOT EXISTS qc_form_id VARCHAR(100) NULL DEFAULT NULL;
ALTER TABLE items ADD INDEX IF NOT EXISTS items_qc_form (qc_form_id);

CREATE TABLE IF NOT EXISTS serial_qc_results (
  id VARCHAR(100) NOT NULL,
  serial_id VARCHAR(100) NOT NULL,
  event_id VARCHAR(100) NOT NULL DEFAULT '',
  form_id VARCHAR(100) NOT NULL,
  version_id VARCHAR(100) NOT NULL,
  answers_json LONGTEXT NOT NULL,
  verdict VARCHAR(8) NOT NULL,
  fail_note TEXT NOT NULL DEFAULT '',
  public_token CHAR(22) NOT NULL,
  pdf_state VARCHAR(16) NOT NULL DEFAULT 'pending',
  pdf_file_id VARCHAR(100) NOT NULL DEFAULT '',
  pdf_error VARCHAR(255) NOT NULL DEFAULT '',
  revoked_at VARCHAR(30) NOT NULL DEFAULT '',
  created_at VARCHAR(30) NOT NULL DEFAULT '',
  created_by VARCHAR(255) NOT NULL DEFAULT '',
  deleted_at VARCHAR(30) NOT NULL DEFAULT '',
  deleted_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY serial_qc_results_token (public_token),
  KEY serial_qc_results_serial (serial_id, created_at),
  KEY serial_qc_results_form (form_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
