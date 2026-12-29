-- Logo Business Unit ('' = tanpa logo): berkas milik `qrlogo/shared`, dipakai QR Manual Book dan kop PDF (2026-12-25).
ALTER TABLE business_units ADD COLUMN IF NOT EXISTS logo_file_id VARCHAR(100) NOT NULL DEFAULT '';
