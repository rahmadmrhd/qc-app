feat(serial): scan, Isi Form QC, dan Verifikasi Tipe berform kini satu dialog tanpa tutup-buka dan tanpa jeda kosong
fix(serial): peringatan tipe Barang Masuk tampil sebagai toast di scanner, Catat Serial, dan Catat Riwayat Gudang, bukan blok inline
fix(serial): toast simpan tidak lagi menyatakan berhasil bila ada baris gagal, ditolak, duplikat, atau dilewati (error bila semua gagal, peringatan bila sebagian)
fix(serialwh): toast simpan Catat Riwayat Gudang memberi error bila semua serial dilewati
fix(web): badge pesan panjang di tabel draft, kartu draft, dan tabel Riwayat Gudang dibatasi dua baris dengan isi penuh lewat tooltip
