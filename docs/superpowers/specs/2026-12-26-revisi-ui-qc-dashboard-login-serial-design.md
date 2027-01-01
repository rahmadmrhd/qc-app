# Revisi UI: Form QC, Dashboard, Serah Terima, Login, Cap Foto, Preview, Impor dan Catat Serial, Barang Masuk, Tombol

Tanggal: 2026-12-26. Diminta dan disetujui pemilik produk. Dokumen ini menggantikan butir spek lama yang disebut di bagian 12.

## Keputusan pemilik (2026-12-26)

1. Halaman Impor Serial Number menyimpan **langsung** (tidak lewat draft Catat). Butir 2 dan 3 di bawah hanya berlaku di form Catat: impor tidak punya Cek Ulang (keputusan 2026-12-28, bagian 7; aturan serial yang sudah tercatat diubah 2027-01-01).
2. Cek Ulang dengan Item berbeda: Item tersimpan **ditimpa**, baris diberi badge warning; **ditolak penuh** bila gagal gerbang Barang Masuk.
3. Cek Ulang memakai **semua** nilai Default, **termasuk stiker** (stok terpotong lagi).
4. Request akses tersedia di **web dan desktop**.

## 1. Form QC

- Halaman publik `/hasil-qc/$token`: logo aplikasi (`/favicon.svg`) dan logo BU. Rute publik baru `GET /api/public/qc-results/:token/logo`: hanya ditentukan dari token (tanpa id berkas atau BU dari klien), 404 seragam, header `secured`; DTO publik menambah `hasLogo`.
- PDF: logo BU di tengah QR dengan alas putih, `ecc: 'H'`, luas logo + alas maks. 15% luas QR; BU tanpa logo = QR polos.
- PDF: foto lampiran tepat di bawah isian; pindah halaman hanya bila judul + baris foto pertama tidak muat. PDF lama tidak dibuat ulang otomatis.

## 2. Dashboard publik

Logo aplikasi di kepala (termasuk keadaan memuat dan galat, bukan tautan); tombol buka aplikasi/masuk bergaya solid primary.

## 3. Serah Terima

- Filter rentang tanggal menurut **tanggal dibuat** (hari WIB, inklusif), berlaku untuk semua kolom; hitungan kolom ikut. Input `from`/`to` aditif pada `handovers.board` (tanpa `@2`). Kolom tersaring tidak disimpan ke perangkat; task yang baru disimpan tidak boleh masuk kolom tersaring yang tidak cocok.
- Tombol "Balas" (seleksi teks catatan) bergaya solid primary.

## 4. Login dan request akses

- Kartu login: logo aplikasi, saklar tema di dalam kartu, logo Google pada tombol, footer berisi versi (`/api/ping`) dan pembuat (sama dengan dialog "Tentang aplikasi").
- Tombol "Request akses": menjalankan login Google (email harus terbukti dari Google; klien tidak pernah mengirim email). Bila akun sudah terdaftar, pengguna langsung masuk. Bila tidak (`NOT_WHITELISTED`, dari tombol mana pun), tampil pilihan mengirim permintaan akses untuk email itu.
- Server menerbitkan bukti bertanda tangan berumur 15 menit (web: cookie HttpOnly; desktop: parameter callback loopback/`qc://`, disimpan proses utama, tidak sampai ke renderer). Desktop mendapat kanal jembatan baru (`BRIDGE_VERSION` naik; `UI_MIN_BRIDGE_VERSION` tetap).
- Tabel `access_requests`: satu permintaan `pending` per email (kunci unik), pembatas laju per IP lewat `rate_limits`, setelah ditolak baru boleh meminta lagi setelah 24 jam. Jawaban ke pemohon tidak membocorkan apakah email terdaftar, nonaktif, atau terhapus.
- Admin (`access: view` melihat, `access: manage` memutuskan) melihat daftar permintaan di halaman Pengguna, ditandai "nonaktif"/"terhapus" bila akunnya ada. Setujui = form pengguna terisi email, admin mengisi nama dan penugasan (akun nonaktif/terhapus diaktifkan/dipulihkan); Tolak = permintaan ditutup. Surel pemberitahuan ke super admin dan pemegang `access: manage` bila SMTP diatur. Audit untuk kirim, setujui, tolak.

## 5. Cap foto

Keputusan pemilik produk 2026-12-28: kontainer `qc-app` production memakai `QC_APP_MEM_LIMIT=512m` (puncak memori cap foto besar 235-264 MB melebihi bawaan 256m); langkah di `docs/deploy-vps.md`.

- QR dihapus dari cap (dan dari pratinjau kamera).
- Foto yang lebarnya < 1600 px diperbesar di server sebelum dicap, dijepit batas sisi 4000, luas foto 4,2 juta, kanvas 6,3 juta.
- `snapshot_json` menyimpan versi tata letak cap supaya "Perbarui cap foto" mencap ulang cap lama; tidak ada pembaruan massal. `legacyFooterHeight` tidak diubah.
- Daftar Serial: badge "Bukti Foto" menunjukkan status cap: ikon proses (masih diproses), centang (selesai), warning (bermasalah), dengan teks untuk pembaca layar. `SerialSummaryDto.proofPendingCount` aditif.

## 6. Penampil gambar tunggal

Satu komponen `web/src/components/image-viewer/` untuk semua pratinjau foto: zoom (ctrl+scroll, cubit, tombol), putar (tombol, gestur putar dua jari; hanya tampilan), geser antar gambar (hanya pada zoom pas; juga panah keyboard), layar penuh, unduh berkas asli (juga di halaman publik bila URL-nya publik), reset, hitungan "n / N". Sumber gambar per butir (URL cookie, blob, atau URL bertoken) dan lapisan `overlay` (penanda instruksi stiker, rotasi tersimpan). Pratinjau label QR dan lembar QR juga memakai penampil ini (rentang zoom label 50–400% sesuai PRD QR FQR22 dipertahankan). Kedua pratinjau QR itu juga punya tombol unduh (keputusan pemilik produk 2026-12-28): gambar pratinjau diunduh apa adanya sebagai `pratinjau-label.png` / `pratinjau-lembar.png`, awalan `pratinjau-` agar tak tertukar dengan ekspor resmi; alur ekspor resmi tidak berubah. Tidak termasuk: editor penanda (`marker-canvas`).

## 7. Impor Serial Number (halaman sendiri)

- Rute `/serial/import` (`serial: edit`), tata letak sama dengan Impor Barang Masuk (stepper, pilih berkas, pemetaan kolom, periksa, simpan); komponen stepper dan pemilih sumber dipakai bersama. Pemetaan kolom berada di header tabel seperti spreadsheet, isi berkas bisa diedit, tipe diperiksa seperti Barang Masuk, dan Simpan ditahan sampai tiap masalah diperbaiki atau diabaikan (diubah 2027-01-01, disetujui pemilik produk; alasan: mencegah Simpan tanpa memeriksa hasil; spek `2027-01-01-serial-impor-form-design.md`).
- Sumber: Excel dan Google Spreadsheet (aturan keamanan lama `serials.fetchSheet` tidak berubah). Impor dan ekspor `.qcsn` **tetap di form Catat** (bagian draft), termasuk di dialog Country Lock desktop.
- Impor tidak punya pilihan Cek Ulang. Serial yang sudah tercatat **tidak lagi ditolak**: tanggal baris dibandingkan dengan tanggal kejadian terakhir (lebih baru = pindah ke BU impor dan menimpa seperti Catat Baru lintas BU; lebih lama = hanya riwayat; tanggal sama di BU lain = pengguna memilih; sudah ada di riwayat = dilewati) (diubah 2027-01-01, disetujui pemilik produk; alasan: BU saat ini harus ditentukan tanggal catat terbaru, bukan urutan impor; spek `2027-01-01-serial-pencatat-dan-catat-ulang-design.md` §4; menggantikan keputusan 2026-12-28). Pengguna memilih Default (BU, lokasi, stiker). Simpan lewat `serials.saveBatch` `mode: 'import'`, bertahap, terbaru dulu, `clientId` per baris stabil saat diulang.
- Maksimal 10.000 baris per berkas (keputusan pemilik 2026-12-28): lebih dari itu alasan tampil di langkah 1 dan Lanjut tertahan.
- Bawaan stiker di halaman impor = "Tanpa stiker" (disetujui pemilik produk 2026-12-28). Tabel pratinjau dan hasil merender 100 baris dengan "Muat lebih banyak", baris bermasalah didahulukan (agar berkas besar tidak membekukan halaman).
- Tipe wajib foto atau berform QC aktif dapat diimpor tanpa foto dan tanpa hasil Form QC; Tipe dua nomor wajib dilengkapi SN 2, di berkas atau di halaman impor, sedangkan pada Tipe satu nomor SN 2 diabaikan (2027-01-01, spek `2027-01-01-serial-impor-form-design.md` bagian 3.2) (keputusan pemilik produk 2027-01-01, spek `2027-01-01-serial-pencatat-dan-catat-ulang-design.md` bagian 4 butir 11; sebelumnya kedua Tipe itu ditolak). Hasil per baris ditampilkan.
- Form Catat tidak lagi punya tombol impor Excel/Spreadsheet, dialog impornya, atau `?import=1`.

## 8. Form Catat Serial

- Kolom Aksi tabel draft di kiri (setelah kotak centang), tombol ikon berwarna sesuai makna.
- Setiap baris menyimpan `mode` (`new` | `recheck`); tampil hanya di dialog ubah baris. Draft lama tanpa `mode` memakai mode draft tersimpan.
- Catat Baru online: dicek dulu, baru ditambahkan (satu toast). Offline: tetap ditambahkan. "Sudah tercatat" hanya berlaku bila BU-nya sama; BU lain ditandai "Pindah dari BU <kode>" (diubah 2027-01-01, disetujui pemilik produk; spek `2027-01-01-serial-pencatat-dan-catat-ulang-design.md` §3).
- Saat online kembali, baris yang belum dicek diperiksa di latar menurut mode barisnya. Baris `new` yang ternyata sudah ada tetap di tabel, dan saat Simpan dilewati dengan toast galat duplikat (baris lain tetap tersimpan). Baris `recheck` yang sudah ada mendapat badge "Cek ulang" (dan badge warning bila berbeda). Baris `recheck` yang ternyata baru disimpan sebagai baru, tanpa badge "Catat Baru".
- Mengganti mode layar tidak mengubah atau menolak baris yang sudah ada.
- Badge "Beda dari default" dihapus.
- Baris asal Country Lock yang sudah terdaftar tetap ditahan seperti sebelumnya.
- `serials.saveBatch.mode` tetap per permintaan: klien mengelompokkan baris menurut mode.

### Cek Ulang menimpa data

- Nilai baris (Default) dipakai: Item, BU, lokasi, tanggal uji, sample, catatan, stiker. Perbedaan dengan data tersimpan = badge warning di baris dan toast warning saat ditambahkan. `serials.lookupMany` menambah tanggal uji dan sample tersimpan (hanya bila BU serial terbaca, aturan pengungkapan lama).
- Disetujui pemilik produk 2026-12-28: pengguna ber-`serial: edit` hanya di BU tujuan boleh menimpa Item, catatan, tanggal uji, dan sample (juga menambah SN 2 saat pindah ke Item pair; unit itu tidak dapat kembali bernomor satu) unit Lolos milik BU lain lewat Cek Ulang (unit pindah ke BU-nya). Cek Ulang lolos tetap memotong stok sebanyak qty Default.
- `serials.lookupMany` mengembalikan SEMUA nomor unit juga untuk BU yang tak terbaca (keputusan pemilik 2026-12-28, menggantikan pembatasan review PR 217-221: pengguna yang tahu satu nomor memegang barangnya). Data lain (tanggal uji, sample, lokasi, pelaku) tetap hanya untuk BU terbaca.
- Server (`recheck-entry.ts`): Item berbeda diterima bila Item baru hidup, aktif, tertaut ke BU baris; lolos gerbang Barang Masuk (gagal = baris ditolak penuh); cocok jumlah nomor unit (unit dua nomor hanya ke Item pair; unit bernomor satu boleh pindah ke Item pair HANYA bila SN 2 disertakan, keputusan pemilik 2026-12-28, karena pemindahan itu tidak boleh menghasilkan unit bernomor satu pada Item pair (unit yang Itemnya sudah pair sejak sebelumnya tidak terkena): SN 2 wajib, nomor itu tidak boleh milik unit lain, gerbang Barang Masuk berlaku untuk kedua nomor, penjaga pasangan diperiksa saat komit, SN 2 tersimpan dan tercatat di riwayat; tanpa SN 2 ditolak "Item ini berpasangan: isi serial ke-2"; di form Catat baris tertahan dan SN 2 diisi lewat dialog ubah baris); foto wajib dan Form QC mengikuti Item baru; stiker mengikuti Item baru. Perubahan dicatat di riwayat.
- Tetap ditolak: laporan aktif, unit rusak, BU yang pernah ditinggalkan, nomor ke-2 milik unit lain.
- Keputusan implementasi: baris ber-verdict Tidak lolos dengan Item berbeda ditahan ("samakan Item lewat Ubah data dulu"), karena jalur Lapor Rusak tidak mengubah Item.

## 9. Barang Masuk

- Impor mendukung Google Spreadsheet (pilih tab), memakai pengunduh yang sama (`anyOf` `serial: edit` / `arrival: edit`, kuota percobaan bersama). Sheet harus dibagikan lewat link.
- Daftar: filter "Tipe" (banyak pilihan) di mode entry dan Per Serial.
- Per Serial: baris grup bertingkat dimuat malas. Tingkat 1 (50 per muat) dengan hitungan sebenarnya, anak dimuat saat dibuka, serial 100 per muat. Dua urutan grup lama (Kode BM → Tipe, Tipe → Kode BM) tetap; mulai tertutup.

## 10. Tombol (seluruh aplikasi)

Dikonfirmasi pemilik produk 2026-12-28: FAB dashboard di ponsel dan aksi utama ketiga halaman detail masuk "Aksi lainnya".

- Desktop (daftar, detail, form): kiri ke kanan = More, secondary…, **Primary paling kanan**.
- Ponsel, halaman form, dialog form, dan halaman detail: **bar bawah** dengan urutan sama seperti desktop (More paling kiri, Primary paling kanan; footer dialog satu baris, tidak bertumpuk terbalik). Aksi halaman di form dan detail tidak mengambang.
- Ponsel, halaman daftar: tombol mengambang; bila aksinya lebih dari satu, tombol membuka laci (speed dial) dengan Primary paling bawah. Aksi massal (bulk/mode pilih) di ponsel tetap di bar bawah dengan urutan seperti desktop (letak bar massal desktop tidak berubah).
- Back to top mengambang di setiap halaman panjang (desktop dan ponsel), termasuk tabel yang menggulir di dalam pembungkusnya dan halaman publik; dialog tidak. Warnanya secondary outline dan letaknya selalu di atas aksi mengambang halaman daftar, juga saat aksinya berupa laci (keputusan pemilik 2026-12-31; sebelumnya primary dan bertumpuk dengan tombol laci).

## 11. Dokumen

Fragmen changelog baru di `server/changelog.d/` dan `desktop/changelog.d/`; `CLAUDE.md`; potret kontrak (`bun run api:snapshot`); checklist E2E bila ada.

## 12. Butir spek lama yang digantikan

| Spek | Butir lama | Sekarang |
|---|---|---|
| 2026-11-16 bukti foto §1, §5.3a, §5.5 | QR di cap; server tidak mengubah ukuran | Tanpa QR; foto kecil diperbesar (bagian 5) |
| 2026-12-25 perbaikan §7.2, §7.3, §7.5 | Badge "beda dari default"; impor lewat dialog ke draft; `?import=1` | Bagian 7 dan 8 |
| 2026-11-18 serial unik §5.1 | Cek ulang: Item harus sama, sample diabaikan, stiker bawaan kosong, tanggal uji hanya tanggal kejadian | Bagian 8 |
| 2026-11-20 redesain: baris "login tidak dirombak", butir 38(c-e), §6.12 butir 12 | FAB daftar hanya "Tambah"; aksi lain di header daftar | Bagian 4 dan 10 |
| 2026-11-22 lanjutan 2 K7 | Urutan tombol dengan More di kanan | Bagian 10 (batas 3 aksi utama tetap) |
| 2026-11-06 desktop (kontrak gagal login) | Callback hanya `error` + `state` | Ditambah bukti request akses (bagian 4) |
