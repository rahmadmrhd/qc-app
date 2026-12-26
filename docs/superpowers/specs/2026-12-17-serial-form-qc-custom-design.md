# Form QC custom per Tipe (Serial Number)

Status: Disetujui pemilik produk 2026-12-18 (diimplementasikan di cabang `feat/serial-custom-form`). Tanggal: 2026-12-17.
Basis kode: `origin/dev` `f132cf51`. Cabang kerja: `feat/serial-custom-form` (worktree `D:\Project\qc-wt\serial-custom-form`).

## 1. Maksud dan alasan

Tim QC mencatat hasil inspeksi per Serial Number, tetapi aplikasi hanya punya satu bentuk catatan tetap (tanggal uji, lokasi, catatan, stiker, foto bukti). Sebagian Tipe butuh daftar pemeriksaan sendiri (mis. cek port, firmware, tes sinyal). Pemilik produk ingin:

- admin membuat form isian sendiri (seperti Google Form) dan menghubungkannya ke Tipe;
- tiap kali SN dicatat pada Tipe yang punya form, hasil inspeksi diisi lewat form itu;
- hasilnya otomatis menjadi file PDF yang dapat diunduh, dibagikan, dan dicetak sebagai hard copy untuk dimasukkan ke box perangkat;
- PDF memuat barcode yang membuka halaman hasil inspeksi SN tersebut (tautan permanen).

## 2. Tujuan, bukan tujuan, dan hal yang harus dihindari

Tujuan:
- Builder form dengan jenis isian yang cukup untuk checklist QC.
- Satu Tipe punya paling banyak satu form; satu form dapat dipakai banyak Tipe.
- Perubahan form tidak mengubah entry lama; cek ulang memakai format terbaru dan membawa jawaban lama sebagai nilai awal.
- PDF per entry yang konsisten, dapat dibuat ulang, dengan barcode ke halaman hasil.

Bukan tujuan (keputusan pemilik 2026-12-17):
- Jawaban form TIDAK mengubah status serial secara otomatis. Status ditentukan lewat hasil akhir Lolos/Tidak lolos yang dipilih pengguna.
- TIDAK ada pencocokan Tipe berdasarkan nama (include/exclude). Penautan hanya lewat pemilih relasi `LinkMultiField`.
- TIDAK ada percabangan isian (jika A maka tampil B), rumus antar isian, atau tanda tangan digital pada versi pertama.
- Entry lama yang dibuat sebelum fitur ini tidak dibuatkan PDF.

Yang harus dihindari:
- PDF atau halaman publik yang membocorkan stok, surel pengguna, atau data BU lain.
- Barcode tercetak yang berhenti berfungsi (mis. karena mengganti `SESSION_SECRET`).
- Mengubah arti entry lama saat form diedit.

## 3. Keputusan pemilik produk (2026-12-17)

1. Form dipakai untuk mencatat hasil QC per SN pada Tipe yang telah diset memiliki form. PDF dibaca tim, dapat diunduh dan dibagikan.
2. PDF memuat barcode otomatis; barcode membuka hasil inspeksi SN itu.
3. Akses barcode = pilihan gabungan: tautan publik tanpa login (data terbatas) dan, bila pembuka sudah login dengan hak baca, detail lengkap. Tautan publik TIDAK kedaluwarsa.
4. Tombol Cetak (hard copy untuk box perangkat) selain Unduh PDF.
5. Tipe berform: alur seperti Tipe wajib foto, yaitu scan SN langsung lanjut ke pengisian form. Foto bukti wajib bila Tipenya wajib foto, selain itu opsional (lampiran tetap boleh).
6. Form baru tidak mengubah entry lama. Cek ulang memakai versi form terbaru, jawaban sebelumnya terbawa sebagai nilai awal.
7. Hanya catatan hasil: status serial tidak ditentukan oleh jawaban. Di akhir form pengguna menyatakan Lolos atau Tidak lolos; Tidak lolos menampilkan kolom catatan tidak lolos (wajib).
8. Laporan rusak dibuat saat Simpan seluruh draft: muncul dialog untuk catatan laporan dan foto tambahan (digabung dengan alur laporan yang sudah ada).
9. Penautan Tipe: relasi satu-ke-banyak (satu form, banyak Tipe), dapat diatur dari form (field "Tipe") dan dari Tipe/Item (field "Form QC").
10. Tipe pair (SN 1 dan SN 2): SATU form per unit, SATU PDF memuat kedua SN; cek ulang juga per unit.
11. PDF dibuat di SERVER oleh job latar (bukan di peramban, bukan hanya cetak peramban).

## 4. Pendekatan yang dipertimbangkan

| Pendekatan | Ringkas | Kekurangan |
|---|---|---|
| A. PDF di peramban saat Simpan (`pdf-lib` web) | Pustaka dan font sudah ada | Bergantung perangkat, tak dapat dibuat ulang dari server, unggahan gagal = PDF hilang |
| **B. PDF di server lewat job latar (dipilih)** | Sumber kebenaran data di DB, PDF turunan, bisa dibuat ulang, seragam | Pekerjaan paling besar: dependency PDF di server, font Unicode, penanaman foto |
| C. Tanpa file, cetak halaman lewat peramban | Paling ringan | Tidak ada file PDF tersimpan, tampilan bergantung peramban |

Dipilih B oleh pemilik produk karena hard copy di box dan tautan permanen membutuhkan PDF yang konsisten dan dapat dibuat ulang.

## 5. Rancangan (pilihan perancang, dapat dikoreksi)

### 5.1 Model data (migrasi expand-only, nama berkas bertanda waktu seperti migrasi terbaru)

- `qc_forms`: `id` (ULID via `newId()`), `name`, `description`, `status` (aktif/nonaktif), `current_version_id`, soft delete (`deleted_at`, `deleted_by`; masuk `SOFT_DELETE_TABLES`), `created_*`, `updated_at`. Nama unik di antara form hidup (indeks `_live`).
- `qc_form_versions`: tidak pernah diubah (hanya ditambah): `id`, `form_id`, `version` (urut), `definition_json` (daftar bagian dan isian), `created_at/by`. Setiap simpan definisi yang berubah membuat versi baru dan memindahkan `current_version_id`.
- `items.qc_form_id` (kolom baru NULLABLE, penunjuk ke form; NULL = tanpa form). Ini satu-satunya tempat tautan Tipe-form, sehingga satu Tipe otomatis paling banyak satu form.
- `serial_qc_results`: satu baris per entry berform: `id`, `serial_id`, `event_id` (kejadian `recorded` atau cek ulang), `form_version_id`, `answers_json` (peta `fieldKey` → nilai), `verdict` (`pass` | `fail`), `fail_note`, `public_token` (acak 128-bit, unik), `pdf_state` (`queued|processing|done|failed`), `pdf_file_id`, `pdf_attempts`, `last_error`, `created_at/by`. Tidak ada UPDATE atas jawaban setelah dibuat (hanya status/berkas PDF).
- Definisi isian di `definition_json`: tiap isian punya `key` stabil (ULID, dibuat saat isian dibuat dan tidak berubah walau label diganti), `type`, `label`, `help`, `required`, dan opsi spesifik jenis.

Jenis isian versi pertama: teks pendek, teks panjang, angka (satuan opsional, min/maks), pilihan tunggal, pilihan banyak (centang), Lulus/Gagal per butir, tanggal, serta judul seksi (bukan isian). Batas dibuat konstanta di `shared/` (jumlah isian, panjang label, jumlah opsi), dijaga tes.

Hasil akhir Lolos/Tidak lolos dan catatan tidak lolos BUKAN isian buatan admin; keduanya bagian bawaan di akhir form.

### 5.2 Izin

Modul izin global baru `qcform` (di `SHARED_MODULES`; `none/view/edit/manage`): `view` melihat form, `edit` membuat/mengubah form dan menautkan Tipe, `manage` menghapus/memulihkan. Menautkan Tipe lewat form Item juga cukup `qcform: edit` ditambah hak baca Tipe itu pada BU-nya (item di luar BU pengguna tidak muncul di pemilih). Mencatat hasil lewat form memakai izin `serial: edit` yang sudah ada.

### 5.3 Penautan Tipe

- Di form QC: field "Tipe" (`LinkMultiField`). Di form Item/Tipe: field "Form QC" (`LinkField`).
- Memilih Tipe yang sudah punya form lain memindahkan tautan ke form ini; sistem menampilkan peringatan yang menyebut form asal sebelum simpan.
- Menghapus (soft delete) form melepaskan tautan Tipe; entry lama tetap utuh dan PDF/halaman publiknya tetap dapat dibuka.

### 5.4 Alur catat

1. Scan SN pada Tipe berform membuka dialog dua tahap yang diperluas dari alur wajib foto (`StrictScanDialog`): isi form, lalu foto bukti, lalu Lolos/Tidak lolos.
2. Foto: jumlah minimum tetap `proofMinimumOf(item)`. Tipe berform tanpa wajib foto: foto boleh nol, lampiran tetap dapat ditambah.
3. Baris draft menyimpan `qcForm = { versionId, answers, verdict, failNote }`. Draft tersimpan seperti sekarang (localStorage web, SQLite desktop) dan versi form ikut disimpan di draft.
4. Simpan memanggil `serials.saveBatch` dengan data form per baris; server memvalidasi jawaban terhadap versi yang dikirim (wajib, tipe, batas), lalu menulis kejadian + `serial_qc_results` + pemasangan job PDF dalam satu `batch()` atomik, idempoten lewat `clientId`.
5. Bila ada baris Tidak lolos, setelah Simpan (atau sebelum kirim, bergantung pilihan implementasi yang menjaga atomik) muncul dialog laporan untuk catatan laporan dan foto tambahan, digabung ke alur laporan rusak banyak unit dalam satu LP yang sudah ada. Hasil Tidak lolos tidak mengubah status tanpa dialog ini.
6. Pada versi form yang sudah usang di draft (form diubah sesudah scan tetapi sebelum Simpan): server menerima versi lama yang sah selama form masih ada; klien memberi tahu bahwa ada versi lebih baru dan hanya cek ulang berikutnya memakai versi baru.

### 5.5 Cek ulang

- Cek ulang pada SN berform memakai versi TERBARU form Tipe saat itu.
- Nilai awal diambil dari hasil terakhir SN itu dengan mencocokkan `fieldKey`: isian yang masih ada dan jenisnya sama terbawa; isian yang dihapus diabaikan; isian baru kosong; isian yang jenisnya berubah dikosongkan.
- Hasil cek ulang membuat baris `serial_qc_results` baru dan PDF baru; PDF lama tetap disimpan.

### 5.6 PDF

- Job latar `serial_qc_pdf` (mengikuti pola job `serial_proof`: klaim atomik, percobaan ulang terbatas, status `failed` yang terlihat dan dapat diulang) menggambar PDF dengan `pdf-lib` + `@pdf-lib/fontkit` di server (dependency server baru) lalu mengunggahnya ke Drive di bawah `GOOGLE_ROOT_FOLDER_ID` (pemilik berkas baru, mis. `serialqc`), dan menyimpan `pdf_file_id`.
- Isi (diubah pemilik produk 2026-12-25): kop berupa logo BU dan judul form, Tipe (merk + tipe), SN 1 (dan SN 2 bila pair), tanggal uji, lokasi, semua isian beserta jawaban, hasil Lolos/Tidak lolos dan catatannya, foto bukti (disematkan, dikecilkan), barcode QR ke tautan publik. Nama penguji dan nomor versi form TIDAK dicetak (keputusan pemilik 2026-12-25: data internal).
- Font PDF = Helvetica bawaan `pdf-lib` (WinAnsi), tanpa font Unicode ter-bundle (keputusan pemilik 2026-12-18, bagian 10): karakter di luar WinAnsi diganti `?`. Pembangkit QR dipilih builder (pakai yang sudah ada di repo bila dapat dipakai di server).
- PDF dapat dibuat ulang dari data DB kapan saja (tombol "Buat ulang PDF" untuk pemegang `serial: manage`).

### 5.7 Tautan publik dan halaman hasil

- Token acak 128-bit per hasil disimpan di kolom `public_token` (BUKAN HMAC dari `SESSION_SECRET`, supaya barcode tercetak tidak mati bila rahasia diganti). URL: `<APP_ORIGIN>/hasil-qc/<token>`; barcode PDF memuat URL itu.
- Rute publik tanpa sesi di sub-aplikasi `/api/public` mengikuti pola laporan rusak: 404 seragam untuk semua penolakan, batas laju kegagalan per IP lewat `rate_limits`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`, token tidak dicatat (juga di log nginx lewat `log_format qc_masked`), DTO daftar putih.
- Halaman publik memuat: Tipe, SN, BU, lokasi, tanggal uji, nama form, jawaban, hasil dan catatan tidak lolos, foto bukti (keputusan 14), tautan Unduh PDF. TANPA nama penguji dan versi form (keputusan pemilik 2026-12-25), stok, surel pengguna, atau riwayat serial lain; BU yang tampil hanya BU serial pada waktu hasil dicatat (pada cek ulang yang memindahkan BU: BU asal dan tujuan, keputusan 2026-12-18).
- Pembuka yang sudah login dengan hak baca serial itu diarahkan ke tab hasil pada detail Serial (detail lengkap, riwayat, aksi).
- Tautan hanya mati bila hasil dihapus/dicabut admin (aksi "Cabut tautan" pada hasil, `serial: manage`); tidak ada kedaluwarsa waktu.

### 5.8 UI

- Halaman admin form QC (`ListPage`/`ViewPage`/`FormPage`; builder dengan daftar isian yang dapat diurutkan, panel pratinjau, aksi massal Hapus/Pulihkan; menu sidebar di grup Serial Number).
- Tombol Cetak dan Unduh PDF pada detail hasil di detail Serial, pada halaman publik, dan pada daftar hasil; Cetak membuka PDF yang sama di dialog cetak peramban (bukan render HTML terpisah).
- Semua field relasi lewat `LinkField`/`LinkMultiField`, lampiran lewat `FileDialog`, mengikuti aturan frontend proyek.

## 6. Hal yang diserahkan kepada pelaksana

- Pustaka QR dan font yang dipakai, tata letak PDF rinci, dan ukuran kompresi foto di PDF.
- Cara tepat menggabungkan dialog laporan pada Simpan dengan alur laporan banyak unit dalam satu LP yang sudah ada (selama atomik dan idempoten).
- Skema JSON `definition_json` rinci dan validasinya.
- Nama modul/rute/id kontrak, mengikuti kebijakan versi API (id baru bersifat aditif).

## 7. Dokumen yang harus diselaraskan saat implementasi

`CLAUDE.md` proyek, spek Serial Number induk (`2026-11-12-serial-number-design.md`) dan bukti foto QC, checklist uji (`docs/e2e-checklist*.md`), fragmen changelog `server/changelog.d/` dan `desktop/changelog.d/` (perubahan `web/` dan `shared/` dihitung keduanya), potret kontrak API (`bun run api:snapshot`), dan checklist rilis panduan interaktif (panduan `baru` untuk modul Serial Number).

## 8. Penjelasan tambahan (hasil pemeriksaan pembaca independen, pilihan perancang)

1. Unit pair adalah SATU baris `serials` (kolom `serial` dan `serial2`). `serial_qc_results.serial_id` menunjuk baris itu; PDF dan halaman publik menampilkan kedua nomor; "hasil terakhir" untuk nilai awal cek ulang = baris hasil terbaru milik `serial_id` itu.
2. Hubungan dengan alur Serial yang ada: form adalah LAPISAN di atas alur yang ada, bukan pengganti. Lolos pada serial baru = status `good` seperti sekarang. Tidak lolos pada serial baru = serial dibuat langsung `reported` lewat jalur laporan yang ada (`reportNew`/laporan banyak unit); dialog laporan wajib untuk baris Tidak lolos dan tidak dapat dilewati (membatalkannya berarti baris itu tidak disimpan, draft utuh). Cek ulang lolos tetap lewat aksi `recheck`/`recheck_pass` yang ada (status, stok stiker, pindah BU) dan form hanya menambah hasilnya; cek ulang Tidak lolos memakai jalur `recheck_fail`/lapor rusak yang ada.
3. Stiker dan stok: Tipe berform tetap mencentang stiker seperti sekarang. Urutan di dialog: form, foto bukti, stiker, lalu Lolos/Tidak lolos.
4. Pembuka tautan yang sudah login: klien membaca sesi; bila serial itu terbaca (BU saat ini atau riwayat BU, sama dengan `canReadSerial`) diarahkan ke detail Serial; bila tidak punya hak atau tidak login, tetap melihat halaman publik terbatas yang sama.
5. Token tetap SAMA walau PDF dibuat ulang (barcode tercetak tidak boleh mati); token disimpan mentah (akses DB sudah berarti akses data). Hanya "Cabut tautan" yang mematikan token; PDF yang sudah ada tetap dapat diunduh pengguna berhak, tetapi barcode di dalamnya tidak lagi membuka halaman publik.
6. Job PDF baru jalan setelah semua foto bukti entry itu berstatus `done` atau `failed`; foto `failed` dilewati dengan catatan "foto tidak tersedia" di PDF. Mengunggah ulang foto yang gagal memicu pembuatan ulang PDF otomatis (token tetap).
7. Versi usang: server menerima versi form yang barisnya masih ada, juga bila form sudah dinonaktifkan atau dihapus sesudah scan (versi tidak pernah dihapus). Form nonaktif atau terhapus tidak lagi dipakai untuk scan baru: Tipe yang tertaut ke form nonaktif tercatat seperti Tipe tanpa form.
8. Batas builder (konstanta di `shared/`, dijaga tes): maks. 60 isian per form, 30 opsi per isian, label 200 karakter, bantuan 500 karakter, jawaban teks panjang 2.000 karakter. Isian Lulus/Gagal per butir dapat diberi catatan opsional; nilainya tidak memengaruhi hasil akhir (hasil akhir dipilih pengguna).

## 9. Keputusan tambahan pemilik produk (2026-12-17)

12. Desktop: Tipe berform harus dapat dicatat di aplikasi desktop, dan definisi form harus tersimpan offline di desktop agar selaras dengan web (bagian 5.9).
13. Impor dan ekspor `.qcsn` membawa nilai form. Bila versi form di berkas berbeda dari versi terbaru, pengguna diberi peringatan dan harus mengisi ulang sebelum menyimpan (bagian 5.9).
14. Halaman publik menampilkan foto bukti (selain jawaban dan hasil); foto juga ada di PDF.

## 5.9 Desktop offline, impor/ekspor `.qcsn`, dan jalur lain (keputusan 12 dan 13)

- Katalog offline desktop (`/api/desktop/catalog`, kontrak `shared/desktop-catalog.ts`) bertambah: daftar form aktif beserta versi terbaru dan definisinya, dan tiap item katalog membawa `qcFormId`. `catalog-sync` yang ada (ETag, berkas sementara, potret baru menggantikan lama hanya setelah utuh) dipakai ulang. Bentuk jembatan desktop bertambah (kanal baru atau data katalog yang lebih kaya); naikkan `BRIDGE_VERSION`, dan `UI_MIN_BRIDGE_VERSION` dinaikkan hanya bila UI web wajib memakai fungsi baru itu (pelaksana memutuskan).
- Catat Serial di dialog Country Lock memakai `RecordPage` yang sama dengan web, jadi pengisian form di desktop memakai komponen yang sama, dengan definisi dari katalog offline. "Offline" di sini berarti mengisi form dan menyimpannya ke draft lokal (SQLite) tanpa jaringan; Simpan tetap membutuhkan server (sama dengan Catat Serial sekarang, yang tidak diantrekan). Tanpa katalog tersinkron, Tipe berform tidak dapat dicatat (sama dengan aturan Country Lock sekarang).
- Draft (web localStorage dan desktop SQLite) menyimpan `qcForm` per baris termasuk `versionId`; batas ukuran draft (`DRAFT_MAX_BYTES`) dihitung ulang dengan data form.
- Ekspor `.qcsn` (`qc-sn-batch`) membawa per baris `qcForm = { formId, versionId, versionNumber, answers, verdict, failNote }`; format naik versi dengan field baru opsional (berkas lama tetap sah), checksum kanonik mencakup field baru, validator murni `shared/serial-file.ts` diperluas.
- Impor `.qcsn`: bila `versionId` baris sama dengan versi terbaru form Tipe itu, nilai masuk apa adanya. Bila berbeda (atau form sudah dilepas/diganti), nilai yang cocok menurut `fieldKey` dibawa sebagai nilai awal, baris diberi penanda "Form berubah, isi ulang" dan TIDAK dapat disimpan sebelum pengguna membuka dan mengonfirmasi/mengisi ulang formnya (seperti perilaku nilai awal cek ulang pada 5.5).
- Inject Country Lock: baris yang dibuat inject pada Tipe berform masuk draft tanpa jawaban form dan harus melengkapi form sebelum Simpan (alur sama dengan baris draft lain pada Tipe berform).
- Keluar Gudang (`serialwh`) TIDAK memakai form QC: serial dicatat gudang bukan hasil inspeksi QC (pilihan perancang, belum dikonfirmasi pemilik; kalau mau, jadikan tugas terpisah).

## 10. Log keputusan pemilik

- **Keputusan 1–11 (2026-12-17):** lihat bagian 3 (terimplementasi di `feat/serial-custom-form`, dengan catatan penyesuaian di bagian 11).
- **Keputusan 12–14 (2026-12-17):** lihat bagian 9 — desktop offline katalog Form QC, impor/ekspor `.qcsn` membawa form dengan isi ulang saat beda versi, dan foto bukti di halaman publik (terimplementasi di `feat/serial-custom-form`).
- **Persetujuan desain mockup (2026-12-18):** pemilik produk menyetujui desain visual mockup dan implementasi dikerjakan di cabang `feat/serial-custom-form`.
- **Keputusan pemilik 2026-12-18 — baris Tidak lolos (bagian 8 butir 2 dikuatkan):** dialog laporan rusak WAJIB untuk baris Tidak lolos pada Catat Serial dan tidak punya tombol "Lewati"; membatalkan dialog berarti baris itu tidak disimpan (draft utuh). Serial Tidak lolos lahir langsung `reported` bersama laporannya secara atomik. Ini menggantikan perilaku implementasi awal (serial tersimpan `good` dahulu, dialog dapat dilewati). Alasan: unit yang gagal QC tidak boleh tersimpan sebagai sehat.
- **Keputusan pemilik 2026-12-18 — font PDF:** cukup Helvetica WinAnsi, tanpa font Unicode ter-bundle (bagian 5.6 diubah). Karakter di luar WinAnsi diganti `?`.
- **Keputusan pemilik 2026-12-18 — Butir D ditutup (opsi 2 diperluas):** cek ulang untuk Tipe berform dapat dilakukan di Catat Serial DAN lewat aksi di detail Serial; dialog aksi `recheck`/`recheck_pass`/`recheck_fail` di detail Serial ikut membawa pengisian Form QC dan menulis hasil serta PDF seperti Catat Serial.
- **Keputusan pemilik 2026-12-18 — Keluar Gudang/Catat Gudang (menggantikan catatan sebelumnya yang menyebut Keluar Gudang tidak memakai Form QC):** serial yang ditambahkan dari Riwayat Gudang tidak WAJIB mengisi Form QC saat dicatat; cukup peringatan agar tim QC mengisi form (mirip wajib foto: penanda "Butuh form QC" di daftar Serial dengan filter, dan peringatan di form Catat Serial Gudang saat Item berform dipilih). Pengisian dilakukan tim QC lewat cek ulang, yang wajib form. Modul `serialwh` tidak berubah di luar penanda itu.
- **Keputusan pemilik 2026-12-18 — wajib form di semua jalur (menggantikan bagian 5.5/8 yang hanya menyebut Catat dan detail Serial):** mencatat dan cek ulang, apa pun jalurnya, satuan maupun massal, WAJIB mengisi Form QC bila Tipe tertaut ke form hidup dan aktif. Cek ulang massal dari halaman Laporan (`serialReports.actBatch` `recheck_pass`/`recheck_fail`) menampilkan form per unit berform dan hasil ditulis per unit. Cek ulang serial yang sudah ada dengan hasil Tidak lolos tidak lagi menjadi cek ulang lolos: ia masuk laporan rusak (`serialReports.create` dengan unit `existing` yang membawa Form QC) dan Catat Serial menampilkan dialog laporan wajib untuk baris itu juga.
- **Keputusan pemilik 2026-12-18 — Lapor Rusak lama:** unit baru yang dilaporkan lewat `/serial/report` TIDAK diwajibkan Form QC (sudah jelas bermasalah); Form QC wajib baru pada pengecekan hasil berikutnya (cek ulang).
- **Keputusan pemilik 2026-12-18 — pencocokan versi form:** versi form yang bukan milik form aktif Tipe itu ditolak; versi dari form nonaktif/terhapus hanya diterima bila Tipe itu tidak punya form aktif (draf basi, bagian 8 butir 7 dipersempit). Tipe yang dipindah ke form aktif lain sesudah scan harus mengisi ulang dengan form baru.
- **Keputusan pemilik 2026-12-18 — label BU di PDF:** PDF hasil cek ulang yang memindahkan BU menampilkan BU asal dan BU tujuan.

- **Keputusan pemilik 2026-12-18 — izin tautan Form QC dari form Item:** mengubah (memasang, mengganti, melepas) tautan Form QC lewat `items.save` WAJIB `qcform: edit` selain `item: edit`; nilai yang tidak berubah tetap diterima tanpa `qcform: edit`. Di web, field "Form QC" pada form Item hanya dapat diubah bagi pemegang `qcform: edit` (pemegang `view` melihatnya nonaktif). Ini menyelaraskan implementasi dengan bagian 5.2 dan menggantikan catatan selisih sebelumnya.
- **Keputusan pemilik 2026-12-18 — halaman publik:** halaman publik hasil QC menampilkan BU dan lokasi (selaras dengan PDF), selain isi yang sudah ada di bagian 5.7. Bagian 5.7 diubah.
- **Keputusan pemilik 2026-12-18 — nilai bawaan verdict:** dialog Form QC memakai "Lolos" sebagai nilai bawaan (tetap seperti implementasi; keputusan 7 dipahami sebagai: pengguna dapat mengubahnya ke Tidak lolos). Tidak diubah.
- **Keputusan pemilik 2026-12-18 — wajib foto di katalog offline:** katalog desktop membawa `proofRequired` dan `proofMin` per Tipe, sehingga aturan wajib foto ditegakkan di klien saat offline (bagian 5.9 diubah).

## 11. Catatan selisih rancangan terhadap implementasi (`feat/serial-custom-form`)

Beberapa detail berubah saat implementasi dibandingkan rancangan awal di bagian 5 dan 8 (rute lama tidak berubah; kontrak API aditif, potret `shared/api-contract.snapshot.json` menjadi 281 rute):

- **Batas draft desktop & versi jembatan (`countrylock/src/bridge-channels.ts`):** `DRAFT_MAX_BYTES` dinaikkan dari 8 MiB menjadi **32 MiB** untuk menampung baris berform QC; `BRIDGE_VERSION` (19) dan `UI_MIN_BRIDGE_VERSION` (12) **tidak naik** karena tidak ada kanal jembatan baru (data form dibawa lewat payload katalog yang ada).
- **Versi berkas `.qcsn` (`shared/serial-file.ts`):** `QCSN_VERSION` tetap `1` (tidak naik versi); field opsional aditif `qcForm` (`formId`, `versionId`, `versionNumber`, `answers`, `verdict`, `failNote`) ditambahkan per baris dan dicakup dalam `qcsnCanonical`/checksum sehingga berkas lama tetap sah.
- **Nama kolom & status PDF (`server/migrations/20261218090000_qc_form.sql`):** kolom definisi di `qc_form_versions` bernama `fields_json` (bukan `definition_json`); `serial_qc_results` menyimpan `form_id` dan `version_id` (bukan `form_version_id`), `pdf_state` bernilai `pending | ready | failed` dengan `pdf_error` (bukan `queued|processing|done|failed`, `pdf_attempts`, `last_error`), serta tambahan kolom `revoked_at`, `deleted_at`, dan `deleted_by`.
- **Jenis isian builder (`shared/qc-form.ts`):** isian angka (`number`) mendukung satuan (`unit`) tanpa batas `min`/`max`; isian Lulus/Gagal per butir (`passfail`) hanya bernilai `Lulus` atau `Gagal` tanpa catatan opsional per butir.
- **Font & dependensi PDF (`server/package.json`, `server/src/modules/serial/qc-pdf/render.ts`):** server memakai `pdf-lib` dengan font bawaan Helvetica (WinAnsi; karakter kontrol/bidi dibuang dan karakter di luar WinAnsi diganti `?`) dan `uqr` untuk QR; `@pdf-lib/fontkit` beserta font Unicode ter-bundle tidak dipasang.
- **Karakter kontrol di definisi form (2026-12-18):** label, satuan, dan pilihan tidak boleh memuat karakter kontrol atau pengatur arah teks; bantuan boleh multibaris (baris baru dan tab) tetapi menolak karakter kontrol lain dan pengatur arah teks (`validateQcFields`, `shared/qc-form.ts`; hanya saat simpan, form lama yang sudah tersimpan tetap terbaca). Alasannya: PDF membuang karakter itu, dan karakter kontrol 6-byte di JSON menggembungkan muatan `qcForms.save` melewati 2 MB.
- **Batas diketahui, menunggu konfirmasi pemilik (2026-12-18):** form QC terisi terbesar secara teoretis ±360 KB per form (60 jawaban x 2.000 karakter 3-byte). Rute banyak-baris yang membawa `qcForm` per baris (`serials.saveBatch` 200 baris, `serialReports.create`/`addUnits` 100 unit) secara teoretis melewati batas JSON 2 MB bila SEMUA baris memuat form terbesar. Itu bukan skenario nyata: kernel menolak dengan 413 (tak ada tulis separuh jalan) dan klien `saveBatch` memecah kiriman menurut ukuran. Tidak ditambah batas byte baru di validator; `body.test.ts` menjaga satu form (dan `serials.act`) tetap di bawah setengah batas.

## Keputusan pemilik 2026-12-19 (revisi)

Disetujui pemilik produk. Rinci dan ruang lingkup lengkap ada pada bullet "Revisi Form QC, scanner, Barang Masuk, Gudang, dan Laporan" di `CLAUDE.md`. Ringkas: fitur Form QC dinamai "Template Form QC"; field Tipe di tab Umum; Yes/No berlabel dan berkatatan; Deskripsi Markdown; dialog pengisian 2 langkah dengan komponen Verifikasi bersama scanner; Lolos/Tidak lolos eksplisit di Catat Serial untuk semua item; Carton ID opsional, impor tanpa header, Qty/Unit per carton ke `items.box_size`, tampilan Per Serial, dan pemeriksaan gerbang saat serial dimasukkan; Catat Riwayat Gudang boleh lintas BU (Item tertaut ke salah satu BU tulis pengguna); "Tambah catatan" laporan dihapus. Butir yang menyimpang dari teks spek di atas diganti oleh keputusan ini.

## Keputusan pemilik 2026-12-20

Mockup disetujui pemilik produk: linimasa laporan di halaman detail laporan dipindah dari badan halaman ke panel kanan (aside). Urutan terbaru di atas dengan badge "Terbaru"; tiap entri ringkas dan rincian (perubahan, foto, catatan penuh) dibuka di tempat lewat "Lihat rincian". Di ponsel linimasa berada di lembar "Info" (tombol di bar atas), di bawah "Dibuat oleh"; tombol terpisah "Linimasa (N)" di dasar halaman dihapus (keputusan pemilik 2026-12-23: panel Info di ponsel hampir kosong, jadi satu tempat saja). Menggantikan butir "penempatan linimasa masih dibahas" pada keputusan 2026-12-19. Halaman publik tak berubah.

## Keputusan pemilik 2026-12-25

Diminta dan disetujui pemilik produk; rinci di `docs/superpowers/specs/2026-12-25-perbaikan-qc-form-serial-bu-design.md` bagian 2 dan 3. Halaman publik dan PDF dilihat pelanggan, jadi nama penguji, versi form, dan keterangan "Data terbatas" dibuang dari keduanya (bagian 5.6 dan 5.7 di atas sudah diubah). PDF berkop logo BU. Form QC mendapat tab Pratinjau dan tab Versi (bandingkan dan kembalikan). Teks panjang memakai editor Markdown. Daftar Serial menampilkan status PDF dan aksi massal Cetak/Unduh PDF.
