-- Indeks folder Country Lock menurut `path_key` saja: penjaga "tak boleh sekaligus berkas dan folder" mencari lintas area,
-- sedangkan indeks unik yang ada berawalan `area` (spek docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md §5).
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (hanya menambah indeks).

CREATE INDEX IF NOT EXISTS cl_folders_path_key ON cl_folders (path_key);
