# Laporan Rusak banyak unit (satu LP, banyak Serial Number) — rancangan

Tanggal: 2026-12-16. Status: disetujui pemilik produk (2026-12-16).
Menggantikan bagian yang bertentangan di `2026-11-14-serial-laporan-rusak-design.md` (butir 37c "lapor rusak satu serial
per laporan; lapor massal ditunda") dan aturan "satu laporan = satu serial" di bullet Serial Number tahap 5b `CLAUDE.md`.

## 1. Maksud

Hari ini satu laporan rusak (nomor `LP/<kode BU>/YYMM-iiii`) memuat tepat satu Serial Number: `/serial/report` hanya
menerima satu serial, dan `serial_cases.serial_id` mengikat satu laporan ke satu unit. Pemilik ingin **satu pelaporan
memuat banyak baris Serial Number di bawah SATU nomor LP**, agar pengguna mudah melaporkan banyak unit sekaligus.

Alasan bisnis belum dinyatakan eksplisit oleh pemilik; asumsi kerja (bukan keputusan pemilik): kerusakan sering datang
berkelompok (mis. satu retur atau satu kiriman) dan melapor satu per satu lambat serta memecah satu kejadian ke banyak LP.

## 2. Keputusan pemilik (2026-12-16)

1. Satu nomor LP berisi banyak unit (bukan sekadar input massal yang menghasilkan banyak LP).
2. LP adalah **wadah**; tiap unit tetap punya status dan alurnya sendiri (Kirim, Terima, Diagnosis, Cek ulang, Rusak).
   Unit dalam satu LP boleh berbeda nasib.
3. Catatan: **satu catatan global** per LP (wajib) dengan fitur **mention** ke Serial Number yang ada di laporan itu, dan
   **catatan kerusakan per unit** (opsional) yang diisi langsung di tabel daftar serial laporan.
4. Selama LP terbuka, unit boleh **ditambah** dan **dikeluarkan**.
5. Unit hanya boleh dikeluarkan selama unit itu masih **Dilaporkan dan di QC** (belum dikirim ke servis). Setelah di
   servis, jalannya Selesai lalu Cek ulang lolos, atau Rusak.
6. Daftar Laporan punya sakelar **Per laporan / Per unit**; bawaan Per laporan.
7. Pendekatan teknis: **cara 1** — tabel induk LP baru; baris `serial_cases` yang ada menjadi "unit dalam LP" (§4).
8. Catatan kerusakan per unit memakai editor Markdown Tiptap (`WysiwygEditor`), bukan teks satu baris.
9. Pencarian mention (`@`) pada catatan mendukung Serial Number (SN 1 / SN 2) maupun tipe/merk Item, termasuk kata kunci yang mengandung spasi.
10. Form Lapor Rusak tidak memiliki field Lokasi di header; Lokasi untuk unit baru cukup diisi per baris dan otomatis terisi dari lokasi aktif pengguna di header bila tepat satu (atau satu-satunya lokasi yang dapat dipilih, pola `lockedLocationOf`).
11. Semua dialog yang menampilkan daftar unit (aksi massal, tambah unit, keluarkan unit, catatan unit, lampiran foto unit) wajib mencantumkan Serial Number beserta tipe Item-nya.
12. **Foto dipisahkan dari catatan** (baik catatan global maupun catatan per unit berupa Markdown tanpa gambar). Disediakan **field foto tersendiri** di tingkat laporan (LP) dan **tombol lampirkan foto per baris serial**.
13. **Masa berlaku tautan publik LP:** berlaku selama LP masih terbuka sampai 60 hari (akhir hari WIB, waktu server saat unit terakhir selesai) setelah LP selesai.
14. **Hapus serial (`serial: manage`) yang masih menjadi unit aktif pada LP terbuka ditolak** dengan pesan dan konfirmasi yang jelas ("Keluarkan dari laporan atau selesaikan dulu").
15. Lampiran foto per baris serial juga dikumpulkan di area **Lampiran foto laporan** dengan badge **`Tipe · Serial`**, sehingga semua foto laporan dapat dilihat di satu tempat tanpa membuka tiap baris satu per satu.
16. Pada form membuat laporan (`/serial/report`), kotak **Catatan laporan** dibuat **menempel di bawah (`sticky bottom`)** dengan ukuran tinggi terbatas agar tetap terlihat saat men-scroll baris serial dan tidak menutupi setengah layar.
17. Pada dialog aksi yang memuat daftar unit (aksi massal, keluarkan unit), daftar unit ditampilkan sebagai **chip/badge `Tipe · Serial` dengan tombol `×`** untuk menghapus unit dari daftar aksi langsung di dalam dialog.
18. Pada form membuat laporan, field **Business Unit** terisi otomatis dan **dikunci** begitu sudah ada minimal satu entri Serial Number di tabel (terbuka kembali jika daftar dikosongkan).
19. **Catatan global dan lampiran foto global tetap dapat diubah setelah LP dibuka** (selama LP terbuka) untuk koreksi kesalahan, dengan riwayat perubahan tercatat di riwayat LP dan log audit.
20. Pada dialog aksi massal servis (**Update Servis / Diagnosis**), daftar unit terpilih ditampilkan sebagai **tabel**: setiap baris boleh memilih **tahap/hasil berbeda** (`Diagnosis`, `Sedang diperbaiki`, `Selesai, kembalikan ke QC`, `Rusak`) dalam 1 kali kirim (dilengkapi pengisi cepat "Terapkan tahap ke semua"), mengisi **catatan per baris** (editor Tiptap Markdown tanpa gambar), dan menghapus baris dengan tombol `×`, disertai **catatan global aksi** (`WysiwygEditor` tanpa gambar + mention `@`) di bawah tabel.
21. Pada tabel aksi massal servis tersebut, **lampiran foto per baris diizinkan** (maks. 5 foto per baris per kejadian; pemilik berkas tetap satu serial, `owner_type = 'serial'`, `owner_id = serialId`).
22. Hak **mengubah catatan laporan, foto laporan, catatan kerusakan unit, dan foto kerusakan unit selama LP terbuka** diberikan kepada **tim QC dan tim servis** (`serial: edit` atau `serialservice: edit` pada BU LP), dengan setiap perubahan tercatat di riwayat LP dan/atau log audit.

## 3. Tujuan, bukan tujuan, anti-tujuan

Tujuan:
- Melapor N unit (maks. 100) dalam satu kirim, dengan scan/kamera/tempel Excel seperti Catat Serial.
- Menangani unit LP secara massal (aksi untuk banyak unit berstatus sama) tanpa kehilangan riwayat per unit.
- Laporan lama tetap sah dan tampil sebagai LP satu unit.

Bukan tujuan:
- Mengubah mesin transisi `shared/serial-flow.ts` (status, kustodi, aturan per unit tetap).
- LP lintas BU.
- Memindahkan unit antar LP secara langsung (keluarkan lalu tambahkan ke LP lain).
- Mengubah arti widget dashboard yang ada.

Anti-tujuan (gagal walau "jalan"):
- Riwayat serial atau kejadian dihapus/ditulis ulang saat unit dikeluarkan (kejadian `serial_events` append-only).
- Unit yang belum pernah diperiksa QC tampil "Lolos" karena dikeluarkan dari laporan.
- LP terbuka tanpa unit aktif yang menggantung selamanya.
- Tim servis kehilangan unit yang sedang ia pegang karena QC mengubah isi LP.
- Rollback image memutus data (lihat §9).

## 4. Pendekatan

Dipertimbangkan:
1. **Tabel induk LP + `serial_cases` tetap per unit (DIPILIH).** Tabel baru `serial_reports` (nomor LP, BU, catatan
   global, buka/tutup, pelapor); `serial_cases` mendapat `report_id`, catatan unit, dan penanda dikeluarkan. Mesin alur
   (`act.ts`), `serials.open_case_id`, `serial_events.case_id`, surel, cek ulang, dan widget dashboard tetap per unit.
   Kekurangan: status tertutup induk harus diperbarui dalam batch yang sama dengan aksi unit; dua konsep bernama mirip.
2. `serial_cases` menjadi LP + tabel unit baru. Id laporan = id LP, tetapi semua kolom per unit pindah sehingga alur,
   surel, cek ulang, soft delete, dan dashboard ditulis ulang; risiko jauh lebih besar untuk hasil yang sama. Ditolak.
3. Tanda kelompok di atas banyak LP. Bertentangan dengan keputusan 1. Ditolak.

Istilah di dokumen ini: **LP / laporan** = baris `serial_reports`; **unit laporan** = baris `serial_cases`.

## 5. Model data (migrasi expand-only)

`serial_reports` (baru):
- `id`, `number` (unik; format tetap `LP/<kode BU>/YYMM-iiii`, nomor lama `LP-YYYYMMDD-NNN` tetap sah), `bu_id`,
  `note` (Markdown catatan global **tanpa gambar**, maks. `SERIAL_LIMITS.messageMax` = 5.000 karakter),
  `photo_ids` (JSON array id berkas foto tingkat LP, bawaan `'[]'`, maks. 10 foto; pemilik berkas baru
  `FileOwnerType = 'serialreport'`, `owner_id = reportId`, gambar saja, hak baca mengikuti hak baca LP/BU-nya),
  `opened_on`, `created_at`, `created_by`, `updated_at`.
- **Status terbuka/selesai LP TIDAK disimpan, melainkan diturunkan** dari unitnya: LP terbuka bila ada unit dengan
  `closed_on = ''`; tanggal selesai LP = `MAX(closed_on)` unit bila tak ada yang terbuka. Alasan: menghindari balapan
  dua aksi tunggal serentak pada dua unit terakhir (masing-masing melihat yang lain masih terbuka sehingga tak ada
  yang menutup LP; aksi dari detail Serial hanya menjaga baris serial, `act.ts:719-725`) dan menghindari LP yang
  "menggantung terbuka" setelah rollback (image lama menutup unit tanpa menyentuh induk). Butuh indeks
  `serial_cases (report_id, closed_on)`.
- Catatan LP tingkat laporan (aksi Catatan pada LP, "unit ditambahkan" beserta catatannya) disimpan di tabel
  append-only baru `serial_report_events` (`id`, `report_id`, `type`, `message`, `data_json` berisi id serial terkait,
  pelaku, waktu, `client_id` unik), bukan disalin menjadi N kejadian `note` per unit.
- Indeks untuk daftar per BU dan tanggal (meniru `serial_cases_bu_opened`/`serial_cases_bu_created`).

`serial_cases` (kolom baru):
- `report_id` (induk), `unit_note` (Markdown catatan kerusakan per unit **tanpa gambar**, maks.
  `SERIAL_REPORT_LIMITS.unitNoteMax` = 2.000 karakter agar payload 100 unit tetap aman di bawah batas JSON 2 MB / margin 2×), `unit_photo_ids` (JSON array id berkas foto unit, bawaan `'[]'`,
  maks. 5 foto per unit; pemilik berkas `serial`, `owner_id = serialId` — untuk serial baru, `serialId` dibuat dulu
  dalam batch yang sama lalu diklaim lewat `planAttachFiles` seperti `reportNewSerial`),
  `removed_at`, `removed_by`, `removed_reason` (unit dikeluarkan; '' = tidak).
- Unit dikeluarkan = `closed_on` diisi tanggal keluar, `outcome` = '' (tidak `good`/`broken`), `removed_*` terisi.
- `number` unit baru = `<nomor LP>#<urutan unit>` (mis. `LP/ABC/2612-0007#3`) karena indeks unik `serial_cases_number`
  tetap ada (dibutuhkan image lama). Unit hasil isi ulang laporan lama memakai nomor laporan itu apa adanya.
  `reserveCaseNumber` (cabang tanpa baris penghitung) harus menghitung nomor tertinggi dari `serial_reports`
  (dan tetap aman terhadap akhiran `#n` di `serial_cases`).

Isi ulang (backfill): tiap `serial_cases` tanpa `report_id` mendapat satu `serial_reports` dengan id baru, nomor,
BU, `opened_on`, pelapor yang sama, dan `note` = pesan kejadian `report_failure` laporan itu. Foto yang dulu
berada di dalam Markdown `report_failure` laporan lama tetap milik `serial` dan tetap dirender di tampilan baca
laporan lama (`MarkdownView`), tidak perlu dipindah ke `photo_ids`.

Pesan kejadian per unit: kejadian `report_failure` tiap unit LP baru membawa **catatan global apa adanya** (teks
Markdown tanpa gambar untuk LP baru) dan `data.reportId`. Alasan: daftar per unit, surel, dan image lama
membaca ringkasan laporan dari pesan kejadian itu (`case-list.ts:90` `report_message`), jadi setelah rollback ringkasan
tetap terisi. Catatan unit disimpan di `serial_cases.unit_note`, bukan di pesan kejadian. Riwayat gabungan LP
menampilkan kejadian ber-`client_id` batch yang sama sebagai SATU entri ("Dilaporkan · 6 unit"). Dijalankan
**idempoten saat server start** (pola `backfillSerialBusinessUnits`), sehingga kasus yang ditulis image lama setelah
rollback ikut mendapat induk saat maju lagi.

Kejadian aksi servis massal bertabel: foto per baris yang dilampirkan saat Update Servis massal disimpan pada
`serial_events.data_json.photoIds` (JSON array id berkas, maks. 5 foto per kejadian; pemilik berkas tetap satu serial,
`owner_type = 'serial'`, `owner_id = serialId`, diklaim atomik lewat `planAttachFiles` dalam batch yang sama). Bila
catatan global aksi dan catatan per baris sama-sama diisi, `serial_events.data_json` menyimpan `batchMessage` dan
`unitMessage`, sedangkan `serial_events.message` tetap memuat ringkasan teks gabungannya agar tetap terbaca utuh di
halaman detail Serial, linimasa, dan rollback ke image lama.

## 6. Perilaku

### 6.1 Membuat LP (halaman `/serial/report`)

- Form memakai tabel banyak baris bergaya Catat Serial: ketik/scan, kamera (banyak serial, bukan `cameraSingle`),
  tempel dari Excel (TAB = unit pair lengkap), mode pair Berpasangan/Per kolom (`usePairMode`), kartu di ponsel.
- Kepala form: **BU** (wajib; terisi otomatis dari baris serial tercatat pertama atau BU tunggal pengguna, dan **dikunci**
  — ikon gembok + petunjuk "Kosongkan daftar untuk mengganti BU", pola Keluar Gudang — begitu sudah ada minimal satu
  entri Serial Number di tabel; terbuka kembali bila daftar dikosongkan) dan **Tanggal** (hari ini WIB). **Tanpa** field
  Lokasi di header.
- Per baris dicari lewat `serials.lookupMany`-gaya pencarian:
  - tercatat, Lolos, kustodi QC, BU = BU LP → masuk;
  - belum tercatat → baris baru: Item (dan SN 2 bila pair) dan Lokasi wajib diisi per baris; Lokasi otomatis terisi
    dari lokasi aktif pengguna di header bila tepat satu (atau satu-satunya lokasi yang dapat dipilih, memakai helper
    `lockedLocationOf` di `web/src/modules/serial/lib/locations.ts`, tetap bisa diubah per baris bila pengguna punya
    pilihan lokasi lain). Baris baru dicatat langsung berstatus Dilaporkan (setara `serials.reportNew`, kejadian
    `recorded` ber-`source: 'report'` lalu `report_failure`);
  - laporan aktif / Rusak / status lain / BU lain / BU tak boleh ditulis → baris ditandai beralasan (tautan ke LP aktif
    bila ada; BU tak berhak hanya kode BU, seperti sekarang) dan **harus dihapus dari tabel sebelum Simpan**;
  - serial ganda dalam tabel → ditandai.
- Tiap baris di tabel memiliki:
  - Sel **Catatan unit**: ringkasan Markdown + tombol/klik untuk membuka dialog/sheet `WysiwygEditor` (**tanpa gambar**),
    agar tabel sampai 100 baris tetap ringan dan rapi (tidak merender puluhan editor Tiptap aktif sekaligus).
  - Tombol **Lampirkan foto** per baris: ikon kamera/foto + hitungan foto terlampir (maks. 5 foto per unit; memakai
    dialog unggah berkas gambar yang sudah ada).
- Di bawah tabel:
  - **Lampiran foto laporan** (opsional, field foto tersendiri bergaya `AttachmentsField`, khusus gambar): mengumpulkan
    foto global LP (maks. 10 foto) sekaligus seluruh foto yang dilampirkan per baris serial (maks. 5 foto per unit),
    masing-masing foto baris diberi badge **`Tipe · Serial`**; menghapus foto ber-badge serial dari kotak gabungan
    menyinkronkan ke barisnya, sehingga semua foto dapat dilihat di satu tempat tanpa membuka tiap baris satu per satu.
  - **Catatan laporan** (wajib, `WysiwygEditor` **tanpa gambar** + mention `@`, §6.4): di desktop dibuat **menempel di
    bawah (`sticky bottom`)** dengan tinggi dibatasi (mis. maks. ~25–30% tinggi layar, isi editor scrollable di dalam)
    agar tetap terlihat saat men-scroll baris serial dan tidak menutupi setengah layar; popover mention `@` membuka ke
    arah atas agar tidak terpotong tepi bawah layar. Di ponsel, tampil sebagai bar ringkas menempel yang dapat
    dibuka/dilipat agar tidak bertumpuk dengan papan ketik layar dan bar bawah `FormPage`.
- Simpan **atomik** (semua unit atau tidak ada), idempoten lewat `clientId` laporan; satu nomor LP dipesan lewat
  penghitung CAS (`runWithCaseNumber`). Maks. 100 unit. Sukses → halaman LP.
- Lapor rusak dari detail Serial dan dari aksi baris daftar Serial tetap ada dan menghasilkan LP satu unit; dialog
  Lapor rusak juga memisahkan catatan teks dan lampiran foto (atau memakai komponen yang selaras).
- Cek ulang gagal dari Lolos (`recheck` gagal) yang membuka laporan tetap ada dan menghasilkan LP satu unit.

### 6.2 Halaman LP (`/serial/reports/$reportId`)

- Ringkasan: nomor, BU, pelapor, dibuka, durasi, status LP (Terbuka/Selesai), ringkasan hasil ("3 Lolos · 1 Rusak ·
  1 Dikeluarkan"), catatan global (mention disorot) serta galeri **Lampiran foto laporan** di kartu catatan laporan.
  Kartu ini memiliki tombol **Ubah** selama LP terbuka untuk koreksi catatan global maupun menambah/menghapus foto
  global LP; perubahan dicatat di `serial_report_events` dan log audit (kejadian `report_failure` awal di
  `serial_events` tetap append-only). Area **Lampiran foto laporan** mengumpulkan foto global LP sekaligus seluruh
  foto unit tidak-dikeluarkan dengan badge **`Tipe · Serial`**.
- Tabel unit: Serial (SN 2 bila pair), Item, status & **ringkasan progress servis terakhir** (bila ada), posisi/lokasi,
  lama di status, **Catatan unit** (ringkasan Markdown + klik lihat/ubah lewat dialog `WysiwygEditor` selama unit aktif),
  kolom/tombol **Foto unit** (lencana jumlah foto untuk melihat galeri/lightbox dan tombol tambah/ubah foto selama unit
  aktif), hasil, dan **tombol aksi cepat per baris** (sesuai status & izin unit: mis. `Diagnosis` untuk tim servis pada
  unit berstatus servis, `Kirim`/`Cek ulang` untuk QC, plus menu `⋯` untuk Terima, Catatan, Keluarkan, dan Buka detail
  Serial) agar aksi 1 unit dapat dilakukan langsung tanpa harus mencentang baris atau pindah ke halaman Detail Serial.
  Kotak centang tersedia untuk aksi massal: unit di `SERVICE_STATUSES` (`Di servis`, `Diagnosis`, `Sedang diperbaiki`)
  boleh dicentang bersamaan **walaupun statusnya campur** untuk membuka tabel **Update Servis**. Unit dikeluarkan tampil
  redup berlabel "Dikeluarkan" beserta alasannya.
- Aksi halaman (bagi yang berhak, hanya selama LP terbuka): Tambah unit, aksi alur massal (§6.5), Catatan.
- Semua dialog yang membuka daftar unit (aksi massal, tambah unit, keluarkan unit, catatan unit, foto unit) mencantumkan
  **Serial Number beserta tipe Item**-nya: dialog **Update Servis / Diagnosis massal** memakai **tabel per baris** (Serial +
  Tipe, status kini, tahap/hasil per baris, catatan per baris, foto per baris, tombol `×` + catatan global aksi),
  sedangkan dialog aksi massal QC (Kirim ke servis / Terima di QC / Cek ulang) dan Keluarkan unit menampilkan daftar unit
  sebagai **chip/badge `Tipe · Serial` dengan tombol `×`** untuk menghapus unit dari daftar aksi langsung di dalam
  dialog.
- Riwayat: gabungan kejadian semua unit LP (kejadian ber-`case_id` unit-unit LP), tiap entri menyebut serialnya.
- Stepper per unit (`caseStepperState`) pindah ke baris/detail unit; tingkat LP memakai ringkasan.
- Tautan lama `/serial/reports/$caseId` (id unit) dialihkan (replace) ke LP induknya; `?case=` pada detail Serial
  dialihkan ke LP.

### 6.3 Tambah dan keluarkan unit

Tambah unit (hak: `serial: edit` pada BU LP; hanya LP terbuka): tabel dan aturan sama dengan §6.1 (tanpa Lokasi di
header; Lokasi per baris untuk unit baru terisi otomatis dari lokasi aktif jika 1; kolom Catatan unit lewat dialog
`WysiwygEditor` dan tombol lampirkan foto per baris), catatan singkat opsional (boleh mention), tercatat di riwayat
LP "SN… ditambahkan oleh …". Batas 100 unit tidak-dikeluarkan per LP.

Keluarkan unit (hak sama; hanya unit yang **belum pernah dikirim ke servis dalam laporan ini**, yaitu tanpa kejadian
`send` ber-`case_id` unit itu, dan kini `reported` + kustodi `qc`; sesuai alasan pemilik "tim servis belum
memegangnya". Unit yang kembali `reported` lewat Cek ulang gagal setelah servis TIDAK dapat dikeluarkan; alasan wajib,
maks. 500 karakter; dialog menampilkan unit terpilih sebagai **chip/badge `Tipe · Serial` + tombol `×`** untuk
menghapus unit dari daftar aksi langsung di dalam dialog; jika semua dihapus sehingga 0 unit, tombol kirim
dinonaktifkan):
- Unit yang sebelumnya **sudah tercatat** → status kembali `good`, `open_case_id` dikosongkan, kejadian baru
  "Dikeluarkan dari LP/…" (tipe kejadian baru, kelompok riwayat Pengecekan) membawa alasan.
- Unit yang **lahir dari laporan ini** (kejadian `recorded` ber-`data.source = 'report'` — kejadian ini ditulis dengan
  `case_id` kosong, `report.ts:184-196` — DIIKUTI kejadian `report_failure` ber-`case_id` unit laporan ini sebagai
  kejadian ke-2) → serial di-soft-delete (Hapus) dengan alasan, apa pun kejadian lain sesudahnya (`note`,
  `apply_stickers`; stok stiker yang sudah dipotong tidak dikembalikan, sama dengan Hapus biasa). Pengguna
  `serial: edit` boleh melakukannya karena ini membatalkan input laporan sendiri (panggilan perancang, §10).
  **Pulihkan** serial seperti ini DITOLAK dengan pesan "Serial ini dihapus karena dikeluarkan dari LP/…; catat atau
  laporkan ulang bila perlu" (memulihkan akan menghasilkan serial `reported` yang menunjuk unit laporan tertutup,
  `act.ts:354-356`, atau serial `good` yang belum pernah diperiksa). Mencatat ulang nomor yang sama tetap bisa karena
  serial terhapus tidak menahan indeks unik.
- Unit aktif terakhir LP tidak dapat dikeluarkan (pesan: tutup lewat Cek ulang lolos).
- Kejadian lama tetap; unit laporan ditandai `removed_*`.

### 6.4 Catatan global, catatan unit, dan mention

- Baik catatan global maupun catatan per unit menggunakan `WysiwygEditor` **tanpa gambar** (tanpa tombol/seret-lepas
  gambar di editor; foto diunggah lewat field lampiran tersendiri, §6.1).
- Ketik `@` di editor catatan global (dan catatan aksi massal / catatan LP) → menyaring unit LP berdasarkan
  **Serial Number (SN 1 / SN 2) maupun nama/tipe Item** (pada form: baris tabel yang sah).
- Dibangun di atas Tiptap + `@tiptap/suggestion` yang sudah terpasang, dengan `allowSpaces: true` agar pencarian bertipe
  yang mengandung spasi (mis. `@Tenda AX300`) tidak menutup popover, dipadukan pencocokan toleran pemisah (tanpa spasi
  seperti `@tendaax` juga cocok) serta pagar penutup otomatis (popover menutup sendiri saat tidak ada unit yang cocok
  lagi, atau saat `Esc` / baris baru) agar mengetik `@` biasa tidak mengganggu.
- Popover saran menampilkan Serial Number dan tipe Item; saat dipilih tetap menyisipkan teks Markdown biasa `@<serial>`.
  Saat ditampilkan (halaman LP, publik, surel HTML), token yang cocok dengan unit LP disorot (dan bertaut ke serial di
  aplikasi bagi yang berhak). Tanpa id internal di teks.
- Di form, mention ke serial yang tidak ada lagi di tabel ditandai dan Simpan ditahan sampai dibereskan.
- Catatan global dan lampiran foto global **dapat diubah** selama LP terbuka untuk koreksi kesalahan (perubahan dicatat
  di `serial_report_events` dan log audit; kejadian `report_failure` awal di `serial_events` tetap append-only);
  tambahan di luar koreksi tetap lewat aksi Catatan.
- Catatan kerusakan unit dan foto kerusakan unit juga dapat diubah selama unit aktif dan LP terbuka; perubahan dicatat di
  log audit (lihat §7 soal hak ubah).

### 6.5 Aksi massal dan aksi per unit di halaman LP

- **Aksi massal servis (`Update Servis / Diagnosis`) bertabel** (hak: `serialservice: edit`):
  - Dapat dipilih ketika seluruh unit tercentang berada pada `SERVICE_STATUSES` (`at_service`, `diagnosis`,
    `service_repair` — boleh campur antar ketiganya; unit berstatus `at_service` yang masih berkustodi `transit` otomatis
    tercatat diterima oleh servis saat disimpan, mengikuti `SERIAL_FLOW`).
  - Dialog berisi satu field **Tanggal** (`occurredOn`), pengisi cepat **"Terapkan tahap ke semua"** (dropdown tahap yang
    mengisi semua baris sekaligus dan tetap bisa diubah per baris), serta **tabel daftar unit terpilih**:
    - Kolom per baris: **Serial Number** (+ SN 2 bila pair) & **Item (Tipe)**, **Status kini**, **Tahap / Hasil**
      (`Diagnosis` → `diagnosis`, `Sedang diperbaiki` → `service_repair`, `Selesai, kembalikan ke QC` → `recheck`, `Rusak`
      → `broken` — boleh berbeda-beda antar baris dalam 1 kali kirim), **Catatan per baris** (ringkasan + klik buka
      dialog `WysiwygEditor` tanpa gambar), **Foto per baris** (ikon kamera + hitungan, maks. 5 foto per baris per
      kejadian, `owner_type = 'serial'`, `owner_id = serialId`, disimpan di `serial_events.data_json.photoIds`), dan
      tombol `×` untuk mengeluarkan baris dari daftar aksi tanpa menutup dialog (0 baris = tombol kirim dinonaktifkan).
    - Di bawah tabel tersedia **Catatan aksi global** (opsional, `WysiwygEditor` tanpa gambar + `@mention` serial/tipe)
      untuk keterangan umum yang berlaku bagi batch tersebut.
  - Aturan validasi `Rusak`: untuk setiap baris yang memilih tahap **Rusak**, minimal **catatan baris unit itu ATAU catatan
    global aksi** wajib terisi (sesuai `resolveAction('declare_broken')`).
  - Semua baris yang memilih **Rusak** dalam satu kali simpan ini otomatis memicu **satu surel `"Serial Number rusak"`**
    (unit dengan tahap lain tidak masuk surel).
- **Aksi massal QC** (`send`, `receive` di QC, `recheck_pass` / `recheck_fail`, hak `serial: edit`):
  - Centang unit dengan aksi yang tersedia bersama (`availableActions`/`resolveAction` per unit). Satu dialog dengan
    daftar unit terpilih tampil sebagai **chip/badge `Tipe · Serial` + tombol `×`** untuk menghapus unit dari daftar
    aksi langsung di dalam dialog (0 unit = tombol kirim nonaktif), satu catatan global (`WysiwygEditor` tanpa gambar +
    mention `@`), satu tanggal, serta field khusus aksi (lokasi servis untuk `send`, stiker per kelompok `(Item, BU)`
    seperti dialog Tempel stiker massal untuk Cek ulang).
- **Transaksi & idempotensi:** baik aksi massal servis maupun QC berjalan **atomik** maks. 100 unit (pola
  `serials.applyStickersBatch` / `runRecordBatch`), idempoten lewat `serial_events.client_id = <clientId>:<serialId>`,
  menulis satu kejadian per unit. Satu gagal = semua batal dengan pesan yang menyebut Serial Number-nya.
- **Aksi cepat 1 unit:** tombol aksi cepat di setiap baris tabel LP dan dialog aksi dari detail Serial tetap ada untuk
  menangani 1 unit langsung (dialog aksi tunggal per unit).
- **Aturan gambar pada aksi massal:** catatan global aksi massal TIDAK boleh memuat gambar (`validate.ts:704-717`: satu
  berkas hanya milik satu serial); foto pada aksi massal servis hanya diunggah melalui kolom **Foto per baris** yang
  terikat 1-ke-1 ke serial barisnya.
- LP selesai otomatis karena statusnya diturunkan (§5); tidak ada pernyataan penutup LP terpisah.

### 6.6 Daftar Laporan (`/serial/reports`)

- Sakelar **Per laporan / Per unit** (search param; bawaan Per laporan).
- Per laporan: nomor, BU, jumlah unit, ringkasan status unit aktif ("2 Di servis, 1 Dilaporkan"), hasil, dibuka,
  durasi, pelapor, ringkasan catatan. Filter **Status** tetap Aktif/Selesai dan berarti status LP (terbuka = ada unit
  terbuka; selesai = tak ada). Filter tambahan **Status unit** (pilihan banyak, status serial) = LP yang punya minimal
  satu unit tidak-dikeluarkan berstatus itu. Pencarian nomor LP atau Serial Number (EXISTS pada unit).
- Per unit: daftar sekarang (satu baris per unit laporan) + kolom LP; unit dikeluarkan disembunyikan kecuali filter
  Selesai. Ketuk baris → halaman LP dengan unit itu disorot.
- Hak baca dan filter BU sama dengan sekarang.

### 6.7 Detail Serial, surel, halaman publik, dashboard

- Detail Serial: kartu laporan di Semua Riwayat menunjuk LP induk dan menampilkan hasil unit ini.
- Surel "Serial Number rusak": satu surel per batch aksi Rusak, berbasis tata letak `server/src/core/email-layout.ts`
  (`renderEmailDocument`, `badge`, `kvTable`, `sectionHeading`, `dataTable`, `paragraph`, `moreNote`, `ctaButton`,
  `fitEmail` maks. 90 KB / `capRows` maks. 50 baris) dan `server/src/modules/serial/alert-job.ts` (tanpa gambar inline
  dan tanpa alamat surel pengguna):
  - Subjek: 1 unit = `Serial Number rusak: <SN> (<Model>, <BU>)` (tetap sama seperti sekarang); lebih dari 1 unit =
    `<N> Serial Number rusak: <Nomor LP> (<BU>)`.
  - Badan HTML & teks polos: header `QC APP`, judul `Serial Number rusak`, badge merah `Rusak` (`Rusak · N unit` bila
    lebih dari 1); `kvTable` ringkasan LP (Nomor LP, BU ber-`formatBuLabel`, Dilaporkan, Dinyatakan rusak, Oleh lewat
    `publicActorName`, Status laporan mis. `Masih terbuka · 2 unit masih diproses` atau `Selesai`); `sectionHeading` +
    `dataTable` `Unit dinyatakan rusak` (kolom: `Serial Number` termasuk SN 2 bila pair, `Item`, `Lokasi`, `Catatan
    kerusakan unit` — menampilkan ringkasan catatan pernyataan rusak per unit bila diisi pada tabel Update Servis dan/atau
    catatan kerusakan unit, serta keterangan jumlah foto unit); bagian `Catatan pernyataan rusak` (catatan global aksi
    atau pernyataan tunggal); bagian `Catatan laporan` + ringkasan total foto terlampir; tombol biru CTA `Buka laporan` +
    keterangan masa berlaku tautan; footer `Surel otomatis dari QC App.`. Waktu kirim sama dengan sekarang.
- Halaman publik `/laporan/<token>`: satu tautan per LP, menampilkan catatan global, galeri gabungan foto laporan dan
  foto unit tidak-dikeluarkan ber-badge **`Tipe · Serial`**, daftar semua unit tidak-dikeluarkan (beserta catatan unit
  dan foto unitnya), dan linimasa kejadian unit-unit LP (daftar putih DTO tetap tanpa stok/alamat surel). Rute berkas
  publik `/api/public/serial-reports/<token>/files/<fileId>` melayani berkas yang ada di `serial_reports.photo_ids`
  (`owner_type = 'serialreport'`), di `serial_cases.unit_photo_ids` unit tidak-dikeluarkan (`owner_type = 'serial'`),
  di `serial_events.data_json.photoIds` kejadian ber-`case_id` unit tidak-dikeluarkan pada LP itu (foto bukti servis
  per baris), atau dirujuk pada pesan kejadian lama milik LP itu (kompatibilitas laporan lama). Masa berlaku: token LP
  baru (`v2.<reportId>.<sig>`) tanpa tanggal tertanam; server memvalidasi berlaku selama LP terbuka sampai 60 hari (akhir
  hari WIB dari waktu server penutupan unit terakhir) setelah LP selesai. Token lama (`v1.<caseId>.<exp>.<sig>`) tetap
  sah mengikuti tanggal tertanamnya dan membuka LP induknya.
- Dashboard: widget laporan tetap menghitung per unit; unit dikeluarkan tidak dihitung.
- Hapus biasa (`serial: manage`, `serials.remove` / `serials.removeBatch`) pada serial yang masih menjadi unit aktif LP
  terbuka: ditolak server (`CONFLICT`) dengan pesan menyebut nomor LP ("Serial ini masih aktif di laporan LP/…;
  keluarkan dari laporan atau selesaikan dulu"). Di UI (dialog konfirmasi Hapus di detail Serial dan Hapus massal di
  daftar Serial), tampilkan peringatan/konfirmasi yang jelas menyebut serial yang tertahan beserta nomor LP-nya.

## 7. Izin

Di sistem saat ini tidak ada modul izin terpisah khusus untuk Laporan Rusak; alur kerja tetap memakai pembagian peran pada BU LP:
- **Tim QC (`serial: edit` pada BU LP):** membuat LP, menambah unit, mengeluarkan unit, aksi alur QC (`send`, `receive` di QC, `recheck_pass`, `recheck_fail`, `apply_stickers`), dan menulis catatan LP.
- **Tim Servis (`serialservice: edit` pada BU LP):** aksi servis (`receive` di servis, `service_diagnosis`, `declare_broken`, termasuk dialog aksi massal **Update Servis** bertabel), dibatasi pada unit berstatus `SERVICE_STATUSES` seperti sekarang, serta catatan servis pada status tersebut.
- **Koreksi catatan & foto laporan / unit selama LP terbuka (keputusan pemilik #22):** hak mengubah **catatan laporan global, foto laporan global, catatan kerusakan unit, dan foto kerusakan unit** selama LP terbuka (untuk data unit: selama unit itu juga masih aktif) dimiliki oleh **tim QC maupun tim servis** (`serial: edit` atau `serialservice: edit` pada BU LP), dan setiap perubahan dicatat di `serial_report_events` dan/atau log audit.
- **Baca:** `serial: view` atau `serialservice: view` pada BU LP seperti sekarang.

## 8. Batasan

- Expand-only; tanpa memutus image sebelumnya (pola `expand → contract`). Kolom lama `serial_cases` tetap terisi.
- `serial_events` append-only; nomor LP lewat penghitung CAS `lp:<kode BU>:<YYMM>`.
- Kit halaman wajib (`ListPage`, `ViewPage`, `FormPage`), satu tabel rute `shared/api.ts`, aturan REST `CLAUDE.md`.
- Fragmen changelog server dan desktop (perubahan `web/`/`shared/`); `CLAUDE.md` diperbarui.

## 9. Kompatibilitas dan rollback

- Rollback ke image sebelum fitur: image lama membaca `serial_cases` per unit (tetap valid; nomor unit baru berakhiran
  `#n`), mengabaikan `serial_reports`. Kasus yang ia tulis tanpa `report_id` mendapat induk lewat isi ulang saat maju lagi.
- Tipe kejadian baru "dikeluarkan dari laporan": pastikan linimasa image lama tidak rusak pada tipe tak dikenal (bila
  rusak, catat di `docs/ci-cd.md` sebagai batas rollback yang diterima atau tambahkan penanganan lebih dulu).
- Unit dikeluarkan pada image lama tampil sebagai laporan tertutup tanpa hasil.

- LP selesai diturunkan dari unit (§5), jadi rollback tidak meninggalkan LP terbuka selamanya dan tak perlu langkah
  rekonsiliasi saat start.

## 10. Panggilan perancang (bukan keputusan pemilik; mohon diperiksa)

1. Satu LP = satu BU; Item boleh campur.
2. Batas 100 unit per LP dan per aksi massal.
3. Catatan per unit disunting lewat dialog/sheet `WysiwygEditor` yang dibuka dari sel tabel (bukan puluhan editor aktif
   serentak di dalam tabel), batas 2.000 karakter (`SERIAL_REPORT_LIMITS.unitNoteMax`, menjaga payload terburuk 100 unit tetap jauh di bawah batas 2 MB).
4. Batas lampiran foto: maks. 10 foto pada field foto global LP (`owner_type = 'serialreport'`), maks. 5 foto kerusakan
   per baris serial (`owner_type = 'serial'`), dan maks. 5 foto per kejadian per baris pada tabel Update Servis massal
   (`owner_type = 'serial'`, selaras dengan batas foto bukti QC).
5. Mention disimpan sebagai teks `@<serial>`, bukan tautan ber-id; pencarian memakai `allowSpaces: true` dengan
   penutupan otomatis saat tak ada kecocokan.
6. Unit yang lahir dari laporan dan dikeluarkan = di-soft-delete (bukan menjadi Lolos), boleh oleh `serial: edit`;
   Pulihkan-nya ditolak.
7. Unit aktif terakhir tidak dapat dikeluarkan.
8. Satu surel per batch aksi Rusak.
9. Simpan LP atomik; baris bermasalah harus dihapus dari tabel dulu.
10. Catatan global, lampiran foto global, catatan kerusakan unit, dan foto kerusakan unit boleh diubah selama LP terbuka
    (unit aktif untuk data unit) oleh pemegang `serial: edit` atau `serialservice: edit` pada BU LP (keputusan pemilik
    #22), tercatat di `serial_report_events` dan/atau log audit.
11. Nomor unit baru `<nomor LP>#<urutan>`.
12. Lapor rusak dari detail Serial membuat LP baru satu unit (bukan menawarkan bergabung ke LP terbuka).
13. Status terbuka/selesai LP diturunkan dari unit, tidak disimpan.
14. Pesan `report_failure` tiap unit = salinan catatan global; catatan tingkat LP di `serial_report_events`.
15. Filter daftar per laporan: Status = Aktif/Selesai milik LP, ditambah filter Status unit.
16. Di ponsel, catatan laporan menempel di form memakai bar ringkas yang dapat dibuka/dilipat agar tidak bertumpuk dengan
    papan ketik layar dan bar bawah `FormPage`.

## 11. Diserahkan ke pembangun

Nama rute dan DTO (`serialReports.*` atau serupa), struktur berkas modul, bentuk draf form (boleh menyimpan draf per
pengguna seperti Catat), pembagian komponen tabel bersama dengan Catat Serial, detail sintaks token mention (karakter
pembatas), tata letak ponsel, pembaruan tur panduan (`data-tour`), dan urutan tahap implementasi.

## 12. Pengujian (garis besar)

Server: buat LP (campur tercatat/baru/pair; atomik; idempoten; nomor CAS serentak), tambah/keluarkan (semua cabang
status, unit lahir-dari-laporan, unit terakhir), aksi massal (hak per unit, satu gagal = batal, replay), penutupan LP
otomatis dan serentak, isi ulang idempoten termasuk kasus tanpa induk setelah "rollback", daftar per laporan/per unit
dan filter, token publik lama dan baru, surel batch Rusak, widget dashboard tanpa unit dikeluarkan.
Web: form tabel (scan, tempel, pair, penandaan baris, mention tertahan), halaman LP (aksi massal, tambah/keluarkan),
sakelar daftar, pengalihan tautan lama.

## 13. Revisi tampilan pelaporan (2026-12-17, permintaan pemilik produk)

Keputusan pemilik produk 2026-12-17 yang mengubah butir di atas bila bertentangan:

1. Istilah UI: "unit" diganti "Serial Number" di seluruh halaman, dialog, dan toast Laporan Rusak; label "global" dan "umum" dihapus (judul bagian: "Catatan laporan", "Galeri foto"; foto laporan berlabel "Laporan"). Teks "tanpa gambar inline" dibuang.
2. Detail laporan: aksi alur (Update Servis, Kirim ke servis, Terima di QC, Cek ulang lolos/gagal) tampil di header; aksi pertama yang berlaku jadi tombol utama (solid primary) dan berlaku pada Serial Number terpilih, atau semua Serial Number terbuka bila tidak ada pilihan. "Tambah Serial Number" bergaya sama dengan "Ubah laporan" (outline primary). Aksi massal memakai `BulkBar` kit (desktop: bar sticky di atas daftar; ponsel: bar bawah mode pilih) dan menyembunyikan bar bawah `ViewPage` selama ada pilihan (`hideMobileBar`).
3. Baris Serial Number: tanpa nomor laporan; kolom Catatan menampilkan isi catatan (Markdown) dan jumlah foto; satu tombol utama (aksi alur pertama) dan menu ⋯ berisi aksi alur lain, Catatan, Foto, Keluarkan. Foto dapat diseret-lepas ke baris (`FileDropZone`, unggah latar lalu `serialReports.updateUnit` berurutan dengan CAS `updatedAt`).
4. (Dicabut 2026-12-24, lihat butir 11.) Dulu "Tambah catatan" (`serialReports.note`) menempelkan teksnya ke `serial_reports.note`.
5. Ringkasan di daftar Laporan (per laporan): catatan laporan (teks polos) di atas, lalu satu baris `<SN>: <catatan>` per Serial Number aktif yang bercatatan.
6. Form Lapor Rusak: serial pair mengikuti Catat Serial (pilihan cara scan Berpasangan/Per kolom, kunci `qc.serial.pairmode:report:<email>`; pindaian berikutnya mengisi SN 2 baris pair baru yang belum lengkap).
7. Linimasa memakai rel vertikal bertitik; grid foto lebih kecil; tombol X ganda pada pratinjau foto dibuang.
8. Hasil tinjauan dan uji browser (2026-12-17): catatan tambahan dijaga di SQL terhadap batas `SERIAL_LIMITS.messageMax` (dua catatan serentak tak dapat melewatinya; pesan `VALIDATION`); ringkasan daftar dibatasi (maks. `reportSummaryMax` karakter per baris, maks. 6 baris, sisanya "+N lainnya") agar baris daftar tak membengkak; di ponsel bar bawah `ViewPage` hanya memuat dua aksi utama (`PHONE_PRIMARY_ACTIONS_MAX`), aksi utama ketiga pindah ke menu ⋯ agar tak terpotong; tombol "Ubah catatan"/"Tambah catatan" berupa ikon di layar sempit; kolom Aksi tabel menempel di kanan (sticky) agar terjangkau pada lebar tablet.
9. Keputusan pemilik produk 2026-12-17 (menjawab dua pertanyaan terbuka tinjauan): (a) catatan tambahan yang dituang ke "Catatan laporan" diberi atribusi: `**<nama penulis>** (QC|Servis, <tanggal kejadian>):` di baris pertama paragraf (tim QC atau Servis menurut hak pelaku; karakter markdown pada nama dibuang); (b) ringkasan daftar menampilkan kedua nomor untuk unit berpasangan (`<SN 1> / <SN 2>: <catatan>`). Penjaga tulis catatan kini juga memastikan masih ada Serial Number terbuka (laporan yang baru tertutup dijawab `CONFLICT`), dan unggahan foto seret-lepas mengulang sekali dengan data segar bila versi laporan basi.
10. Keputusan pemilik produk 2026-12-23 (menggantikan penempelan catatan servis 2026-12-20): catatan Update Servis hanya disimpan di kejadian (`serial_events`), tidak disalin ke `serial_reports.note` atau `serial_cases.unit_note`, sehingga tidak dapat diubah. Alasan: catatan servis adalah riwayat, dan isi basis data tidak boleh digabung. Penggabungan hanya di tampilan detail laporan: kartu "Catatan laporan" memuat catatan laporan lalu tiap Update Servis yang bercatatan (dipisah garis: pelaku dan tanggal, catatan bersama, lalu Serial Number + tahap + catatannya; Serial Number dengan tahap dan catatan sama digabung satu baris); kolom Catatan memuat catatan servis Serial Number itu. "Ubah catatan" tidak memuat catatan servis. Dialog Update Servis menampilkan catatan servis terakhir tiap Serial Number ("Servis sebelumnya", hanya baca).
11. Keputusan pemilik produk 2026-12-24: rute `serialReports.note` (`POST /serial-reports/{id}/notes`) dihapus beserta validator, layanan, dan hook web-nya; butir 4, serta aturan catatan tambahan di butir 8 dan 9(a), tidak berlaku lagi. Alasan: tombolnya sudah tidak ada sejak 2026-12-19 dan isi catatan tidak boleh digabung di basis data. Dihapus langsung tanpa tahap deprecated karena rute itu belum pernah masuk production. Kejadian `note` dan entri audit `serialreport.note` yang sudah tersimpan tetap terbaca.
