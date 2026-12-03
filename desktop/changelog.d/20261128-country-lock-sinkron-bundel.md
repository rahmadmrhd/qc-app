feat(country-lock): desktop menyinkronkan bundel skrip dan pengaturan dari server
change(country-lock): pemilih folder paket dan config.QC lokal dihapus
change(country-lock): Tipe tanpa "Boleh inject paralel" diproses satu per satu di mode Multi
change(country-lock): memulai inject dikunci selama bundel diunduh, diverifikasi, dan diaktifkan
fix(country-lock): galat berkas lokal saat sinkron bundel tidak lagi disebut gangguan koneksi
change(country-lock): inject Multi yang dibatalkan menahan giliran dan batch baru sampai sesinya benar-benar tertutup
change(country-lock): berkas bundel yang tak terbaca menahan inject, tidak diam-diam memakai bundel sebelumnya
change(country-lock): perangkat yang sesi injectnya belum tertutup tidak di-inject lagi sampai sesinya selesai
fix(country-lock): gagal menulis saat bundel dimuat dilaporkan sebagai galat berkas dengan pesan yang jelas
fix(country-lock): inject tunggal yang ditolak setelah Multi dihentikan kini meminta menunggu sesi tertutup, bukan menghentikan Multi
fix(country-lock): Auto Inject Multi tak lagi mengulang perangkat yang dibatalkan operator, juga setelah tersambung ulang, ganti IP, atau penahan inject lepas
fix(country-lock): Cancel All sesudah Stop Antrean juga membatalkan perangkat yang dijeda, dan panel Multi menjelaskan cara mengulang yang dibatalkan
