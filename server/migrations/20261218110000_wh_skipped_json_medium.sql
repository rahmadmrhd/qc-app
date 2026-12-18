-- Perlebar skipped_json dari TEXT (64 KB) ke MEDIUMTEXT (16 MB) agar daftar baris dilewati dengan pesan gerbang tipe Barang Masuk tidak terpotong atau gagal simpan. Expand-only, idempoten.
ALTER TABLE warehouse_dispatch_chunks MODIFY COLUMN skipped_json MEDIUMTEXT NOT NULL;
