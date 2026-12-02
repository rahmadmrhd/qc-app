-- Country Lock Fase 1b (spek bundel §9 butir 10-16): firmware dikenali lewat id Merk, paralel melekat pada Tipe.
-- `cl_firmwares.brand` (ENUM 'mikrotik'|'ubiquiti') dilebarkan menjadi teks 100 karakter yang menyimpan `brands.id`;
-- nilai lama diisi ulang ke id Merk saat start server (`backfillFirmwareBrands`), bukan di migrasi ini (DML tidak
-- diizinkan di migrasi). Indeks unik `cl_firmwares_code_live (brand, code, removed_at)` tetap dipakai: kini unik per Merk.
-- `items.parallel_inject` = satu centang paralel per Tipe (dipakai bundel/katalog di tahap berikutnya). Expand-only, idempoten.
ALTER TABLE cl_firmwares MODIFY brand VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN IF NOT EXISTS parallel_inject TINYINT(1) NOT NULL DEFAULT 0;
