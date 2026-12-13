-- Indeks isi revisi Country Lock menurut sha256: unduhan teks bundel terbit dicari menurut isi, bukan jalur berkas
-- (spek 2026-12-04-country-lock-profil-folder-design.md §7.2: bundel terbit tidak berubah setelah pindah/rename).
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (hanya menambah indeks).

CREATE INDEX IF NOT EXISTS cl_revisions_sha ON cl_revisions (sha256);
