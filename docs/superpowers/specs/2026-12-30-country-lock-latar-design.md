# Country Lock tetap terpantau di halaman lain

Disetujui pemilik produk 2026-12-30. Dikerjakan SESUDAH cabang terminal (+ revisi U1-U4) dan progres pembaruan digabung.

## Perilaku
- Inject Tunggal bekerja sama seperti Multi: pindah halaman tidak menghentikan dan tidak menghilangkan hasil.
- Toast terkait inject tetap muncul di halaman lain.
- Butir Country Lock di sidebar bertanda bila ada perangkat yang sedang di-inject.
- Status bar di semua halaman lain (hanya saat ada perangkat/proses aktif): Tunggal = interface aktif, SN, IP, negara, tipe, progres; Multi = jumlah aktif/antre/selesai/gagal; keduanya memuat alasan inject tertahan dan tombol "Buka Country Lock". Di `/country-lock` tidak dobel.
- Status bar interaktif (keputusan 2026-12-30): tiap butir dapat di-hover (ringkasan tambahan) dan diklik (panel rincian: tahap, log ringkas, daftar perangkat Multi, alasan tertahan, tombol "Buka Country Lock"). Di perangkat sentuh dan lewat keyboard, klik/Enter membuka panel yang sama.
- Auto Inject tetap berjalan saat operator di halaman lain.
- **Muat ulang (keputusan pemilik produk 2026-12-30; alasan: muat ulang mematikan Auto Inject tanpa diketahui operator).** Muat ulang UI otomatis ditahan selama Auto Inject Tunggal menyala, dan jalan sendiri sesudah dimatikan. Muat ulang yang tidak ditahan (klik notifikasi, login, F5, tombol Muat ulang) tetap terjadi; sesudahnya muncul toast "Auto Inject dimatikan karena tampilan dimuat ulang" satu kali. Multi tidak terdampak: mesinnya di proses utama, Auto Inject-nya tetap menyala.
- **Akun keluar atau berganti (keputusan pemilik produk 2026-12-30; alasan: antrean dan Auto Inject masih membawa target pengguna lama).** Auto Inject Tunggal dan Multi dimatikan, antrean Multi dijeda (yang antre, termasuk yang masih memeriksa lease, dan yang menunggu coba ulang tidak dimulai), dan inject yang sedang berjalan diselesaikan, termasuk yang masih di pemeriksaan awal sebelum skrip. Antrean yang dijeda dipertahankan beserta target batch lamanya, dan perangkat yang sudah di pemeriksaan awal tetap dilanjutkan (keputusan pemilik produk 2026-12-30): menyalakan Auto Inject lagi, Inject All, atau Retry pada batch yang sama memakai target itu; untuk target baru, hentikan lalu mulai Multi lagi. Bila pemeriksaan awal Tunggal menahan inject, coba ulang 10 dtik tidak terjadi karena Auto Inject sudah mati. Pemicunya hanya akun A menjadi keluar atau menjadi B; status akun yang baru dimuat bukan pergantian, dan pemakaian tanpa login tetap boleh. Operator diberi satu toast (keluar: saat itu juga; ganti akun: sesudah tampilan dimuat ulang).
- Terminal dan penampil web perangkat tetap tertutup saat pindah halaman.

## Teknis
- Provider khusus desktop di root (di atas `_app` dan `/country-lock`), dimuat malas, aktif sesudah Country Lock pertama dibuka atau saat ada Multi/peristiwa tertunda. Memegang satu `useDraftRows`, `useCountryLock`, `useMulti`, dependensinya, hook toast, dan penahan muat ulang UI.
- Hasil Tunggal juga disimpan di proses utama dengan pola peristiwa Multi (pending, ack, `clientId` stabil), tanpa mengubah semantik `verifying`/`recordInject`/"perlu dicek ulang". Snapshot inject aktif agar status pulih sesudah UI dimuat ulang. Jembatan v31.
- Tinggi status bar masuk perhitungan tata letak bersama (`StickyActionBar`, FAB, `useViewportFit`, kanban).

## Tes wajib
- Mulai inject Tunggal, pindah, kembali sebelum selesai, edit draft: SN ada tepat satu kali.
- Inject selesai di halaman lain: toast sekali, draft tersimpan.
- UI dimuat ulang di tengah inject: hasil tercatat sekali.
- Pindah halaman menutup terminal dan penampil web, inject tetap jalan.

## Keputusan pelaksanaan (2026-12-30, implementer; BELUM dikonfirmasi pemilik, kecuali yang ditandai disetujui)
- Runtime (`country-lock-runtime.tsx`) dipasang di root sebagai saudara halaman, bukan pembungkus. Berlaku di SEMUA versi jembatan desktop karena hanya kode renderer, jadi desktop lama pun tetap menjalankan inject saat pindah halaman; yang butuh v31 hanya pemulihan sesudah UI dimuat ulang. Di peramban tidak ada perubahan.
- Antrean unggahan foto draft ikut pindah ke runtime, jadi pindah halaman tidak lagi membatalkannya. Penjaga pindah halaman `upload-leave-guard.tsx` dihapus. Keluar atau ganti akun membatalkan unggahan, mematikan Auto Inject, dan menjeda antrean; inject yang berjalan diselesaikan (disetujui pemilik produk 2026-12-30).
- Jembatan v31: proses utama menyimpan catatan inject Tunggal SEBELUM baris skrip pertama dikirim (tabel `single_injected` di `draft.db`) sampai di-ack (disetujui pemilik produk 2026-12-30; alasan: aplikasi yang mati di tengah skrip meninggalkan perangkat setengah di-inject tanpa jejak). Catatan sementara bernilai gagal tanpa negara dengan pesan "Hasil inject tidak diketahui", sehingga hasil pulihannya "perlu dicek ulang"; tahap berikutnya memperbarui catatan yang sama. Catatan membawa penanda skrip selesai (tahap verifikasi tercapai atau inject sukses); hanya hasil berpenanda yang boleh menjadi berhasil sesudah SN yang sama terbaca bernegara Indonesia, sedangkan skrip yang gagal atau putus di tengah tetap "perlu dicek ulang". Gagal sebelum skrip mulai (koneksi, login, preflight) tidak tercatat, termasuk bila perangkat menolak membuka kanal untuk baris pertama: catatan sementaranya dibuang (keputusan pemilik produk 2026-12-30; alasan: skrip pasti belum menyentuh perangkat). Putus, timeout, dan penolakan sesudah kanal terbuka tetap tercatat. Sesudah baris pertama terkirim, inject yang putus, timeout, gagal, atau dibatalkan (termasuk lewat "Hentikan" saat menutup aplikasi) tetap tercatat "perlu dicek ulang" dengan hasil dan pesan aslinya (keputusan pemilik produk 2026-12-30; alasan: perangkat bisa setengah di-inject). Bila tampilan yang sama masih menampilkan hasil gagalnya, barisnya tetap satu (`clientId` yang sama). Gagal menyimpan tidak menggagalkan inject. Kunci idempoten barisnya `clientId` `inj-evt-<id inject>`; serial yang sudah ada di draft tidak digandakan. Peristiwa baru di-ack setelah hasilnya tersimpan; selama simpan draft gagal tidak ada yang di-ack. Baris pulihan dianggap sudah tercatat, jadi Auto Inject melewati perangkat itu (sama dengan baris tahap verifikasi); inject manual tetap bisa.
- Sesudah UI dimuat ulang di tengah inject: inject ditahan, Cancel tetap berfungsi, dan hasilnya dicatat sekali. Rotasi interface otomatis TIDAK dijalankan untuk inject yang dilanjutkan, dan log SSH sebelum muat ulang tidak dipulihkan.
- Status bar menempel di dasar area isi (juga halaman login), diukur ke `--status-bar-h`; disembunyikan di `/country-lock`.
- Sesudah Country Lock dibuka sekali, runtime tetap hidup sampai aplikasi ditutup: ping perangkat dan login SSH dengan kredensial tersimpan tetap berjalan di halaman mana pun.
- Galat runtime (render atau gagal memuat potongan) dibatasi error boundary sendiri: halaman lain tetap jalan dan operator diberi tahu lewat toast.

## Belum diuji
Belum dicoba di aplikasi desktop terpasang maupun dengan perangkat nyata (checklist `docs/e2e-checklist-desktop.md` bagian AD).
