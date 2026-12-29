# Terminal SSH di dalam aplikasi desktop (router jump dan perangkat)

Keputusan pemilik produk 2026-12-29/30. Menggantikan pilihan terbuka di spek desktop §6.8.

## Tujuan
Operator mengetik perintah sendiri ke router jump atau ke perangkat, langsung di aplikasi desktop.

## Pendekatan
- **Dipilih:** `@xterm/xterm` + `@xterm/addon-fit` di web (dimuat malas), SSH `ssh2` (sudah ada) di proses utama.
- Ditolak: meluncurkan PuTTY (jendela di luar aplikasi, sandi lewat argumen).

## Perilaku
- Tab **Terminal** di panel bawah ruang kerja. Tab itu hanya ada selama ada sesi (sesi yang sudah terputus masih tampil agar alasannya terbaca); tanpa sesi, tab yang tersimpan jatuh ke "Hasil inject". Pindah halaman atau ganti mode menutup sesi beserta tabnya (keputusan pemilik 2026-12-30). Hanya di jembatan >= 29 (`TERMINAL_BRIDGE_VERSION`); `UI_MIN_BRIDGE_VERSION` tetap 12.
- Pembaruan UI otomatis ditahan selama sesi terminal hidup (disetujui pemilik 2026-12-30).
- Tombol pembuka: info Router, data perangkat (Tunggal), aksi baris perangkat (Multi).
- **Satu sesi pada satu waktu.** Membuka sasaran lain menutup sesi sebelumnya. Keluaran sesi lama dibuang menurut id sesi.
- Sesi tetap hidup saat tab lain dibuka. Ada tombol Putuskan dan Sambungkan lagi. Putuskan sebelum sesi sempat terkirim membatalkannya.
- Fokus pindah ke terminal saat operator membukanya, dan saat tersambung, kecuali operator sudah mengetik di isian lain.
- Sambung ulang dari dialog kredensial membuka tab Terminal. Batal pada dialog itu juga membatalkan sambung ulang yang masih diuji.
- Sambungan yang mati diam-diam (juga RouterOS, tanpa keepalive SSH) diketahui lewat TCP keepalive pada soket terminal.
- **Login otomatis**, sandi tidak pernah sampai ke renderer, log, atau galat:
  - Router: sandi yang terbukti (simpanan router), jika tidak ada sandi bundel.
  - Perangkat: kredensial yang diingat (MAC/alamat), antrean tambahan, lalu bawaan profil Merk. Semua ditolak = dialog kredensial yang sudah ada, lalu sambung lagi.
  - Alamat perangkat: Tunggal = `profile.modes.single.ip`; Multi = IP perangkat menurut snapshot (MAC). Renderer tidak pernah mengirim alamat.
- **Inject:** terminal perangkat tidak bisa dibuka selama perangkat itu di-inject (termasuk sesi inject yang dibatalkan tetapi belum tertutup), dan sesinya diputus saat inject dimulai. Terminal router tidak ditahan.
- Sesi ditutup saat UI dimuat ulang atau crash, aplikasi keluar, bundel berganti, mode berganti, dan IP perangkat Multi berubah.
- Ketikan di terminal tidak memicu pintasan halaman (Ctrl+Enter, Ctrl+B, palet perintah). Ctrl+C dengan teks terpilih menyalin; Ctrl+V menempel.

## Keamanan
Siapa pun yang membuka halaman Country Lock (tanpa login) mendapat shell admin router jump tanpa mengetahui sandinya. **Diterima pemilik 2026-12-30**, tanpa pembatasan izin. Catatan: status "sinkron" hanya membandingkan penanda `qc-state` dan berkas `/temp`, dan pemeriksaan sebelum inject hanya bridge/port/DHCP; perubahan manual lain (NAT, firewall, pengguna) tidak terdeteksi. Jangan dilaporkan ulang sebagai temuan.

## Pengecualian "tanpa shell interaktif"
Spek 2026-12-05 tetap berlaku untuk **inject**. Hanya `desktop/src/main/ssh/terminal-session.ts` yang boleh memanggil `shell`; dijaga `no-interactive-shell.test.ts`, yang juga menjaga jalur inject tidak mengimpor berkas itu.

## Bukan tujuan
Beberapa sesi sekaligus, SFTP, riwayat/rekaman sesi, verifikasi host key (sama dengan jalur inject).
