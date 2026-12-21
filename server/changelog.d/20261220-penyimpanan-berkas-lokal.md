feat(files): berkas dapat disimpan di disk server (FILES_STORAGE_DEFAULT=local) lewat FileStore dengan driver lokal dan Drive, dipilih per berkas lewat kolom storage
feat(files): files.get menerima ?size=thumb|<lebar> untuk gambar (WebP hasil sharp, dibuat malas dan disimpan di disk)
feat(files): penyapu unggahan yatim 7 hari, hasil resize yatim, dan berkas sementara; peringatan surel bila sisa disk berkas menipis
feat(files): skrip migrate-files-to-local memindahkan berkas dan blob Country Lock dari Drive ke disk server (dry-run bawaan)
feat(countrylock): blob bundel Country Lock memakai FileStore dan penyapu blob lokal yatim
change(sticker): thumbnail pustaka gambar dari files.get?size=thumb; rute stickerGuides.thumbnail dipensiunkan (deprecated)
feat(serial): serialProofs.get menerima ?size= untuk foto bukti selesai; galeri dan draf memakai thumbnail
change(web): logo QR dan gambar sisip Markdown memakai files.get?size= (bukan berkas asli)
change(files): unggahan gambar yang header dimensinya tidak terbaca ditolak (sebelumnya memakai klaim klien)
change(files): penyapu berkas asli yatim di disk (tanpa baris files, lebih tua dari 24 jam)
chore(deploy): batas memori qc-app diatur lewat QC_APP_MEM_LIMIT di .env (bawaan 256m)
