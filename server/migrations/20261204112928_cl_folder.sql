-- Folder Country Lock tersimpan per area (komputer atau router jump), agar folder kosong ada dan penulisan huruf
-- folder seragam (spek docs/superpowers/specs/2026-12-04-country-lock-profil-folder-design.md §5).
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya (hanya menambah tabel).
-- Tanpa removed_at: folder yang dihapus hilang permanen.
-- Folder untuk berkas lama diisi saat server start (backfillClFolders), bukan oleh migrasi ini.

CREATE TABLE IF NOT EXISTS cl_folders (
  id CHAR(26) NOT NULL,
  area VARCHAR(10) NOT NULL,
  path VARCHAR(200) NOT NULL,
  path_key VARCHAR(200) NOT NULL,
  created_at VARCHAR(30) NOT NULL,
  updated_at VARCHAR(30) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY cl_folders_area_path (area, path_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
