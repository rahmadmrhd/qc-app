# Progres unduhan pembaruan desktop dan pasang saat jendela ditutup

Keputusan pemilik produk 2026-12-30. Mengubah alur "Unduh dan pasang" (spek desktop §5.5): tombol itu kini hanya mengunduh.

## Perilaku
- **Progres:** dialog "Tentang aplikasi" menampilkan bilah kemajuan (persen dan MB). Dipakai juga oleh layar "Perlu pembaruan" dan unduhan yang dimulai dari dialog OS.
- **Unduh sambil kerja:** dialog boleh ditutup saat mengunduh; indikator kecil di header menampilkan persen, dan "siap dipasang" setelah selesai. Diklik = membuka dialog "Tentang aplikasi".
- **Sesudah terunduh:** tombol "Pasang sekarang" (mulai ulang dan tampil seperti biasa). Ditahan selama ada inject, Multi, Auto Inject, penerapan router, ubah adapter jaringan, atau isian/penulisan; pesannya menyebut kegiatan itu. Sesi terminal tidak menahannya (tombol yang sengaja ditekan).
- Belum login (tanpa tray): close = keluar (dengan konfirmasi bila ada kegiatan), pembaruan terpasang tanpa dijalankan lagi (perilaku `autoInstallOnAppQuit` yang sudah ada).
- Layar "Perlu pembaruan" (versi di bawah `minClient`): unduh, lalu pasang dan mulai ulang otomatis. Selama ada kegiatan, **tidak mulai ulang**: menunggu sampai semuanya selesai, baru memasang.

## Menutup jendela (keputusan pemilik 2026-12-30)
Menutup jendela diperlakukan seperti menghentikan aplikasi, ada pembaruan atau tidak.

- **Kegiatan:** inject Tunggal; sesi Multi (juga yang sedang menunggu perangkat); Auto Inject Tunggal menyala; ubah adapter jaringan; penerapan/sinkron router; dialog terbuka (selain "Tentang aplikasi"); isian belum tersimpan; penulisan berjalan; terminal tersambung. Dialog sinkron router tidak dihitung sebagai dialog terbuka hanya saat menerapkan atau sesudah sukses; tahap Tinjau dan hasil gagal (sebagian atau galat) tetap dihitung agar pesan galat dan lokasi cadangan tidak hilang.
- **Tanpa kegiatan:** perilaku biasa tanpa pertanyaan (sembunyi ke tray; bila pembaruan siap: pasang senyap lalu jalan lagi tersembunyi di tray).
- **Ada kegiatan:** dialog bawaan OS (tetap jalan walau tampilan macet):
  - **Selesaikan dulu:** jendela tetap ada. Bila yang berjalan selesai sendiri (inject Tunggal, adapter, router, penulisan), close dilanjutkan otomatis sesudah tenang 1,5 detik. Selain itu jendela dibiarkan terbuka; pengguna menyelesaikan sendiri lalu menutup lagi.
  - **Batal:** tidak jadi menutup.
  - **Hentikan:** tampilan dimuat ulang (Auto Inject, isian, dan dialog hilang), inject dibatalkan, Multi dihentikan, terminal ditutup, lalu close dilanjutkan. Selama itu tampilan menulis "Sedang menghentikan…" dan Auto Inject Tunggal dimatikan (tetap mati bila penutupan batal). Bila 40 detik belum berhenti, atau ada kegiatan baru (inject, Multi, penerapan router, ubah adapter, terminal) sesudah menunggu, jendela tidak ditutup dan diberi tahu. Batas waktu dan kegiatan baru yang muncul sebelum muat ulang tidak memuat ulang tampilan; kegiatan baru yang muncul SELAMA muat ulang membatalkan penutupan, tetapi tampilan sudah telanjur dimuat ulang. Tidak ditawarkan selama ubah adapter atau penerapan router.
- **Sejak Country Lock berjalan di halaman lain (2026-12-30, `2026-12-30-country-lock-latar-design.md`):** laporan inject, Auto Inject, dan unggahan foto draft datang dari runtime di root, jadi berlaku di halaman mana pun. Inject Tunggal yang dihentikan "Hentikan" sesudah baris skrip pertama terkirim (serialnya sudah diketahui) tetap dicatat "perlu dicek ulang" sesudah muat ulang lewat peristiwa jembatan v31.
- **Muat ulang lain:** selama ada isian belum disimpan atau penulisan berjalan (mis. unggahan foto), F5/Ctrl+R, klik notifikasi Windows, dan tautan `qc://country-lock` dari instans kedua tidak memuat ulang halaman (jendela hanya difokuskan). "Hentikan", pemulihan UI, dan serah-terima akun dari peramban tidak ditahan; serah-terima masih dapat membuang unggahan yang belum selesai (batas diketahui). Auto Inject Tunggal tidak menahan klik notifikasi atau login, hanya muat ulang UI otomatis; sesudah muat ulang operator diberi tahu lewat toast (keputusan pemilik produk 2026-12-30, `2026-12-30-country-lock-latar-design.md`).
- **Keluar dari menu tray** memakai aturan yang sama (akhirnya keluar, bukan sembunyi). Mematikan Windows tidak ditahan.

## Teknis
- Server tidak mengirim `content-length` (Bun membuangnya pada respons stream; diuji 2026-12-30), jadi `download-progress` electron-updater tak pernah terpancar. Proses utama menghitung progres dari **ukuran berkas sementara** di `<cache updater>/pending/` dibagi ukuran pada manifest rilis bertanda tangan. Server tidak diubah.
- Jembatan v30 (`UI_MIN_BRIDGE_VERSION` tetap 12; jembatan lama memakai alur lama).
- Relaunch tersembunyi: penanda di `userData` ditulis sebelum memasang, dibaca sekali saat mulai, berlaku 15 menit, hanya bila token masih ada dan aplikasi dijalankan installer (argumen `--updated`); aplikasi yang dibuka pengguna selalu tampil. Penanda basi atau rusak diabaikan.
- Satu sumber kegiatan di proses utama (`desktop/src/main/close-guard.ts`) untuk tutup jendela, keluar, "Pasang sekarang", dialog OS, dan layar "Perlu pembaruan". Renderer melaporkan `{unsaved, writing, dialog, autoInject}`; penahan muat ulang UI (terminal, batch Multi) bukan penulisan.
- Dialog OS "Mulai ulang sekarang" juga ditahan selama ada kegiatan. Pilihan keduanya kini "Nanti saat ditutup".
- Unduhan gagal: pesan tampil di dialog dan di indikator header; unduhan yang sudah siap sebelumnya ikut hilang (electron-updater mengosongkan `pending`).
