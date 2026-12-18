feat(countrylock): katalog offline kini menyinkronkan definisi Form QC aktif untuk pencatatan Serial Number tanpa jaringan
feat(serial): dialog Catat Serial Number di desktop mendukung pengisian Form QC offline dan menaikkan batas draf lokal ke 32 MiB
fix(desktop): dialog Form QC tetap terbuka saat jaringan putus tanpa menunggu pencarian serial di server
feat(qcform): tambah hapus dan pulihkan massal di daftar Form QC serta tombol Cetak, BU, dan lokasi di halaman publik
fix(serial): pecah batch simpan menurut ukuran JSON UTF-8, jaga definisi form saat cek ulang, dan batasi ubah tautan Form QC di Item
feat(desktop): katalog offline membawa proofRequired/proofMin per Tipe untuk penegakan wajib foto saat offline dan menaikkan batas qcForms ke 5000
feat(serial): wajibkan Form QC saat cek ulang massal di detail Laporan serta tambah lencana, filter, dan peringatan "Butuh form QC" untuk serial Gudang
fix(serial): alihkan cek ulang gagal ke dialog laporan wajib dengan retry idempoten, muat Form QC Tipe nonaktif, buka PDF selama pdfAvailable, dan jadikan Lolos bawaan
fix(serial): tambah langkah foto cek ulang massal, bekukan form di dialog laporan, simpan lokasi/stiker pada Tidak lolos, isolasi baris lintas BU, dan segarkan clientId saat baris diubah
fix(serial): jadikan foto unit tanpa form opsional di cek ulang massal, kunci isian pasca galat tak pasti, teruskan testDate gagal, dan isolasi galat retry
