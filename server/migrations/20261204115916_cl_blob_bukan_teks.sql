-- Penanda biner Country Lock yang isinya sudah diperiksa dan terbukti bukan teks, agar pengubah biner menjadi teks tidak
-- membaca ulang Google Drive terus-menerus (spek docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md §7.6).
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (kolom ber-DEFAULT; 0 = belum terbukti bukan teks).

ALTER TABLE cl_blobs ADD COLUMN IF NOT EXISTS not_text TINYINT NOT NULL DEFAULT 0;
