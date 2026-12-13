-- Identitas berkas pada foto berkas bundel Country Lock, agar daftar kerja router di Terbitkan dan Aktifkan ulang
-- membedakan pindah/ganti nama dari hapus dan tambah (spek docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md §6.1).
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (kolom ber-DEFAULT; kosong = identitas tak diketahui).
-- Baris bundel lama diisi saat server start (backfillBundleFileIds), bukan oleh migrasi ini.

ALTER TABLE cl_bundle_files ADD COLUMN IF NOT EXISTS file_id CHAR(26) NOT NULL DEFAULT '';
