-- Laporan Rusak banyak unit: tabel induk serial_reports, riwayat LP append-only serial_report_events, serta kolom pendukung pada serial_cases.
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (kolom lama serial_cases tetap terisi dan valid).

CREATE TABLE IF NOT EXISTS serial_reports (
  id VARCHAR(100) NOT NULL,
  number VARCHAR(64) NOT NULL,
  bu_id VARCHAR(100) NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  photo_ids LONGTEXT NOT NULL DEFAULT '[]',
  opened_on VARCHAR(10) NOT NULL DEFAULT '',
  client_id VARCHAR(100) NULL DEFAULT NULL,
  created_at VARCHAR(30) NOT NULL DEFAULT '',
  created_by VARCHAR(255) NOT NULL DEFAULT '',
  updated_at VARCHAR(30) NOT NULL DEFAULT '',
  updated_by VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY serial_reports_number (number),
  UNIQUE KEY serial_reports_client_id (client_id),
  KEY serial_reports_bu_opened (bu_id, opened_on),
  KEY serial_reports_bu_created (bu_id, created_at, number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS serial_report_events (
  id VARCHAR(100) NOT NULL,
  report_id VARCHAR(100) NOT NULL,
  type VARCHAR(32) NOT NULL,
  occurred_on VARCHAR(10) NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  data_json LONGTEXT NOT NULL DEFAULT '{}',
  actor_id VARCHAR(100) NOT NULL DEFAULT '',
  actor_name VARCHAR(255) NOT NULL DEFAULT '',
  actor_team VARCHAR(16) NOT NULL DEFAULT 'qc',
  created_at VARCHAR(30) NOT NULL DEFAULT '',
  client_id VARCHAR(100) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY serial_report_events_client_id (client_id),
  KEY serial_report_events_report (report_id, created_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

ALTER TABLE serial_cases MODIFY COLUMN number VARCHAR(80) NOT NULL;
ALTER TABLE serial_cases ADD COLUMN IF NOT EXISTS report_id VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE serial_cases ADD COLUMN IF NOT EXISTS unit_note TEXT NOT NULL DEFAULT '';
ALTER TABLE serial_cases ADD COLUMN IF NOT EXISTS unit_photo_ids LONGTEXT NOT NULL DEFAULT '[]';
ALTER TABLE serial_cases ADD COLUMN IF NOT EXISTS removed_at VARCHAR(30) NOT NULL DEFAULT '';
ALTER TABLE serial_cases ADD COLUMN IF NOT EXISTS removed_by VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE serial_cases ADD COLUMN IF NOT EXISTS removed_reason VARCHAR(500) NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS serial_cases_report_closed ON serial_cases (report_id, closed_on);
