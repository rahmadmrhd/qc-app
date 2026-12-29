# Progres unduhan pembaruan desktop dan pasang saat jendela ditutup

Keputusan pemilik produk 2026-12-30. Mengubah alur "Unduh dan pasang" (spek desktop §5.5): tombol itu kini hanya mengunduh.

## Perilaku
- **Progres:** dialog "Tentang aplikasi" menampilkan bilah kemajuan (persen dan MB). Dipakai juga oleh layar "Perlu pembaruan" dan unduhan yang dimulai dari dialog OS.
- **Unduh sambil kerja:** dialog boleh ditutup saat mengunduh; indikator kecil di header menampilkan persen, dan "siap dipasang" setelah selesai. Diklik = membuka dialog "Tentang aplikasi".
- **Sesudah terunduh:** tombol "Pasang sekarang" (mulai ulang dan tampil seperti biasa). Ditahan selama ada isian belum tersimpan, inject, atau penulisan berjalan.
- **Pasang saat ditutup (sudah login, jendela biasanya disembunyikan ke tray):** menekan close memasang pembaruan secara senyap, lalu aplikasi jalan lagi **tersembunyi di tray** agar notifikasi tetap masuk. Membuka aplikasi sesudahnya menampilkan jendela seperti biasa.
- Close **tetap hanya menyembunyikan** ke tray bila: inject/apply router berjalan, ada isian belum tersimpan atau penulisan berjalan, atau sesi terminal masih hidup.
- Belum login (tanpa tray): close = keluar, pembaruan terpasang tanpa dijalankan lagi (perilaku `autoInstallOnAppQuit` yang sudah ada).
- Layar "Perlu pembaruan" (versi di bawah `minClient`) tetap: unduh, pasang, mulai ulang otomatis.

## Teknis
- Server tidak mengirim `content-length` (Bun membuangnya pada respons stream; diuji 2026-12-30), jadi `download-progress` electron-updater tak pernah terpancar. Proses utama menghitung progres dari **ukuran berkas sementara** di `<cache updater>/pending/` dibagi ukuran pada manifest rilis bertanda tangan. Server tidak diubah.
- Jembatan v30 (`UI_MIN_BRIDGE_VERSION` tetap 12; jembatan lama memakai alur lama).
- Relaunch tersembunyi: penanda di `userData` ditulis sebelum memasang, dibaca sekali saat mulai, berlaku 15 menit, hanya bila token masih ada dan aplikasi dijalankan installer (argumen `--updated`); aplikasi yang dibuka pengguna selalu tampil. Penanda basi atau rusak diabaikan.
- Penahan saat close dirinci saat implementasi (2026-12-30, menunggu konfirmasi pemilik): selain yang di atas, close juga hanya menyembunyikan bila ada **dialog terbuka** (isian di dalamnya hilang; dialog "Tentang aplikasi" dikecualikan) **adapter jaringan sedang diubah**, atau **sesi Multi berjalan** walau sedang menunggu perangkat. "Pasang sekarang" tidak ditahan dialog maupun sesi terminal.
- Dialog OS "Mulai ulang sekarang" juga ditahan selama ada isian belum tersimpan. Pilihan keduanya kini "Nanti saat ditutup".
- Unduhan gagal: pesan tampil di dialog dan di indikator header; unduhan yang sudah siap sebelumnya ikut hilang (electron-updater mengosongkan `pending`).
