-- Sesi unggah mencatat berkas yang akan diganti dan revisi dasarnya, agar penyelesaian tidak membuat berkas baru di jalur
-- lama setelah pindah/rename dan tidak menimpa revisi yang masuk selagi mengunggah (spek
-- 2026-12-04-country-lock-profil-folder-design.md §7.2).
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (hanya menambah kolom berbawaan). `target_file_id` kosong =
-- sesi untuk berkas baru. Idempoten.
ALTER TABLE cl_uploads ADD COLUMN IF NOT EXISTS target_file_id CHAR(26) NOT NULL DEFAULT '';
ALTER TABLE cl_uploads ADD COLUMN IF NOT EXISTS target_rev INT NOT NULL DEFAULT 0;
