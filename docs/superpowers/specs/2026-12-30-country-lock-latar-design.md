# Country Lock tetap terpantau di halaman lain

Disetujui pemilik produk 2026-12-30. Dikerjakan SESUDAH cabang terminal (+ revisi U1-U4) dan progres pembaruan digabung.

## Perilaku
- Inject Tunggal bekerja sama seperti Multi: pindah halaman tidak menghentikan dan tidak menghilangkan hasil.
- Toast terkait inject tetap muncul di halaman lain.
- Butir Country Lock di sidebar bertanda bila ada perangkat yang sedang di-inject.
- Status bar di semua halaman lain (hanya saat ada perangkat/proses aktif): Tunggal = interface aktif, SN, IP, negara, tipe, progres; Multi = jumlah aktif/antre/selesai/gagal; keduanya memuat alasan inject tertahan dan tombol "Buka Country Lock". Di `/country-lock` tidak dobel.
- Status bar interaktif (keputusan 2026-12-30): tiap butir dapat di-hover (ringkasan tambahan) dan diklik (panel rincian: tahap, log ringkas, daftar perangkat Multi, alasan tertahan, tombol "Buka Country Lock"). Di perangkat sentuh dan lewat keyboard, klik/Enter membuka panel yang sama.
- Auto Inject tetap berjalan saat operator di halaman lain.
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

## Keputusan pelaksanaan (2026-12-30, implementer; BELUM dikonfirmasi pemilik)
- Runtime (`country-lock-runtime.tsx`) dipasang di root sebagai saudara halaman, bukan pembungkus. Berlaku di SEMUA versi jembatan desktop karena hanya kode renderer, jadi desktop lama pun tetap menjalankan inject saat pindah halaman; yang butuh v31 hanya pemulihan sesudah UI dimuat ulang. Di peramban tidak ada perubahan.
- Antrean unggahan foto draft ikut pindah ke runtime, jadi pindah halaman tidak lagi membatalkannya. Penjaga pindah halaman `upload-leave-guard.tsx` dihapus. Keluar atau ganti akun membatalkan unggahan, tetapi tidak menghentikan inject atau Auto Inject.
- Jembatan v31: proses utama menyimpan hasil inject Tunggal sejak serial diketahui (tabel `single_injected` di `draft.db`) sampai di-ack. Hasil sementara bernilai gagal tanpa negara, sehingga aplikasi yang mati di tengah inject tetap menghasilkan baris "perlu dicek ulang". Gagal menyimpan tidak menggagalkan inject. Kunci idempoten barisnya `clientId` `inj-evt-<id inject>` (sama untuk pencatatan langsung dan ulangan); serial yang sudah ada di draft tetap tidak digandakan. Peristiwa baru di-ack setelah hasilnya tersimpan; selama simpan draft gagal tidak ada yang di-ack.
- Sesudah UI dimuat ulang di tengah inject: inject ditahan, Cancel tetap berfungsi, dan hasilnya dicatat sekali. Rotasi interface otomatis TIDAK dijalankan untuk inject yang dilanjutkan, dan log SSH sebelum muat ulang tidak dipulihkan.
- Status bar menempel di dasar area isi (juga halaman login), diukur ke `--status-bar-h`; disembunyikan di `/country-lock`.
- Sesudah Country Lock dibuka sekali, runtime tetap hidup sampai aplikasi ditutup: ping perangkat dan login SSH dengan kredensial tersimpan tetap berjalan di halaman mana pun.
- Galat runtime (render atau gagal memuat potongan) dibatasi error boundary sendiri: halaman lain tetap jalan dan operator diberi tahu lewat toast.

## Belum diuji
Belum dicoba di aplikasi desktop terpasang maupun dengan perangkat nyata (checklist `docs/e2e-checklist-desktop.md` bagian AD).
