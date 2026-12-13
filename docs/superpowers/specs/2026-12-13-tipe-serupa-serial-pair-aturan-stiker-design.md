# Tipe serupa, deteksi item, serial pair, dan aturan stiker per tipe — rancangan

Tanggal: 2026-12-13. Status: menunggu persetujuan pemilik produk. Empat bagian yang saling bebas; urutan pengerjaan dan PR:
(1) kunci tipe + deteksi item, (2) aturan stiker per tipe, (3) serial pair tahap P1 (Catat Serial QC), (4) serial pair tahap P2 (Keluar Gudang).
Tiap bagian satu cabang dan satu PR (fragmen changelog server + desktop, karena menyentuh `shared/` dan `web/`).

## Tujuan dan bukan-tujuan

- Tipe yang namanya hanya beda simbol penting (`U-POE`, `U-POE+`, `U-POE++`) tidak lagi dianggap duplikat.
- Deteksi item pada catatan Serah Terima melaporkan SATU item per baris, yang paling dekat.
- Satu unit boleh punya dua nomor serial setara dalam satu catatan, untuk tipe yang ditandai.
- Jenis stiker dapat dibatasi ke tipe tertentu lewat pola wildcard include/exclude, dengan info tipe yang terdampak.
- Bukan tujuan: peran berbeda untuk dua serial (setara, urutan tidak bermakna); memeriksa kecocokan pasangan dari pola nomor (pemilik: tidak ada pola); lebih dari dua serial per unit.
- Anti-tujuan: kunci merk, customer, Postel, atau atau nama lain di tabel lain ikut berubah; satu unit pair tercatat dua kali di stok stiker.

## Bagian 1 — Kunci tipe dan deteksi item

Temuan katalog (Ubiquiti, MikroTik, VSOL): `+` bermakna pada kode tipe (`RB5009UG+S+IN`, `C53UiG+5HPaxD2HPaxD`, `U6+`); titik di antara dua angka bermakna (`USW-Flex-2.5G-8-PoE`); `-` dan spasi hanya pemisah.

- Fungsi baru `normalizeModelKey` di `shared/items.ts`: seperti `normalizeKey` (huruf kecil, selain huruf/angka/tanda gabung menjadi satu spasi) tetapi mempertahankan `+` di mana pun ia berada (`U6+`, `RB5009UG+S+IN`, `U-POE++`) dan `.` hanya bila berada di antara dua angka (`2.5G`); `.` lain tetap pemisah. `normalizeKey` TIDAK berubah (dipakai merk, customer, Postel, dan lain-lain).
- `itemKey(brand, model)` memakai `normalizeModelKey` untuk bagian tipe; kunci nama lain item (`item_alias_keys`) dan pencarian/saran tipe juga. `compactKey` di `item-detect.ts` memakainya.
- Data lama: `items.key` dan `item_alias_keys.key` yang berubah dihitung ulang saat server start (pola `backfill...` yang sudah ada, idempoten, tanpa migrasi SQL; kunci baru lebih halus sehingga tak ada bentrokan baru). Kolom `items.model_compact` (kunci rapat tipe) ditambahkan di bagian 2, diisi pada backfill yang sama.
- Deteksi per baris (`detectItemsInNote`, `classifyNoteLines`): hanya SATU item per baris. Baris dinormalisasi dan dirapatkan; semua Item dicocokkan (merk+tipe; tipe saja hanya bila tipenya unik di katalog, seperti sekarang); pemenang = kecocokan terpanjang; seri antar Item berbeda: posisi paling kiri, lalu merk+tipe mengalahkan tipe saja, lalu nama. Penanda `ambiguous` tetap seperti sekarang (hanya bila kunci cocok identik dipakai lebih dari satu Item). `lines` per Item = jumlah baris yang dimenangkannya. `classifyNoteLines`: sebuah baris hanya milik pemenangnya, jadi untuk Item lain baris itu `other`, bukan `matched`. Batas minimal panjang rapat (4) tetap.
- Matriks uji (`shared/item-detect.test.ts`, `shared/items.test.ts`): `U7-Pro-Max` dengan {U7-Pro, U7-Pro-Max} → hanya Max; `U7 Pro` → U7-Pro; `u7pro max 2 unit` → Max; `U-POE++ 5 pcs`, `U-POE+`, `U-POE` dengan {U-POE, U-POE+, U-POE++} → masing-masing tepat satu; `Ubiquiti U7-Pro-Max` dengan dua merk bertipe sama → merk yang disebut menang; tanpa merk → tidak terdeteksi (tipe tidak unik, perilaku sekarang); `U7-Pro` dan `U7-Pro-Max` di dua baris → keduanya; `C53UiG+5HPaxD2HPaxD-US` vs tanpa `-US`; `2.5G` vs `25G`; baris kosong/terlalu pendek; tes simpan item `U-POE` lalu `U-POE+` tidak lagi `CONFLICT`.

## Bagian 2 — Aturan stiker per tipe (include/exclude)

Pendekatan yang dipertimbangkan: (a) pola di jenis stiker saja pada nama tipe; (b) daftar kondisi bermedan terdaftar (dipilih); (c) pilih tipe satu per satu. (c) tidak praktis untuk ratusan tipe; (a) tidak fleksibel; dipilih (b).

- Kolom baru `sticker_types.item_filter` (JSON teks, kosong = tanpa batas), expand-only. Bentuk: `{ include: Cond[], exclude: Cond[] }`, `Cond = { field, pattern }`.
- Medan terdaftar di satu registri `shared/item-match.ts` (menambah medan baru = satu entri): `model` (Tipe), `brand` (Merk), `brandModel` (Merk+Tipe), `alias` (nama lain; cocok bila salah satu cocok), `firmware` (kode firmware). Pola: huruf besar/kecil dan pemisah diabaikan (dinormalisasi seperti kunci tipe), `*` = nol atau lebih karakter, cocok PENUH (`POE*` tidak cocok `U-POE`; `*POE*` cocok). Contoh: `U-POE*`, `POE*`, `*Omni*`.
- Aturan: item memenuhi bila (include kosong ATAU cocok salah satu include) DAN tidak cocok exclude mana pun. Exclude menang.
- Berlaku untuk jenis aturan `bu` dan `none` pada SEMUA jalur: penanda instruksi (`stickersForType`, ditambah konteks item), stiker otomatis (`automaticStickersOf` menerima item, bukan hanya BU), stiker berlaku per serial (`applicableStickersOf`), katalog desktop, dan filter `items.list` (cermin SQL `instructionFilterSql` dengan `LIKE` pada kolom rapat `items.model_compact` + kunci merk/nama lain/firmware rapat; tes kesepakatan `instruction-list.test.ts` diperluas). Jenis sistem (`group`) tidak memakai filter.
- Validasi: maks. 20 kondisi per daftar, pola maks. 100 karakter, pola tanpa huruf/angka selain `*` ditolak. Hanya pengguna dengan hak mengubah jenis yang dapat menyimpan.
- Info terdampak: rute baca baru `stickerTypes.affectedItems` (POST, menerima filter yang BELUM disimpan): jumlah item yang memenuhi, jumlah yang dikecualikan, dan daftar maks. 100 (Merk + Tipe, penanda "dikecualikan oleh <pola>"), terbatas pada item yang boleh dibaca pemanggil dan item hidup. Form Jenis stiker menampilkan editor kondisi (Select medan + input pola + tambah/hapus) dan panel "Tipe terdampak" yang diperbarui dengan jeda ketik. Pada daftar jenis, kolom/ keterangan "Dibatasi ke N tipe".

## Bagian 3 — Serial pair, tahap P1

Pendekatan yang dipertimbangkan: (A) kolom `serial2` di `serials` (tak ada keunikan lintas-kolom lewat indeks); (B) tabel `serial_numbers` berisi SEMUA nomor unit dengan satu indeks unik; (C) dua catatan terhubung (menggandakan status, stok, dan riwayat; bertentangan dengan "satu unit satu catatan"). Dipilih (B).

- `items.serial_count` TINYINT NOT NULL DEFAULT 1 (1 atau 2), field "Serial per unit" (Select) di form Item; `ItemDto`/`SaveItemInput` aditif.
- Tabel `serial_numbers (serial_id, slot 1|2, serial, deleted_at, deleted_by)`, PK `(serial_id, slot)`, indeks unik `(serial, deleted_at)` (satu indeks menjaga keunikan lintas-slot dan lintas-unit). `serials.serial` tetap berisi nomor slot 1 (cermin; kode lama tetap berlaku). Diisi ulang idempoten saat start untuk semua catatan lama (pola `backfillSerialBusinessUnits`); dibuat bersyarat seperti `ensureSerialUniqueIndex` bila ada ganda. Hapus dan pulihkan serial menandai baris `serial_numbers` bersama induknya (`softDeleteWithChildren`/`restoreWithChildren`); pulihkan menolak bila SALAH SATU nomor sudah dipakai catatan hidup lain.
- Penulisan: `serials.saveBatch` baris menerima `serial2?`; wajib bila `items.serial_count = 2` pada pencatatan baru, ditolak bila item bernilai 1; kedua nomor dinormalisasi, tidak boleh sama, dan masing-masing tidak boleh dipakai catatan hidup lain (galat menyebut nomor yang bentrok). Edit (`serials.update/updateBatch`) boleh mengisi/mengganti nomor ke-2; unit yang sudah berpasangan tidak boleh kembali ke satu nomor. Item pair lama yang baru ditandai tetap sah dengan satu nomor dan dilengkapi lewat Ubah. `.qcsn`: field opsional `serial2` (versi berkas tetap 1; berkas lama tetap terbaca).
- Pencarian: satu fungsi `loadSerialRowByNumber` menggantikan `loadSerialRowBySerial`; semua lookup (`lookup`, `lookupMany`, `recheckExistingSerial`, `reportNew`, daftar `serials.list` berfilter nomor dan awalan, daftar Laporan) mencocokkan nomor MANA PUN. `SerialExistingDto` membawa `serials: string[]` dan peta draf berkunci setiap nomor. Memindai dua nomor dari dua unit berbeda pada satu baris = galat jelas "Dua nomor ini milik unit berbeda".
- DTO: `SerialDto`/`SerialSummaryDto` aditif `serial2` (kosong bila tak berpasangan); tabel/kartu/detail/laporan/surel/halaman publik/cap foto bukti menampilkan "SN1 / SN2". Jumlah unit di dasbor tetap dihitung per catatan. Stok stiker dipotong SEKALI per unit.
- Pencatatan (keputusan pemilik 2026-12-13: TANPA kolom tambahan di tabel; kolom Serial tetap satu; mockup `mockup-serial-pair.html` disetujui pemilik): untuk item pair, sel Serial berisi dua field berjejer (SN 1 dan SN 2) dalam kolom yang sama; satu baris = satu unit. Pemindai fisik dan kamera mengisi slot kosong berikutnya menurut mode yang dipilih pengguna dan diingat per pengguna: **Berpasangan** (A1, B1, A2, B2, ...) atau **Per kolom** (A1..An lalu B1..Bn; scan beralih ke kolom SN 2 lewat tombol "Mulai kolom SN 2"). Petunjuk "berikutnya: baris N, SN k" dan penghitung pasangan belum lengkap; baris belum lengkap bertanda dan Simpan ditahan sampai semua baris lengkap; field dapat diedit langsung; tombol Simpan menghitung unit. Tanpa pemeriksaan kecocokan pasangan (tidak ada pola nomor). Draf lama (localStorage dan SQLite desktop) tetap terbaca (`serial2` opsional).
- Tempel dari Excel (permintaan pemilik 2026-12-13; contoh: dua baris `V25102109790<TAB>V25102109791` dan `V25102109792<TAB>V25102109793`): satu fungsi murni baru di `shared/serials.ts` (`splitSerialPairInput(text, serialCount)`; `splitSerialInput` lama tak berubah) memecah baris lalu sel per TAB (Excel menyalin sel dipisah tab dan baris dipisah baris baru; tab di ujung baris diabaikan). Aturan untuk item pair: baris berisi tepat dua sel = SATU unit lengkap (sel 1 jadi SN 1, sel 2 jadi SN 2), tidak tergantung mode scan dan tidak mengisi slot kosong baris lain; baris satu sel mengikuti mode scan seperti scan biasa; baris lebih dari dua sel, dua sel yang sama, atau pasangan yang salah satunya sudah ada di draf ditolak SEBAGAI SATU BARIS (tidak setengah masuk) dan dilaporkan di daftar ditolak dengan alasannya. Untuk item bukan pair, baris dua sel dimasukkan sebagai dua serial terpisah dengan peringatan "Terdeteksi dua kolom, tetapi Item ini tidak berpasangan" (pilihan perancang). Berlaku di kolom scan Catat Serial, kolom scan Catat WH (baris dua sel mencari unit lewat salah satu nomor; dua nomor milik unit berbeda = galat jelas), Lapor Rusak (dua sel mengisi SN 1 dan SN 2 saat unit belum tercatat), dan dialog wajib foto (satu baris dua sel diterima sebagai satu pasangan; lebih dari satu baris tetap ditolak "satu per kali"). Catatan: Excel dapat membuang nol di depan pada serial yang seluruhnya angka; itu tanggung jawab sumber data. Saat ini tempelan dua kolom ditolak sebagai karakter tak sah karena tab dianggap karakter kontrol.
- Dialog kamera (keputusan pemilik 2026-12-13): dialog scan biasa tetap tiga kolom (No, Serial Number, Action) dengan dua field berjejer di sel Serial Number untuk item pair dan pilihan mode di atas tabel. Dialog wajib foto: dua langkah menjadi "Pasangan serial" lalu "Foto bukti"; kamera tetap menyala sampai kedua slot terisi; minimum foto berlaku PER PASANGAN (satu unit); cap foto memuat kedua serial.
- Lapor Rusak (keputusan pemilik 2026-12-13): satu laporan per unit; pencarian lewat nomor mana pun; serial belum tercatat dan Item bertipe pair dipilih = muncul field SN 2 (SN 1 dari hasil scan); SN 2 yang sudah dipakai unit lain memblokir tombol dengan pesan yang menyebut unit pemiliknya.

## Bagian 4 — Serial pair, tahap P2 (Keluar Gudang)

Dikerjakan setelah P1 dipakai. Scan nomor mana pun di Catat Serial WH menemukan unit; unit baru dari WH untuk item pair meminta kedua nomor (mode scan yang sama); `warehouse_dispatch_serials` menyimpan kedua teks nomor (kolom `serial2` aditif) dan tabel riwayat/stok ready/salinan clipboard menampilkan keduanya; pesan galat per baris memakai id baris, bukan pencocokan teks.

## Keputusan perancang (dapat dibantah pemilik)

- Rilis: P1 dan P2 digabung ke `dev` berurutan dan baru dibawa ke production bersama; selama di staging, Catat Serial WH untuk item pair boleh belum lengkap.
- `serials.reportNew` pada item pair meminta kedua nomor. Cek ulang lewat satu nomor menemukan unit dan TIDAK mewajibkan nomor ke-2.
- Inject Country Lock pada item pair menghasilkan baris draf dengan nomor ke-2 kosong; baris itu bertanda belum lengkap dan Simpan menolaknya sampai nomor ke-2 diisi.
- `items.serial_count` 2→1 ditolak (`CONFLICT`) selama ada unit hidup yang sudah punya dua nomor.
- Info "tipe terdampak" = item hidup yang terbaca pemanggil dan lolos filter; BU stiker tidak dihitung (jenis tidak punya BU, stikernya yang punya). Penanda jenis yang sudah ada pada item yang kini dikecualikan menjadi tanpa stiker (`resolved` kosong); jenis tetap ditawarkan sebagai sasaran penanda baru (hasilnya kosong).
- Jenis `none` tidak menjadi stiker otomatis (`automaticStickersOf` tetap hanya jenis `bu` bertanda `applies_to_all_items`); filter berlaku di jalur yang sudah memakai jenis itu.
- Kolom rapat untuk alias, merk, dan nama lain di SQL boleh berupa kolom tambahan expand-only atau `REPLACE(key,' ','')`; pilihan bagi pembangun menurut hasil ukur kinerja `items.list`.

## Risiko dan catatan

- Backfill kunci tipe dan `serial_numbers` berjalan saat start; dicoba dulu terhadap salinan `qc_dev`. Rollback image sebelum bagian 1 membaca kunci lama (item ber-`+` dapat bentrok sementara); dicatat di `docs/ci-cd.md`.
- Pencocokan pola di SQL (`LIKE`) harus lolos tes kesepakatan dengan fungsi murni; karakter `%`, `_`, `\` dalam pola di-escape.
- Hal yang diserahkan ke pembangun: bentuk UI editor kondisi, nama kolom tepat, urutan langkah migrasi/backfill, dan teks pesan galat.
