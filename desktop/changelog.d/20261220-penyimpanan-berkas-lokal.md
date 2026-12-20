change(web): gambar kecil (thumbnail pustaka, galeri, lampiran) dimuat dalam ukuran sesuai permintaan sehingga tampil lebih cepat dan hemat data
change(sticker): thumbnail Pustaka Gambar stiker tidak lagi dibuat di klien; diambil dari server menurut ukuran
feat(serial): serialProofs.get menerima ?size= untuk foto bukti selesai; galeri dan draf memakai thumbnail
change(web): logo QR dan gambar sisip Markdown memakai files.get?size= (bukan berkas asli)
change(files): unggahan gambar yang header dimensinya tidak terbaca ditolak (sebelumnya memakai klaim klien)
change(files): penyapu berkas asli yatim di disk (tanpa baris files, lebih tua dari 24 jam)
