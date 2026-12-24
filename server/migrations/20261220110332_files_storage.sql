-- Driver penyimpanan per berkas: `drive` (Google Drive, bawaan) atau `local` (disk server, `FILES_DIR`); spek penyimpanan berkas lokal 2026-12-20.
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (hanya menambah kolom ber-DEFAULT; image lama tak menulisnya dan semua baris lama = drive).
-- Berkas lokal: `files.drive_id` kosong, lokasi di disk diturunkan dari `id` (blob Country Lock: dari sha256).
ALTER TABLE files ADD COLUMN IF NOT EXISTS storage VARCHAR(8) NOT NULL DEFAULT 'drive';
ALTER TABLE cl_blobs ADD COLUMN IF NOT EXISTS storage VARCHAR(8) NOT NULL DEFAULT 'drive';
