-- Bentuk rapat nama merk menurut aturan kunci TIPE (`+` dan titik antar angka dipertahankan), untuk medan "Merk + Tipe"
-- pada aturan stiker per tipe (expand-only, idempoten). Diisi saat merk ditulis dan oleh pengisi saat server start.
ALTER TABLE brands ADD COLUMN IF NOT EXISTS model_compact VARCHAR(255) NOT NULL DEFAULT '';
