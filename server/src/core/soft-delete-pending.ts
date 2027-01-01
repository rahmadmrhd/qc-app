// Daftar tunggu tes penjaga soft delete (`soft-delete-guard.test.ts`): kemunculan `FROM`/`JOIN` ke tabel ber-soft-delete
// yang BELUM menyaring record terhapus, termasuk rujukan dinamis (`FROM ${...}`) yang tak dapat diperluas. Kunci = berkas
// relatif akar repo; nilai = `"<tabel>@<urutan kemunculan tabel itu di berkas>#<sidik literal>"` (urutan menghitung semua
// rujukan yang dipindai, tersaring maupun tidak; sidik = isi kueri, jadi mengubah atau menyisipkan kueri membuat entri
// tak cocok). Fragmen FROM tersusun (`HANDOVER_FROM`, `SERIAL_FROM`) diperluas ke tiap kueri pemakainya, jadi entri
// tercatat per pemakai. Tersisa HANYA kueri yang belum disaring dan menunggu pekerjaan berikutnya (semua fase redesain
// lain sudah selesai); pekerjaan yang membersihkannya WAJIB menghapus entri berkasnya setelah menambah penyaring
// (`${liveWhere('alias')}` di literal kueri; penyaring yang dirakit lewat larik `where.push(...)` tak terlihat pemindai,
// jadi taruh di literal). Entri yang tak lagi cocok membuat tes gagal: "entri basi". Satu kemunculan tidak boleh ada di
// sini DAN di `SOFT_DELETE_EXEMPT` (dijaga tes). Kemunculan yang sah tanpa penyaring dicatat di `SOFT_DELETE_EXEMPT`
// beserta alasan SPESIFIK per kueri (bukan teks generik yang disalin).

export const SOFT_DELETE_PENDING: Record<string, readonly string[]> = {
  // Modul item/brand membaca tabel milik modul lain (items/brands sendiri sudah disaring: lihat EXEMPT).
  'server/src/modules/item/repo.ts': [
    'item_business_units@1#1236ca45',
    'item_business_units@2#69d917f0',
    'item_business_units@3#f44ff848',
  ],
  'server/src/modules/item/service.ts': ['item_sticker_marks@1#0ea287d8'],
  // Modul sticker
  'server/src/modules/sticker/guide-repo.ts': ['users@1#21ba7e4d', 'users@2#efe68088'],
  'server/src/modules/sticker/instruction-service.ts': ['business_units@1#0ccc57c6'],
  'server/src/modules/sticker/manual-book.ts': ['manual_book_versions@1#921b68f4'],
  'server/src/modules/sticker/repo.ts': [
    'business_units@1#c2e2358a',
    'business_units@2#2023d3e3',
    'manual_book_versions@1#e7d844e9',
    'manual_book_versions@2#34832c17',
    'manual_book_versions@3#34832c17',
    'manual_book_versions@4#c92928a6',
    'manual_book_versions@5#c92928a6',
    'manual_book_versions@6#37170634',
    'manual_book_versions@7#37170634',
    'manual_book_versions@8#6e617267',
    'manual_book_versions@9#6e617267',
  ],
  // Lain-lain (modul yang membaca tabel milik modul lain: files)
  'server/src/modules/files/service.ts': ['item_business_units@1#546f26ad'],
};

/**
 * Kemunculan yang sah tanpa penyaring (mis. penjaga tulis, skrip seed, ekspor yang menyaring secara dinamis), kunci =
 * `"<berkas>#<kunci pemindai>"`, nilai = alasan.
 */
export const SOFT_DELETE_EXEMPT: Record<string, string> = {
  'server/src/modules/countrylock/repo.ts#brands@4#9dc42176':
    'Pagar hapus Merk (`brandRemoveGuardStmts`): `SELECT ... FOR UPDATE` sengaja mengunci baris Merk tanpa melihat `deleted_at` agar menunggu penulis firmware/profil yang sedang berjalan sebelum penghapusan-lunak dikomit; hanya pengunci, tak ada keputusan hak atau aturan.',
  'server/src/modules/serialwh/stock.ts#business_units@1#8c10bf2f':
    'Stok Ready menampilkan kode/nama BU pemilik kardus walau BU terhapus (BU terhapus tetap memberi hak); kardus dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/options.ts#brands@1#7bb02d8d':
    'Penampil rujukan: opsi Item menampilkan nama merk walau merk terhapus (LEFT JOIN dari item hidup aktif); tak ada keputusan hak atau aturan.',
  'server/src/modules/serialwh/options.ts#item_business_units@1#a82e00c6':
    'Anak dari item yang SUDAH tersaring (daftar id berasal dari kueri item hidup di atasnya); hanya mengambil BU tertaut item untuk label opsi.',
  'server/src/modules/serialwh/options.ts#business_units@1#7b2b82ae':
    'Pemilih SO: BU pemilik SO tampil dengan kode/namanya walau BU terhapus (BU terhapus tetap memberi hak, spek soft delete butir 9); SO dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/orders.ts#business_units@1#80737b55':
    'Ringkasan SO menampilkan kode/nama BU pemilik walau BU terhapus (BU terhapus tetap memberi hak); SO dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/orders.ts#items@1#a712a262':
    'Penampil rujukan: Riwayat pengeluaran menampilkan nama Item walau Item terhapus (LEFT JOIN); catatan historis, bukan keputusan hak.',
  'server/src/modules/serialwh/orders.ts#brands@1#a712a262':
    'Penampil rujukan: nama merk Item pada Riwayat pengeluaran tetap tampil walau merk terhapus.',
  'server/src/modules/serialwh/dispatches.ts#business_units@1#93981bde':
    'Riwayat pengeluaran menampilkan kode/nama BU walau BU terhapus (BU terhapus tetap memberi hak); dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/dispatches.ts#items@1#93981bde':
    'Penampil rujukan: Riwayat pengeluaran menampilkan nama Item walau Item terhapus (LEFT JOIN); catatan historis, bukan keputusan hak.',
  'server/src/modules/serialwh/dispatches.ts#brands@1#93981bde':
    'Penampil rujukan: nama merk Item pada Riwayat pengeluaran tetap tampil walau merk terhapus.',
  'server/src/modules/serialwh/submit.ts#serial_stickers@1#97d2488a':
    'Stiker yang sudah tertempel pada serial yang SUDAH ada: serial itu sudah lolos pemeriksaan hidup di rencana simpan (plans) sebelum kueri ini, jadi hanya anak dari serial hidup yang dibaca.',
  'server/src/modules/serialwh/dispatches.ts#business_units@2#fe798be5':
    'Riwayat pengeluaran menampilkan kode/nama BU walau BU terhapus (BU terhapus tetap memberi hak); dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/dispatches.ts#items@2#fe798be5':
    'Penampil rujukan: Riwayat pengeluaran menampilkan nama Item walau Item terhapus (LEFT JOIN); catatan historis, bukan keputusan hak.',
  'server/src/modules/serialwh/dispatches.ts#brands@2#fe798be5':
    'Penampil rujukan: nama merk Item pada Riwayat pengeluaran tetap tampil walau merk terhapus.',
  'server/src/modules/serialwh/dispatches.ts#business_units@3#cfd51a31':
    'Riwayat pengeluaran menampilkan kode/nama BU walau BU terhapus (BU terhapus tetap memberi hak); dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/dispatches.ts#items@3#cfd51a31':
    'Penampil rujukan: Riwayat pengeluaran menampilkan nama Item walau Item terhapus (LEFT JOIN); catatan historis, bukan keputusan hak.',
  'server/src/modules/serialwh/dispatches.ts#brands@3#cfd51a31':
    'Penampil rujukan: nama merk Item pada Riwayat pengeluaran tetap tampil walau merk terhapus.',
  'server/src/modules/serialwh/submit.ts#business_units@2#71a9e696':
    'Penjaga nomor riwayat: membaca kode BU pengeluaran untuk penomoran; BU terhapus tetap memberi hak dan pengeluaran dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/ready.ts#business_units@1#58e24d93':
    'Pencatatan ready menampilkan kode/nama BU walau BU terhapus (BU terhapus tetap memberi hak); dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/ready.ts#items@1#58e24d93':
    'Penampil rujukan: pencatatan ready menampilkan nama Item walau Item terhapus (LEFT JOIN); catatan historis, bukan keputusan hak.',
  'server/src/modules/serialwh/ready.ts#brands@1#58e24d93':
    'Penampil rujukan: nama merk Item pada pencatatan ready tetap tampil walau merk terhapus.',
  'server/src/modules/serialwh/ready.ts#business_units@2#029fbcaf':
    'Pencatatan ready menampilkan kode/nama BU walau BU terhapus (BU terhapus tetap memberi hak); dibatasi `bu_id` hak pemanggil.',
  'server/src/modules/serialwh/ready.ts#items@2#029fbcaf':
    'Penampil rujukan: pencatatan ready menampilkan nama Item walau Item terhapus (LEFT JOIN); catatan historis, bukan keputusan hak.',
  'server/src/modules/serialwh/ready.ts#brands@2#029fbcaf':
    'Penampil rujukan: nama merk Item pada pencatatan ready tetap tampil walau merk terhapus.',
  'server/src/modules/serialwh/repo.ts#business_units@1#223dac03':
    'Penampil rujukan: DTO serial menampilkan kode/nama BU walau BU terhapus; serial sudah tersaring liveWhere pada s.',
  'server/src/modules/serialwh/repo.ts#items@1#223dac03':
    'Penampil rujukan: serial menampilkan nama Item walau Item terhapus (LEFT JOIN); serial sudah tersaring liveWhere pada s.',
  'server/src/modules/serialwh/repo.ts#brands@1#223dac03':
    'Penampil rujukan: nama merk Item pada DTO serial tetap tampil walau merk terhapus.',
  'server/src/modules/serialwh/repo.ts#locations@1#223dac03':
    'Penampil rujukan: DTO serial menampilkan nama lokasi walau lokasi terhapus (seperti daftar Serial).',
  'server/src/modules/serialwh/repo.ts#business_units@2#4d6f3599':
    'Penampil rujukan: referensi pengeluaran selesai menampilkan kode BU pemilik SO walau BU terhapus.',
  'server/src/modules/dashboard/widgets/serial.ts#items@1#cfe93ce1':
    'Filter brand grup Serial: subkueri mencocokkan brand pada item serial APA PUN statusnya (item terhapus tetap memiliki brand serialnya; sama dengan widget Item teratas); hanya membaca brand item untuk menyaring, tak ada keputusan hak.',
  'server/src/modules/dashboard/widgets/serial.ts#items@3#b3326d2d':
    'Widget Serial per brand: brand dibaca dari item serial APA PUN statusnya (item terhapus tetap memiliki brand serialnya; serial yang dihitung sudah disaring `liveWhere`); nama brand terhapus diberi akhiran "(terhapus)".',
  'server/scripts/merge-duplicate-serials.ts#business_units@1#e09896a1':
    'Penampil kode BU pada laporan operator: BU terhapus tetap memberi kode (soft delete 9); skrip hanya membaca untuk tampilan.',
  'server/scripts/merge-duplicate-serials.ts#serial_events@1#f505f433':
    'Skrip operator: anak serial dipindahkan menurut id serial yang baru dipilih HIDUP dan dikunci `FOR UPDATE` di transaksi yang sama (kueri pemilih menyaring `deleted_at`; serial terhapus diabaikan penuh, keputusan pemilik 2026-11-21).',
  'server/scripts/merge-duplicate-serials.ts#serial_stickers@1#762daad2':
    'Skrip operator: anak serial dipindahkan menurut id serial yang baru dipilih HIDUP dan dikunci `FOR UPDATE` di transaksi yang sama (kueri pemilih menyaring `deleted_at`; serial terhapus diabaikan penuh, keputusan pemilik 2026-11-21).',
  'server/scripts/merge-duplicate-serials.ts#serials@3#7bf06089':
    'Skrip operator: anak serial dipindahkan menurut id serial yang baru dipilih HIDUP dan dikunci `FOR UPDATE` di transaksi yang sama (kueri pemilih menyaring `deleted_at`; serial terhapus diabaikan penuh, keputusan pemilik 2026-11-21).',
  'server/scripts/merge-duplicate-serials.ts#business_units@2#71a20bd9':
    'Penampil kode BU pada laporan operator: BU terhapus tetap memberi kode (soft delete 9); skrip hanya membaca untuk tampilan.',
  'server/src/modules/serial/stickers-batch.ts#serial_events@1#1252900d':
    'Pemeriksaan kiriman ulang Tempel stiker massal: kejadian dibaca menurut kunci idempoten `client_id` (`<clientId>:%`), serial hidup atau terhapus; keputusannya (identik = tanpa efek, berbeda atau sebagian = CONFLICT) tak boleh bergantung pada keadaan serialnya. Kiriman ulang identik dikembalikan LEBIH DULU, sebelum `loadSerialRow` (keputusan pemilik 2026-11-23), jadi serial yang kini terhapus tak menggagalkannya; kiriman baru atas serial terhapus tetap dijawab NOT_FOUND oleh pemuat baris serial.',
  'server/src/modules/serial/stickers-batch.ts#serial_events@2#7b494a16':
    'Penanda balapan kiriman ulang Tempel stiker massal: ada tidaknya kejadian berkunci `client_id` tertentu (`SELECT 1`), serial hidup atau terhapus; hanya mendeteksi permintaan lain ber-clientId sama yang berkomit di antara pemeriksaan dan penulisan.',
  'server/src/core/cas.ts#*dinamis@1#2d23e851':
    'nameGuardStmt: penjaga TULIS (SELECT ... FOR UPDATE) atas baris merk/customer yang baru dibaca penulis; hapus/pulihkan memakai soft-delete.ts. Tabel dinamis (brands|customers).',
  'server/src/modules/backup/restore.ts#*dinamis@1#4b20ad1c':
    'Pemulihan cadangan: menghitung SEMUA baris tiap tabel di skema pemulihan untuk verifikasi; baris terhapus (soft delete) memang ikut dicadangkan dan harus terhitung.',
  'server/src/core/soft-delete.ts#*dinamis@1#fd86e8cd':
    'versionGuardStmt: penjaga TULIS (SELECT ... FOR UPDATE) atas baris yang baru dibaca perencana hapus/pulihkan; menilai keadaan terhapus lewat parameter `state`, bukan lewat penyaring. Tabel dinamis.',
  'server/src/core/soft-delete.ts#*dinamis@2#29a084ed':
    'restoreWithChildren: penguncian induk (SELECT id ... FOR UPDATE) agar urutan kunci sama dengan hapus (induk dulu, lalu anak); pulihkan memang bekerja pada induk TERHAPUS. Tabel dinamis.',
  'server/src/modules/brand/repo.ts#brands@3#7a248a06':
    'Baca/tulis merk menurut id oleh pemanggil yang menilai `deletedAt` sendiri (hapus, pulihkan, status; rujukan merk item tetap sah walau terhapus).',
  'server/src/modules/brand/repo.ts#brands@5#7a248a06':
    'Baca/tulis merk menurut id oleh pemanggil yang menilai `deletedAt` sendiri (hapus, pulihkan, status; rujukan merk item tetap sah walau terhapus).',
  'server/src/modules/brand/service.ts#brands@3#7a248a06':
    'Baca merk menurut id (hidup atau terhapus) untuk hapus/pulihkan/status; pemanggil menilai `deletedAt`.',
  'server/src/modules/desktop/catalog.ts#brands@1#1d7ab4a7':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/item/repo.ts#items@2#ebd0f806':
    'Baca menurut id yang SUDAH lolos penyaring hidup di pemanggil (daftar/detail) atau perencana hapus/pulihkan yang menilai `deletedAt` sendiri; JOIN merk = nama untuk tampilan.',
  'server/src/modules/item/repo.ts#items@6#7dc4cfed':
    'Baca menurut id yang SUDAH lolos penyaring hidup di pemanggil (daftar/detail) atau perencana hapus/pulihkan yang menilai `deletedAt` sendiri; JOIN merk = nama untuk tampilan.',
  'server/src/modules/item/repo.ts#brands@1#1b357af7':
    'Baca menurut id yang SUDAH lolos penyaring hidup di pemanggil (daftar/detail) atau perencana hapus/pulihkan yang menilai `deletedAt` sendiri; JOIN merk = nama untuk tampilan.',
  'server/src/modules/item/repo.ts#items@9#eab0e51b':
    'Baca menurut id yang SUDAH lolos penyaring hidup di pemanggil (daftar/detail) atau perencana hapus/pulihkan yang menilai `deletedAt` sendiri; JOIN merk = nama untuk tampilan.',
  'server/src/modules/item/repo.ts#brands@2#eab0e51b':
    'Baca menurut id yang SUDAH lolos penyaring hidup di pemanggil (daftar/detail) atau perencana hapus/pulihkan yang menilai `deletedAt` sendiri; JOIN merk = nama untuk tampilan.',
  'server/src/modules/item/service.ts#brands@1#e236d2d5':
    'JOIN merk untuk nama tampilan/penjaga: item disaring `liveWhere` di kueri yang sama; merk terhapus tetap memberi nama (T1).',
  'server/src/modules/item/service.ts#brands@2#c9e5bc97':
    'JOIN merk untuk nama tampilan/penjaga: item disaring `liveWhere` di kueri yang sama; merk terhapus tetap memberi nama (T1).',
  'server/src/modules/item/service.ts#brands@3#c01510e4':
    'JOIN merk untuk nama tampilan/penjaga: item disaring `liveWhere` di kueri yang sama; merk terhapus tetap memberi nama (T1).',
  'server/src/modules/item/service.ts#brands@4#1d26e0dc':
    'JOIN merk untuk nama tampilan/penjaga: item disaring `liveWhere` di kueri yang sama; merk terhapus tetap memberi nama (T1).',
  'server/src/modules/item/service.ts#brands@5#1d26e0dc':
    'JOIN merk untuk nama tampilan/penjaga: item disaring `liveWhere` di kueri yang sama; merk terhapus tetap memberi nama (T1).',
  'server/src/modules/serial/service.ts#brands@1#375e12c5':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/brand/service.ts#items@1#b51020fe':
    'Ganti nama merk: mengunci (FOR UPDATE) dan menurunkan ulang `items.key` SEMUA item merk itu, termasuk yang terhapus (T4: kunci item terhapus ikut berubah agar tetap konsisten saat dipulihkan).',
  'server/src/modules/serial/proof/attach.ts#items@1#b355d3af':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/proof/attach.ts#brands@1#b355d3af':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/item/repo.ts#brands@3#66854c46':
    'Penjaga TULIS (SELECT ... FOR UPDATE) atas baris merk yang baru dibaca penulis; menilai `deleted_at` lewat parameter `chosenNow` (merk baru wajib hidup, rujukan tersimpan tetap sah).',
  'server/src/modules/postel/items.ts#brands@1#fbdbcd86':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/postel/items.ts#brands@2#17f8c82a':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/postel/items.ts#items@3#4a02043e':
    'Penampil rujukan: daftar anggota catatan/konfigurasi menampilkan item terhapus bertanda (`deleted`); semua turunan dan hitungan memakai pembaca yang menyaring item hidup.',
  'server/src/modules/postel/items.ts#brands@3#4a02043e':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/postel/items.ts#items@4#8b7dfc72':
    'Penampil rujukan: daftar anggota catatan/konfigurasi menampilkan item terhapus bertanda (`deleted`); semua turunan dan hitungan memakai pembaca yang menyaring item hidup.',
  'server/src/modules/postel/items.ts#brands@4#8b7dfc72':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/postel/items.ts#items@5#02e2a2d0':
    'Baca menurut id: pemanggil menilai `deleted` sendiri (item terhapus hanya sah bila sudah terpasang, rujukan tersimpan T1; pemilihan baru menolaknya).',
  'server/src/modules/postel/items.ts#brands@5#02e2a2d0':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/postel/items.ts#items@6#abf12ed1':
    'Penjaga TULIS klaim item: UPDATE klaim mensyaratkan item aktif dan tidak terhapus (`status`, `deleted_at`) untuk pemasangan baru; yang sudah terpasang tetap dipertahankan (T1).',
  'server/src/modules/postel/items.ts#brands@6#e8d77043':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/qrcode/items.ts#items@3#17ffa04d':
    'Penampil rujukan: `listLinkedItems` dipersempit ke konfigurasi yang diminta (`designIds`) dan tetap menampilkan item terhapus bertanda; hasilnya dipakai pembentuk tampilan, bukan turunan.',
  'server/src/modules/qrcode/items.ts#brands@3#17ffa04d':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/qrcode/items.ts#brands@4#a3f70747':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/qrcode/repo.ts#qr_designs@4#45fa9093':
    'Penjaga "satu PDF untuk satu konfigurasi": SENGAJA mencakup konfigurasi terhapus (pemilik terhapus tetap memakai PDF-nya; memulihkannya tak boleh menimbulkan pemakaian ganda, soft delete 4.3).',
  'server/src/modules/jobs/sheets-export.ts#*dinamis@1#62151e07':
    'Ekspor Sheets: kueri tabel dinamis; `readExportPage` menyaring record terhapus untuk tabel ber-soft-delete (`liveWhere`), anak lewat induknya (`EXPORT_CHILD_PARENTS`), `files` menurut pemilik terhapus (`EXPORT_FILE_OWNERS`), dan `qr_documents` menurut konfigurasi QR pemiliknya.',
  'server/src/modules/qrcode/items.ts#brands@1#7196d9cd':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/qrcode/items.ts#items@2#91289ce5':
    'Penampil rujukan: daftar anggota catatan/konfigurasi menampilkan item terhapus bertanda (`deleted`); semua turunan dan hitungan memakai pembaca yang menyaring item hidup.',
  'server/src/modules/qrcode/items.ts#brands@2#91289ce5':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/qrcode/items.ts#items@5#adbf1807':
    'Baca menurut id: pemanggil menilai `deleted` sendiri (item terhapus hanya sah bila sudah terpasang, rujukan tersimpan T1; pemilihan baru menolaknya).',
  'server/src/modules/qrcode/items.ts#brands@5#adbf1807':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/qrcode/items.ts#items@6#8787746b':
    'Penjaga TULIS klaim item: UPDATE klaim mensyaratkan item aktif dan tidak terhapus (`status`, `deleted_at`) untuk pemasangan baru; yang sudah terpasang tetap dipertahankan (T1).',
  'server/src/modules/qrcode/items.ts#brands@6#b9169b9d':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/access/repo.ts#users@1#1f819367':
    'loadAccessTables memuat SEMUA baris beserta deleted_at/deleted_by: keunikan email dan rujukan tersimpan perlu melihat yang terhapus; daftar, hitungan pemakaian, dan pilihan memilah lewat isLiveRecord.',
  'server/src/modules/access/repo.ts#roles@1#9e3e1828':
    'loadAccessTables memuat SEMUA baris beserta deleted_at/deleted_by: keunikan email dan rujukan tersimpan perlu melihat yang terhapus; daftar, hitungan pemakaian, dan pilihan memilah lewat isLiveRecord.',
  'server/src/modules/access/repo.ts#locations@1#09251e36':
    'loadAccessTables memuat SEMUA baris beserta deleted_at/deleted_by: keunikan email dan rujukan tersimpan perlu melihat yang terhapus; daftar, hitungan pemakaian, dan pilihan memilah lewat isLiveRecord.',
  'server/src/modules/access/repo.ts#business_units@1#c75d7d9e':
    'loadAccessTables memuat SEMUA baris beserta deleted_at/deleted_by: keunikan email dan rujukan tersimpan perlu melihat yang terhapus; daftar, hitungan pemakaian, dan pilihan memilah lewat isLiveRecord.',
  'server/src/modules/access/repo.ts#business_units@2#254adf81':
    'Ringkasan SEMUA BU termasuk yang terhapus (bertanda `deleted`): BU terhapus tetap memberi nama pada rujukan tersimpan dan tetap memberi hak (keputusan pemilik soft delete 9); pemakai sebagai pilihan/filter menyaring entri `deleted`.',
  'server/src/modules/brand/repo.ts#business_units@2#d9475f00':
    'Penampil rujukan: BU bawaan merk menampilkan kode BU walau BU terhapus; BU terhapus tetap memberi hak dan nama (soft delete 9). Penambahan BU bawaan baru dijaga activeBuGuardStmt dan listBuBriefs (BU terhapus dibaca nonaktif).',
  'server/src/modules/brand/repo.ts#business_units@4#6492887a':
    'Penampil rujukan: BU bawaan merk menampilkan kode BU walau BU terhapus; BU terhapus tetap memberi hak dan nama (soft delete 9). Penambahan BU bawaan baru dijaga activeBuGuardStmt dan listBuBriefs (BU terhapus dibaca nonaktif).',
  'server/src/modules/item/repo.ts#business_units@1#1236ca45':
    'Penampil rujukan: BU item (kode/nama) tampil walau BU terhapus; BU terhapus tetap memberi hak dan nama (soft delete 9), dan syarat tulis "semua BU item" mengabaikannya lewat deletedBuIds.',
  'server/src/modules/customer/repo.ts#customers@5#0305824f':
    'Baca customer menurut id (hidup atau terhapus) untuk perencana ubah status/hapus/pulihkan dan get; pemanggil menilai `deletedAt` sendiri.',
  'server/src/modules/sticker/guide-service.ts#brands@1#45c3a46c':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/item/service.ts#stickers@1#e827a7c8':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/item/service.ts#sticker_types@1#e827a7c8':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/item/service.ts#sticker_types@2#91b309c6':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/item/repo.ts#stickers@1#2e0e05ed':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/sticker/instruction-repo.ts#item_sticker_photos@1#1bfe771c':
    'Anak item (foto/penanda instruksi) dimuat menurut id item yang sudah disaring hidup oleh pemanggil (detail item, katalog desktop, penerjemah stiker Serial).',
  'server/src/modules/sticker/instruction-repo.ts#item_sticker_marks@1#be14975d':
    'Anak item (foto/penanda instruksi) dimuat menurut id item yang sudah disaring hidup oleh pemanggil (detail item, katalog desktop, penerjemah stiker Serial).',
  'server/src/modules/sticker/instruction-repo.ts#item_sticker_marks@2#89a6f992':
    'Anak item (foto/penanda instruksi) dimuat menurut id item yang sudah disaring hidup oleh pemanggil (detail item, katalog desktop, penerjemah stiker Serial).',
  'server/src/modules/sticker/instruction-service.ts#stickers@1#7b040e33':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/sticker/instruction-service.ts#stickers@2#93bb44dd':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/sticker/instruction-service.ts#sticker_types@1#b9adcdd1':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/sticker/manual-book.ts#stickers@1#a90f3bf0':
    'Baca menurut id oleh pemanggil yang menilai `deletedAt` sendiri (hapus, pulihkan, status, simpan, detail).',
  'server/src/modules/sticker/manual-book.ts#stickers@2#921b68f4':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/sticker/repo.ts#stickers@1#f209c508':
    'Pembaca jenis/stiker untuk penampil rujukan (nama jenis + penanda terhapus) dan penguncian aturan jenis/adopsi: menghitung SEMUA stiker jenis itu termasuk yang terhapus, agar stiker yang dipulihkan kelak tak menyalahi aturan jenisnya; daftar hidup/terhapus disaring di pemanggil (`liveWhere`).',
  'server/src/modules/sticker/repo.ts#sticker_types@1#79b9b73c':
    'Pembaca jenis/stiker untuk penampil rujukan (nama jenis + penanda terhapus) dan penguncian aturan jenis/adopsi: menghitung SEMUA stiker jenis itu termasuk yang terhapus, agar stiker yang dipulihkan kelak tak menyalahi aturan jenisnya; daftar hidup/terhapus disaring di pemanggil (`liveWhere`).',
  'server/src/modules/sticker/repo.ts#stickers@5#429e9da2':
    'Baca menurut id oleh pemanggil yang menilai `deletedAt` sendiri (hapus, pulihkan, status, simpan, detail).',
  'server/src/modules/sticker/repo.ts#sticker_types@2#985384cd':
    'Penjaga/kunci TULIS atas baris yang baru dibaca penulis (SELECT ... LOCK IN SHARE MODE / FOR UPDATE); keadaan dinilai lewat kolom lain: stiker aktif tak pernah terhapus (hapus mensyaratkan bukan Aktif), jadi penjaga tetap menolak stiker terhapus.',
  'server/src/modules/sticker/stock-repo.ts#sticker_types@1#eb2fc28a':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/sticker/stock-repo.ts#sticker_types@2#d6aa860e':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/sticker/stock-repo.ts#stickers@3#88064441':
    'Penjaga/kunci TULIS atas baris yang baru dibaca penulis (SELECT ... LOCK IN SHARE MODE / FOR UPDATE); keadaan dinilai lewat kolom lain: stiker aktif tak pernah terhapus (hapus mensyaratkan bukan Aktif), jadi penjaga tetap menolak stiker terhapus.',
  'server/src/modules/sticker/stock-repo.ts#sticker_types@3#88064441':
    'Penjaga/kunci TULIS atas baris yang baru dibaca penulis (SELECT ... LOCK IN SHARE MODE / FOR UPDATE); keadaan dinilai lewat kolom lain: stiker aktif tak pernah terhapus (hapus mensyaratkan bukan Aktif), jadi penjaga tetap menolak stiker terhapus.',
  'server/src/modules/sticker/stock-repo.ts#stickers@4#a3e7cae4':
    'Penjaga/kunci TULIS atas baris yang baru dibaca penulis (SELECT ... LOCK IN SHARE MODE / FOR UPDATE); keadaan dinilai lewat kolom lain: stiker aktif tak pernah terhapus (hapus mensyaratkan bukan Aktif), jadi penjaga tetap menolak stiker terhapus.',
  'server/src/modules/postel/stickers.ts#stickers@1#1337aea8':
    'Nama stiker terhapus tetap menahan nama (indeks unik lama + spek soft delete butir 13: Postel baru bernama sama ditolak selama Postel lama ada di Terhapus); jalur tulis nama stiker Postel.',
  'server/src/modules/postel/stickers.ts#stickers@3#53d6d36d':
    'Pengadopsi stiker "Postel" bersama yang lama: pengisi satu kali saat start; stiker jenis sistem tak pernah dihapus sendiri (hanya bersama catatannya, 4b).',
  'server/src/modules/qrcode/items.ts#stickers@1#20399819':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/applicable.ts#sticker_types@1#fbf3edf8':
    'Penampil rujukan: nama/status stiker tampil walau terhapus (penempatan lama di item, versi Manual Book, stiker serial); pemanggil menilai `deleted_at` atau memakai id yang sudah dikenal (soft delete T1, rujukan tersimpan tetap sah).',
  'server/src/modules/item/repo.ts#items@3#d2c69cc7':
    'Pembaca hak Manual Book menurut id item: gabungan ke `qr_designs` memakai `liveWhere`, `items` dibaca menurut id yang sudah lolos penyaring di pemanggil.',
  'server/src/modules/item/repo.ts#items@4#15b163c8':
    'Pembaca penunjuk Postel menurut id item: gabungan ke `postels` memakai `liveWhere`, `items` dibaca menurut id yang sudah lolos penyaring di pemanggil.',
  'server/src/modules/item/repo.ts#items@5#2e0e05ed':
    'Baca menurut id yang SUDAH lolos penyaring hidup di pemanggil (daftar/detail) atau perencana hapus/pulihkan yang menilai `deletedAt` sendiri; JOIN merk = nama untuk tampilan.',
  'server/src/modules/item/repo.ts#items@7#a315a2dc':
    'Pembaca stiker Postel menurut id item: `postels` disaring `liveWhere`, `items` dibaca menurut id yang sudah lolos penyaring di pemanggil.',
  'server/src/modules/qrcode/items.ts#manual_book_versions@4#97faa561':
    'Versi Manual Book dibaca menurut id konfigurasi yang dikunci pemanggil (hapus/ekspor); tak ada daftar lintas konfigurasi.',
  'server/src/modules/qrcode/items.ts#manual_book_versions@5#0ab64f55':
    'Penjaga versi Manual Book menurut id konfigurasi yang dikunci pemanggil (`MAX(version)` tak berubah); tak ada daftar lintas konfigurasi.',
  'server/src/modules/qrcode/repo.ts#qr_designs@3#fedda493':
    'Daftar SEMUA konfigurasi (hidup dan terhapus) untuk pembaca internal (pencabutan PDF yatim, simpan menurut id); daftar tampilan memakai `listQrDesigns` dengan penyaring keadaan.',
  'server/src/modules/qrcode/repo.ts#qr_designs@5#ca4f8a7b':
    'Baca konfigurasi menurut id (hidup atau terhapus); pemanggil menilai `deletedAt` (ekspor, hapus/pulihkan, pembaca berhak).',
  'server/src/modules/qrcode/repo.ts#qr_presets@3#ba8689c9':
    'Baca preset menurut id (hidup atau terhapus); pemanggil menilai `deletedAt` (perencana hapus/pulihkan, pembaca berhak).',
  'server/src/modules/qrcode/service.ts#manual_book_versions@2#9e72c7c1':
    'Versi Manual Book dibaca menurut id konfigurasi yang sudah lolos pemeriksaan hak/keadaan di pemanggil.',
  'server/src/modules/qrcode/soft-delete.ts#manual_book_versions@1#3dca0d0d':
    'Stiker versi dibaca menurut id konfigurasi yang dikunci dan sedang dihapus/dipulihkan dalam batch yang sama (harus melihat semua versi, juga untuk konfigurasi yang baru ditandai terhapus).',
  'server/src/modules/qrcode/soft-delete.ts#manual_book_versions@2#8762d12f':
    'Stiker versi dibaca menurut id konfigurasi yang dikunci dan sedang dihapus/dipulihkan dalam batch yang sama (harus melihat semua versi, juga untuk konfigurasi yang baru ditandai terhapus).',
  'server/src/modules/postel/repo.ts#postels@3#ba7e9c63':
    'Baca catatan menurut id (hidup atau terhapus); pemanggil menilai `deletedAt` (hak baca pemulih, simpan, hapus/pulihkan).',
  'server/src/modules/postel/repo.ts#postel_numbers@3#fbcdf7ae':
    'Nomor catatan TERHAPUS menurut id catatan yang sudah lolos pemeriksaan hak di pemanggil: nomor anak ikut `deleted_at` induknya, jadi tak disaring hidup.',
  'server/src/modules/postel/stickers.ts#postels@1#53d6d36d':
    'Pengisi saat start: stiker milik catatan TERHAPUS tetap dihitung sudah berpemilik, jadi tak diadopsi catatan lain (sengaja tanpa penyaring hidup).',
  'server/src/modules/qrcode/items.ts#manual_book_versions@1#20399819':
    'Versi terbaru per konfigurasi untuk pembentuk tampilan (`designViews`) bagi daftar hidup MAUPUN terhapus; konfigurasi yang diminta sudah disaring keadaannya di pemanggil.',
  'server/src/modules/qrcode/items.ts#manual_book_versions@2#20399819':
    'Subkueri versi terbaru milik kueri yang sama (menurut id konfigurasi yang sama); keadaan konfigurasi ditentukan pemanggil.',
  'server/src/modules/qrcode/items.ts#manual_book_versions@3#b1ac013b':
    'Pemeriksaan ada-tidaknya versi menurut id konfigurasi yang sudah dimuat/dikunci pemanggil.',
  'server/src/modules/qrcode/service.ts#manual_book_versions@1#97faa561':
    'Versi tertinggi menurut id konfigurasi yang sedang disimpan pemanggil (penentu nama stiker `<nama> v<n>`); keadaan konfigurasi sudah diperiksa.',
  'server/src/modules/files/service.ts#serials@1#6205b838':
    'Pembaca menilai `deleted_at` baris itu sendiri (kolomnya dibaca, bukan disaring): kiriman ulang `clientId`, hak baca berkas/foto bagi pemulih, keadaan foto; serial terhapus hanya terbaca pemegang hak Pulihkan.',
  'server/src/modules/serial/alert-job.ts#business_units@1#dde09637':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/alert-job.ts#items@1#dde09637':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/alert-job.ts#brands@1#dde09637':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/alert-job.ts#locations@1#dde09637':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/alert-job.ts#business_units@2#df1acfd3':
    'Penampil rujukan: pembaca kode/nama BU milik LP banyak unit menurut `serial_reports.bu_id` saat merangkai surel peringatan; BU terhapus tetap memberi nama (soft delete 9).',
  'server/src/modules/serial/alert-job.ts#items@2#2a7beddf':
    'Penampil rujukan: surel peringatan batch menampilkan nama item (LEFT JOIN) pada serial yang sudah tersaring `liveWhere(s)`.',
  'server/src/modules/serial/alert-job.ts#brands@2#2a7beddf':
    'Nama merk untuk tampilan/rujukan: surel peringatan batch menampilkan nama merk pada item yang memakainya.',
  'server/src/modules/serial/alert-job.ts#locations@2#2a7beddf':
    'Penampil rujukan: surel peringatan batch menampilkan lokasi unit pada serial yang sudah tersaring `liveWhere(s)`.',
  'server/src/modules/serial/bu-history.ts#serials@1#9e00df83':
    'Semua baris serial dihitung tanpa penyaring keadaan: pengisi riwayat BU dan kumpulan BU terlibat berlaku untuk serial terhapus juga agar tetap benar saat dipulihkan.',
  'server/src/modules/serial/bu-history.ts#serials@2#235821af':
    'Semua baris serial dihitung tanpa penyaring keadaan: indeks unik `serials_serial_live (serial, deleted_at)` menjangkau baris terhapus juga, jadi syarat pembuatannya mengelompokkan SEMUA baris menurut (`serial`, `deleted_at`); serial terhapus dan hidup berkunci sama bukan ganda.',
  'server/src/modules/serial/bu-history.ts#serials@3#4ac5b74b':
    'Semua baris serial dihitung tanpa penyaring keadaan: pengisi riwayat BU dan kumpulan BU terlibat berlaku untuk serial terhapus juga agar tetap benar saat dipulihkan.',
  'server/src/modules/serial/bu-history.ts#serials@4#7bbf50f9':
    'Semua baris serial dihitung tanpa penyaring keadaan: pengisi riwayat BU dan kumpulan BU terlibat berlaku untuk serial terhapus juga agar tetap benar saat dipulihkan.',
  'server/src/modules/serial/bu-history.ts#serials@5#616ca633':
    'Semua baris serial dihitung tanpa penyaring keadaan: pengisi riwayat BU dan kumpulan BU terlibat berlaku untuk serial terhapus juga agar tetap benar saat dipulihkan.',
  'server/src/modules/serial/case-list.ts#locations@1#9affd052':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/case-list.ts#business_units@1#9affd052':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/case-list.ts#items@1#9affd052':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/case-list.ts#brands@1#9affd052':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/case-list.ts#serial_cases@2#97fc5d0f':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/case-list.ts#serial_events@4#b5e033da':
    'Subkueri aktivitas terakhir laporan: kejadian dibaca menurut serial dan laporan pada baris kueri luar yang sudah menyaring serial hidup (`liveWhere`); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/case-list.ts#serial_events@5#b5e033da':
    'Subkueri aktivitas terakhir laporan: kejadian dibaca menurut serial dan laporan pada baris kueri luar yang sudah menyaring serial hidup (`liveWhere`); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/case-list.ts#serial_events@6#84a5ec7a':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/case-repo.ts#serial_cases@1#8fbb18dd':
    'Penghitung nomor laporan: MAX nomor SEMUA laporan, termasuk milik serial terhapus, agar nomor tak pernah dipakai ulang (nomor laporan tetap unik).',
  'server/src/modules/serial/case-repo.ts#serial_cases@2#d60cde70':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/case-repo.ts#serial_cases@3#7f203906':
    'Pemuat semua kasus anggota satu LP (`loadCasesByReport`): dipanggil oleh handler LP yang memeriksa hak baca serta menindak/menampilkan riwayat unit (termasuk unit dikeluarkan).',
  'server/src/modules/serial/case-repo.ts#serial_cases@4#66ada673':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/case-repo.ts#serials@2#7041f237':
    'Penjaga ketidakcocokan versi (`updated_at`) atas serial menurut id yang baru dibaca penulis; serial yang berubah atau terhapus sejak dibaca mengubah `updated_at`-nya.',
  'server/src/modules/serial/inject-update.ts#serial_events@1#cbf746bf':
    'Kejadian milik satu serial yang barisnya sudah dimuat hidup lewat `loadSerialRowByNumber`.',
  'server/src/modules/serial/history.ts#serial_events@2#4cc8f761':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/history.ts#serial_events@3#fc41b582':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/attach.ts#business_units@1#71a9e696':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@1#d2a2206f':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@2#2516c7c7':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@3#cdcf2b13':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@4#11efcca7':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@6#9dc707a0':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@7#094cf888':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@8#6b34f0b2':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@10#b7ceab19':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/proof/service.ts#serials@1#59e484e0':
    'Pembaca menilai `deleted_at` baris itu sendiri (kolomnya dibaca, bukan disaring): kiriman ulang `clientId`, hak baca berkas/foto bagi pemulih, keadaan foto; serial terhapus hanya terbaca pemegang hak Pulihkan.',
  'server/src/modules/serial/proof/sweep.ts#serial_proof_photos@1#ef7e9e83':
    'Penyapu draft global menurut keadaan `draft` dan umur (bukan menurut serial): foto draft milik serial terhapus ikut dibuang dengan sengaja.',
  'server/src/modules/serial/public-routes.ts#business_units@1#815114c5':
    'Penampil rujukan: halaman publik memuat kode/nama BU pada unit LP (serial sudah tersaring `liveWhere`); BU terhapus tetap memberi nama.',
  'server/src/modules/serial/public-routes.ts#items@1#815114c5':
    'Penampil rujukan: halaman publik menampilkan nama item (LEFT JOIN) pada unit yang sudah tersaring `liveWhere(s)`.',
  'server/src/modules/serial/public-routes.ts#brands@1#815114c5':
    'Nama merk untuk tampilan/rujukan: halaman publik menampilkan nama merk pada item yang memakainya.',
  'server/src/modules/serial/public-routes.ts#locations@1#815114c5':
    'Penampil rujukan: halaman publik menampilkan lokasi unit pada unit yang sudah tersaring `liveWhere(s)`.',
  'server/src/modules/serial/public-routes.ts#business_units@2#aa9b4314':
    'Penampil rujukan: pemuat unit tunggal fallback halaman publik menampilkan kode/nama BU pada serial tersaring `liveWhere(s)`.',
  'server/src/modules/serial/public-routes.ts#items@2#aa9b4314':
    'Penampil rujukan: pemuat unit tunggal fallback halaman publik menampilkan nama item pada serial tersaring `liveWhere(s)`.',
  'server/src/modules/serial/public-routes.ts#brands@2#aa9b4314':
    'Nama merk untuk tampilan/rujukan: pemuat unit tunggal fallback halaman publik menampilkan nama merk item.',
  'server/src/modules/serial/public-routes.ts#locations@2#aa9b4314':
    'Penampil rujukan: pemuat unit tunggal fallback halaman publik menampilkan lokasi serial tersaring `liveWhere(s)`.',
  'server/src/modules/serial/public-routes.ts#business_units@3#df1acfd3':
    'Penampil rujukan: membaca kode/nama BU dari `serial_reports.bu_id` untuk header halaman publik LP.',
  'server/src/modules/serial/public-routes.ts#serial_events@2#a2706e12':
    'Kejadian publik LP dimuat hanya untuk unit aktif non-dikeluarkan pada LP itu yang sudah lolos pemeriksaan `liveWhere(s)`.',
  'server/src/modules/serial/public-routes.ts#serial_events@3#49d22f56':
    'Otorisasi berkas halaman publik memeriksa rujukan berkas pada kejadian milik unit hidup non-dikeluarkan yang sudah lolos pemeriksaan.',
  'server/src/modules/serial/recheck-entry.ts#business_units@2#71a9e696':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/recheck-entry.ts#serial_events@2#cb0debcf':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/recheck-entry.ts#serial_events@3#0b6531f5':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/recheck-entry.ts#serial_events@4#0b6531f5':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/recheck-entry.ts#business_units@5#ae026f03':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/recheck-entry.ts#items@1#ae026f03':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/recheck-entry.ts#brands@1#ae026f03':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/recheck-entry.ts#serial_cases@1#a69e96aa':
    'Pembaca nomor/induk kasus terbuka milik serial yang SUDAH lolos pemuatan hidup (`liveWhere`) untuk menampilkan info kasus pada lookup.',
  'server/src/modules/serial/report-batch.ts#serial_events@1#af08026c':
    'Pemeriksaan idempotensi batch (`serial_events.client_id LIKE ?`): wajib mengecek riwayat kejadian yang sudah pernah komit per clientId.',
  'server/src/modules/serial/report-manage.ts#serial_events@2#143490a6':
    'Memeriksa apakah serial yang hendak dikeluarkan dari LP pernah dikirim ke servis; serial sudah dimuat hidup oleh `loadSerialRow`.',
  'server/src/modules/serial/report-manage.ts#serial_events@3#24c2fbb8':
    'Memeriksa apakah serial berasal dari Lapor Rusak (`source === "report"`) saat dikeluarkan dari LP; serial sudah dimuat hidup oleh `loadSerialRow`.',
  'server/src/modules/serial/report-read.ts#serial_cases@1#33d7ff1d':
    'Subkueri paginasi `last_activity` pada `listSerialReports`; daftar sudah disaring unit hidup (`cv`) dan BU terbaca pemanggil.',
  'server/src/modules/serial/report-read.ts#serial_events@1#33d7ff1d':
    'Subkueri paginasi `last_activity` pada `listSerialReports`; daftar sudah disaring unit hidup (`cv`) dan BU terbaca pemanggil.',
  'server/src/modules/serial/report-read.ts#serial_cases@2#33d7ff1d':
    'Subkueri pengurutan `last_activity` pada `listSerialReports`; daftar sudah disaring unit hidup (`cv`) dan BU terbaca pemanggil.',
  'server/src/modules/serial/report-read.ts#serial_events@2#33d7ff1d':
    'Subkueri pengurutan `last_activity` pada `listSerialReports`; daftar sudah disaring unit hidup (`cv`) dan BU terbaca pemanggil.',
  'server/src/modules/serial/report-read.ts#serial_cases@3#1c9e5ad5':
    'Subkueri proyeksi `last_activity` pada `listSerialReports`; baris laporan sudah disaring unit hidup (`cv`) dan BU terbaca pemanggil.',
  'server/src/modules/serial/report-read.ts#serial_events@3#1c9e5ad5':
    'Subkueri proyeksi `last_activity` pada `listSerialReports`; baris laporan sudah disaring unit hidup (`cv`) dan BU terbaca pemanggil.',
  'server/src/modules/serial/report-read.ts#business_units@1#1c9e5ad5':
    'Penampil rujukan: `listSerialReports` menampilkan kode/nama BU milik LP walau BU sudah dihapus lunak (soft delete 9).',
  'server/src/modules/serial/report-read.ts#business_units@2#df1acfd3':
    'Penampil rujukan: `getSerialReport` menampilkan kode/nama BU induk laporan walau BU sudah dihapus lunak (soft delete 9).',
  'server/src/modules/serial/report-read.ts#serial_events@4#511018bb':
    'Memuat kejadian unit milik LP menurut `case_id` yang SUDAH lolos penyaringan visibilitas unit pada `visibleRows`.',
  'server/src/modules/serial/report-read.ts#serial_events@5#315bd7ba':
    'Subkueri penanda perubahan status pada `loadReportUnitRows`; terikat ke `c.serial_id` milik LP tertentu.',
  'server/src/modules/serial/report-read.ts#serial_events@6#315bd7ba':
    'Subkueri asal pencatatan (`source: report`) pada `loadReportUnitRows`; termasuk unit dihapus karena dikeluarkan dari LP (`removed_at <> ""`).',
  'server/src/modules/serial/report-read.ts#serial_cases@5#315bd7ba':
    '`loadReportUnitRows` sengaja memuat semua unit anggota LP termasuk unit yang dikeluarkan (`removed_at <> ""`); filter unit terhapus manual ditangani di aplikasi.',
  'server/src/modules/serial/report-read.ts#serials@2#315bd7ba':
    'Sengaja memuat serial yang terhapus karena dikeluarkan dari laporan terbuka (`removed_at <> ""`) agar unit dikeluarkan tetap tampil redup di halaman detail LP; penghapusan manual tetap disembunyikan dari non-pengelola.',
  'server/src/modules/serial/report-read.ts#items@1#315bd7ba':
    'Penampil rujukan: detail LP menampilkan nama model item pada unit laporan (LEFT JOIN).',
  'server/src/modules/serial/report-read.ts#brands@1#315bd7ba':
    'Penampil rujukan: detail LP menampilkan nama merk item pada unit laporan (LEFT JOIN).',
  'server/src/modules/serial/report-read.ts#locations@1#315bd7ba':
    'Penampil rujukan: detail LP menampilkan nama lokasi unit laporan (LEFT JOIN).',
  'server/src/modules/serial/report-read.ts#locations@2#315bd7ba':
    'Penampil rujukan: detail LP menampilkan nama lokasi tujuan transit unit laporan (LEFT JOIN).',
  'server/src/modules/serial/report-repo.ts#serial_events@1#6f7af016':
    'Pengisian ulang idempoten `serial_reports` saat server start membaca semua kasus tanpa `report_id` termasuk milik serial terhapus agar skema konsisten.',
  'server/src/modules/serial/report-repo.ts#serial_cases@1#6f7af016':
    'Pengisian ulang idempoten `serial_reports` saat server start membaca semua kasus tanpa `report_id` termasuk milik serial terhapus agar skema konsisten.',
  'server/src/modules/serial/soft-delete.ts#serial_cases@1#d2d65398':
    'Penjaga hapus lunak memeriksa apakah serial yang hendak dihapus masih menjadi unit aktif pada LP terbuka (`planSerialRemove`).',
  'server/src/modules/serial/soft-delete.ts#serial_events@1#24c2fbb8':
    'Penjaga pulihkan memeriksa apakah serial yang SUDAH terhapus (`planSerialRestore`) dulunya berasal dari Lapor Rusak sebelum menilai asal penolakannya.',
  'server/src/modules/serial/soft-delete.ts#serial_cases@2#53c01e44':
    'Penjaga pulihkan membaca kasus lahir yang mencabut serial tersebut saat dikeluarkan dari LP agar penolakan menyebut nomor LP.',
  'server/src/modules/serial/repo.ts#serials@1#ef199223':
    'Pembaca menilai `deleted_at` baris itu sendiri (kolomnya dibaca, bukan disaring): kiriman ulang `clientId`, hak baca berkas/foto bagi pemulih, keadaan foto; serial terhapus hanya terbaca pemegang hak Pulihkan.',
  'server/src/modules/serial/repo.ts#locations@1#ff23409a':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#business_units@1#dcdda19b':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/repo.ts#items@3#dcdda19b':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/repo.ts#brands@1#dcdda19b':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/repo.ts#locations@3#dcdda19b':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@4#dcdda19b':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@5#dcdda19b':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#serial_proof_photos@3#bbce0dc9':
    'Baca serial menurut id, hidup atau terhapus: pemanggil menilai `deleted_at` dan hak sendiri (`loadReadableSerialRow` bagi pemulih, perencana hapus/pulihkan); gabungan tampilan ikut.',
  'server/src/modules/serial/repo.ts#serial_proof_photos@4#bbce0dc9':
    'Baca serial menurut id, hidup atau terhapus: pemanggil menilai `deleted_at` dan hak sendiri (`loadReadableSerialRow` bagi pemulih, perencana hapus/pulihkan); gabungan tampilan ikut.',
  'server/src/modules/serial/repo.ts#serials@3#bbce0dc9':
    'Baca serial menurut id, hidup atau terhapus: pemanggil menilai `deleted_at` dan hak sendiri (`loadReadableSerialRow` bagi pemulih, perencana hapus/pulihkan); gabungan tampilan ikut.',
  'server/src/modules/serial/repo.ts#business_units@2#bbce0dc9':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/repo.ts#items@4#bbce0dc9':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/repo.ts#brands@2#bbce0dc9':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/repo.ts#locations@6#bbce0dc9':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@7#bbce0dc9':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@8#bbce0dc9':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#serial_cases@2#bbce0dc9':
    'Baca serial menurut id, hidup atau terhapus: pemanggil menilai `deleted_at` dan hak sendiri (`loadReadableSerialRow` bagi pemulih, perencana hapus/pulihkan); gabungan tampilan ikut.',
  'server/src/modules/serial/repo.ts#business_units@3#92fe2893':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/repo.ts#business_units@4#d53e8ceb':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/repo.ts#items@5#d53e8ceb':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/repo.ts#brands@3#d53e8ceb':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/repo.ts#locations@9#d53e8ceb':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@10#d53e8ceb':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@11#d53e8ceb':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#serial_stickers@1#3f0e2215':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/repo.ts#serial_events@1#2f61ef44':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/repo.ts#business_units@5#d6f99ed5':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/repo.ts#items@6#d6f99ed5':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup). Penanda "Terhapus" pada tampilan serial = fase 4d.',
  'server/src/modules/serial/repo.ts#brands@4#d6f99ed5':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/repo.ts#locations@12#d6f99ed5':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@13#d6f99ed5':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@14#d6f99ed5':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#business_units@6#60a4e77c':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/repo.ts#items@7#60a4e77c':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup). Penanda "Terhapus" pada tampilan serial = fase 4d.',
  'server/src/modules/serial/repo.ts#brands@5#60a4e77c':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/repo.ts#locations@15#60a4e77c':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@16#60a4e77c':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#locations@17#60a4e77c':
    'Penampil rujukan: nama lokasi tampil walau lokasi terhapus (lokasi terhapus dibaca nonaktif, soft delete); jalur tulis memeriksa lokasi hidup (`activeLocationName` memakai `liveWhere`).',
  'server/src/modules/serial/repo.ts#serial_events@2#3b3831f0':
    'Anak serial (kejadian, laporan, foto, stiker) dimuat atau ditulis menurut id serial atau laporan yang sudah lolos pemeriksaan hidup dan hak di pemanggil (`loadReadableSerialRow`, `loadSerialRow`, token laporan publik yang memeriksa serial hidup); tidak ada daftar lintas serial yang tak tersaring.',
  'server/src/modules/serial/repo.ts#items@8#205e41f7':
    'Penampil rujukan: serial menampilkan nama item (LEFT JOIN) walau item terhapus; item terhapus tak dihitung/dipilih di jalur tulis (jalur tulis lain: `activeItemWritableForBu` (serial/repo.ts) menyaring hidup).',
  'server/src/modules/serial/repo.ts#brands@6#205e41f7':
    'Nama merk untuk tampilan/rujukan: merk terhapus tetap memberi nama pada item yang memakainya (keputusan T1, rujukan tersimpan tetap sah).',
  'server/src/modules/serial/report.ts#business_units@1#71a9e696':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/serial/service.ts#item_business_units@1#3232c3a8':
    "Subkueri BU item di `serials.itemOptions`: item yang dibaca disaring `liveWhere('i')` di literal kueri yang sama; tabel penghubung `item_business_units` tak punya kolom terhapus sendiri.",
  'server/src/modules/serial/service.ts#business_units@1#3232c3a8':
    'Penampil rujukan atau pembaca kode BU menurut id yang sudah divalidasi hidup oleh jalur tulis (`activeItemWritableForBu`, `liveWhere` pada BU target); BU terhapus tetap memberi nama dan hak (soft delete 9).',
  'server/src/modules/handover/repo.ts#customers@1#4f2b2d39':
    'Nama customer untuk tampilan: customer terhapus tetap memberi nama pada task yang memakainya (rujukan tersimpan tetap sah, soft delete T1); task disaring `liveWhere` di kueri yang sama.',
  'server/src/modules/handover/repo.ts#handovers@2#5ad762be':
    'Baca task menurut id atau kunci idempoten, hidup atau terhapus: pemanggil menilai `deletedAt` dan hak sendiri (detail untuk pemulih, perencana hapus/pulihkan, kiriman ulang yang dijawab NOT_FOUND bila task terhapus).',
  'server/src/modules/handover/repo.ts#customers@2#5ad762be':
    'Nama customer untuk tampilan: customer terhapus tetap memberi nama pada task yang memakainya (rujukan tersimpan tetap sah, soft delete T1); task disaring `liveWhere` di kueri yang sama.',
  'server/src/modules/handover/repo.ts#customers@3#75317ae6':
    'Nama customer untuk tampilan: customer terhapus tetap memberi nama pada task yang memakainya (rujukan tersimpan tetap sah, soft delete T1); task disaring `liveWhere` di kueri yang sama.',
  'server/src/modules/handover/repo.ts#handovers@4#5ad762be':
    'Baca task menurut id atau kunci idempoten, hidup atau terhapus: pemanggil menilai `deletedAt` dan hak sendiri (detail untuk pemulih, perencana hapus/pulihkan, kiriman ulang yang dijawab NOT_FOUND bila task terhapus).',
  'server/src/modules/handover/repo.ts#customers@4#5ad762be':
    'Nama customer untuk tampilan: customer terhapus tetap memberi nama pada task yang memakainya (rujukan tersimpan tetap sah, soft delete T1); task disaring `liveWhere` di kueri yang sama.',
  'server/src/modules/handover/repo.ts#customers@5#4f2b2d39':
    'Nama customer untuk tampilan: customer terhapus tetap memberi nama pada task yang memakainya (rujukan tersimpan tetap sah, soft delete T1); task disaring `liveWhere` di kueri yang sama.',
  'server/src/modules/handover/repo.ts#handover_comments@1#8a542173':
    'Anak task (komentar) dimuat atau dihitung menurut id task yang sudah lolos pemuat hidup (`loadForWrite`, papan yang menyaring `liveWhere`) atau pembaca pemulih; tidak ada daftar komentar lintas task.',
  'server/src/modules/handover/repo.ts#handover_comments@2#c4789906':
    'Anak task (komentar) dimuat atau dihitung menurut id task yang sudah lolos pemuat hidup (`loadForWrite`, papan yang menyaring `liveWhere`) atau pembaca pemulih; tidak ada daftar komentar lintas task.',
  'server/src/modules/handover/repo.ts#handovers@6#163599af':
    'Baca task menurut id atau kunci idempoten, hidup atau terhapus: pemanggil menilai `deletedAt` dan hak sendiri (detail untuk pemulih, perencana hapus/pulihkan, kiriman ulang yang dijawab NOT_FOUND bila task terhapus).',
  'server/src/modules/handover/repo.ts#handover_comments@3#5d94ca77':
    'Anak task (komentar) dimuat atau dihitung menurut id task yang sudah lolos pemuat hidup (`loadForWrite`, papan yang menyaring `liveWhere`) atau pembaca pemulih; tidak ada daftar komentar lintas task.',
  'server/src/modules/handover/service.ts#customers@1#26b11ba5':
    'Nama customer untuk tampilan: customer terhapus tetap memberi nama pada task yang memakainya (rujukan tersimpan tetap sah, soft delete T1); task disaring `liveWhere` di kueri yang sama.',
  'server/src/modules/handover/service.ts#customers@2#3e90a9f4':
    'Nama customer untuk tampilan: customer terhapus tetap memberi nama pada task yang memakainya (rujukan tersimpan tetap sah, soft delete T1); task disaring `liveWhere` di kueri yang sama.',
  'server/src/modules/handover/service.ts#handovers@5#9f85b212':
    'Pencarian nomor `ST-…` terbesar menghitung task terhapus juga: nomor tak pernah dipakai ulang (nomor tetap unik).',
  'server/src/modules/handover/service.ts#handover_comments@1#e41ffe5c':
    'Anak task (komentar) dimuat atau dihitung menurut id task yang sudah lolos pemuat hidup (`loadForWrite`, papan yang menyaring `liveWhere`) atau pembaca pemulih; tidak ada daftar komentar lintas task.',
  'server/src/modules/handover/service.ts#handovers@6#b2884254':
    'Kunci baris task (`FOR UPDATE`) pada penulisan komentar yang task-nya baru dimuat hidup oleh `loadForWrite`; penjaga di INSERT komentar menilai `deleted_at` lagi.',
  'server/src/modules/handover/service.ts#handover_comments@2#b1fb09e6':
    'Anak task (komentar) dimuat atau dihitung menurut id task yang sudah lolos pemuat hidup (`loadForWrite`, papan yang menyaring `liveWhere`) atau pembaca pemulih; tidak ada daftar komentar lintas task.',
  'server/src/modules/handover/service.ts#handover_comments@3#b1fb09e6':
    'Anak task (komentar) dimuat atau dihitung menurut id task yang sudah lolos pemuat hidup (`loadForWrite`, papan yang menyaring `liveWhere`) atau pembaca pemulih; tidak ada daftar komentar lintas task.',
  'server/src/modules/notification/push.ts#notifications@1#e392efab':
    'Baris notifikasi dibaca menurut penerima; keberadaan task/serial HIDUP dan hak diperiksa lewat `scopeClause` (lonceng, hitungan) atau `canReadNotification` (push, aliran SSE) saat dibaca/dikirim.',
  'server/src/modules/notification/repo.ts#notifications@1#f36d7108':
    'Baris notifikasi dibaca menurut penerima; keberadaan task/serial HIDUP dan hak diperiksa lewat `scopeClause` (lonceng, hitungan) atau `canReadNotification` (push, aliran SSE) saat dibaca/dikirim.',
  'server/src/modules/notification/repo.ts#notifications@2#4770fffd':
    'Baris notifikasi dibaca menurut penerima; keberadaan task/serial HIDUP dan hak diperiksa lewat `scopeClause` (lonceng, hitungan) atau `canReadNotification` (push, aliran SSE) saat dibaca/dikirim.',
  'server/src/modules/notification/repo.ts#notifications@3#aca741c4':
    'Menandai/membaca satu notifikasi menurut id dan penerima: tanpa data task atau serial yang perlu disaring; lonceng menyaringnya lewat `scopeClause`.',
  'server/src/modules/notification/repo.ts#notifications@4#c088baf7':
    'Baris notifikasi dibaca menurut penerima; keberadaan task/serial HIDUP dan hak diperiksa lewat `scopeClause` (lonceng, hitungan) atau `canReadNotification` (push, aliran SSE) saat dibaca/dikirim.',
  'server/src/modules/item/key-backfill.ts#items@1#351f57d1':
    'Backfill kunci item sengaja ikut membaca item terhapus agar kunci mereka konsisten dengan indeks unik',
  'server/src/modules/item/key-backfill.ts#brands@2#351f57d1':
    'Nama merk hanya dibaca untuk menyusun kunci item (termasuk item terhapus), bukan untuk menampilkan atau memilih merk',
  'server/src/modules/sticker/affected.ts#brands@1#8a317757':
    'Nama merk hanya dilekatkan pada item hidup untuk pratinjau pencocokan pola; merk terhapus tetap menamai itemnya',
  'server/src/modules/sticker/match-items.ts#items@1#98e328b8':
    'Data pencocokan aturan tipe dibaca menurut id yang diberikan pemanggil; tampilan instruksi item terhapus tetap diterjemahkan',
  'server/src/modules/sticker/match-items.ts#brands@1#98e328b8':
    'Nama merk hanya dilekatkan pada item yang sudah dipilih pemanggil; merk terhapus tetap menamai itemnya untuk pencocokan',
  'server/src/modules/item/key-backfill.ts#brands@1#42f9cdf6':
    'Pengisi bentuk rapat nama merk: semua merk (juga terhapus) harus ikut dihitung ulang agar item terhapus yang dipulihkan konsisten',
  'server/src/modules/item/key-backfill.ts#items@2#6370cfef':
    'Penjaga CAS satu baris item menurut id (juga terhapus, sama dengan pembacaan backfill); bukan pembaca daftar',
  'server/src/modules/serial/numbers.ts#serials@1#df8a42b4':
    'Pengisi slot 1 serial_numbers: sengaja membaca SEMUA catatan serial (hidup dan terhapus) agar nomor catatan terhapus ikut tercatat dengan deleted_at-nya; hanya menyalin, tak ada keputusan hak atau aturan.',
  'server/src/modules/serial/numbers.ts#serial_numbers@2#f1fc551b':
    'Syarat membuat indeks unik serial_numbers_live (serial, deleted_at): mengelompokkan SEMUA baris menurut (serial, deleted_at) karena indeks menjangkau baris terhapus juga; nomor terhapus dan hidup yang sama bukan ganda.',
  'server/src/modules/serial/repo.ts#serial_numbers@6#da1e20d9':
    'Subkueri pencocokan nomor: dibatasi s.id dari kueri luar yang sudah menyaring deleted_at, jadi baris nomor terhapus milik serial lain tak dapat dipilih (nomor mengikuti serialnya)',
  'server/src/modules/serial/repo.ts#serial_numbers@7#33c13eda':
    'Subkueri pencocokan nomor: dibatasi s.id dari kueri luar yang sudah menyaring deleted_at, jadi baris nomor terhapus milik serial lain tak dapat dipilih (nomor mengikuti serialnya)',
  'server/src/modules/serial/case-list.ts#serial_numbers@2#dd26a4fa':
    'Subkueri pencocokan nomor: dibatasi s.id dari kueri luar yang sudah menyaring deleted_at, jadi baris nomor terhapus milik serial lain tak dapat dipilih (nomor mengikuti serialnya)',
  'server/src/modules/serial/numbers.ts#serials@2#f3fcc0e4':
    'Pemeriksaan drift backfill: sengaja membaca serial terhapus juga karena slot 1 dan status hapus catatan terhapus harus tetap selaras dengan induknya.',
  'server/src/modules/serial/repo.ts#serial_numbers@1#c4625017':
    'Cek kiriman ulang: dibatasi serial_id catatan yang sudah dimuat dan hidup; hanya membaca nomor ke-2 unit itu untuk dibandingkan.',
  'server/scripts/merge-duplicate-serials.ts#serial_numbers@1#c4625017':
    'Skrip operator: dibatasi serial_id catatan yang kalah; nomor ke-2 harus terbaca walau catatan itu atau nomornya sudah terhapus.',
  'server/scripts/merge-duplicate-serials.ts#serial_numbers@2#771517e9':
    'Skrip operator: dibatasi serial_id pemenang; hanya memeriksa apakah slot 2 pemenang sudah terisi sebelum memindahkan nomor.',
  'server/scripts/merge-duplicate-serials.ts#items@1#c6bf669d':
    'Skrip operator: dibatasi id item pemenang yang sudah dimuat; hanya membaca serial_count, dan item pemenang yang terhapus tetap menentukan apakah nomor ke-2 boleh dipindah.',
  'server/src/modules/arrival/import.ts#business_units@2#71a9e696':
    'Penomoran entry Barang Masuk saat finish: membaca kode BU entry untuk format BM/<kode BU>/<YYMM>-<NNNN>; BU sudah dicek hidup saat importStart dan BU terhapus tetap memberi kode serta hak (soft delete butir 9).',
  'server/src/modules/arrival/number.ts#arrival_entries@1#0f75633d':
    'Penghitung nomor entry Barang Masuk: membaca MAX nomor dari SEMUA entry (hidup dan terhapus) agar nomor BM/<kode BU>/<YYMM>-<NNNN> tidak pernah dipakai ulang.',
  'server/src/modules/arrival/repo.ts#arrival_entries@1#061b2db1':
    'findArrivalEntryAny membaca entry menurut id (hidup maupun terhapus) untuk detail, ubah, hapus, dan pulihkan; pemanggil menilai status, deleted_at, dan hak BU sendiri.',
  'server/src/modules/arrival/repo.ts#brands@1#061b2db1':
    'Penampil rujukan: nama merk pada detail/aksi entry Barang Masuk tetap tampil walau merk terhapus (rujukan tersimpan tetap sah, soft delete T1).',
  'server/src/modules/arrival/repo.ts#business_units@1#061b2db1':
    'Penampil rujukan: kode/nama BU pada detail/aksi entry Barang Masuk tetap tampil walau BU terhapus (BU terhapus tetap memberi nama dan hak, soft delete butir 9).',
  'server/src/modules/arrival/repo.ts#brands@2#eb54d8ff':
    'Penampil rujukan: nama merk pada daftar entry Barang Masuk terhapus tetap tampil walau merk terhapus; entry sendiri disaring deletedWhere dan dibatasi BU hak edit.',
  'server/src/modules/arrival/repo.ts#business_units@2#eb54d8ff':
    'Penampil rujukan: kode/nama BU pada daftar entry Barang Masuk terhapus tetap tampil walau BU terhapus; entry sendiri disaring deletedWhere dan dibatasi BU hak edit.',
  'server/src/modules/arrival/repo.ts#brands@3#7deb7de6':
    'Penampil rujukan: nama merk pada daftar entry Barang Masuk hidup tetap tampil walau merk terhapus; entry sendiri disaring liveWhere dan dibatasi BU hak view.',
  'server/src/modules/arrival/repo.ts#business_units@3#7deb7de6':
    'Penampil rujukan: kode/nama BU pada daftar entry Barang Masuk hidup tetap tampil walau BU terhapus; entry sendiri disaring liveWhere dan dibatasi BU hak view.',
  'server/src/modules/arrival/gate.ts#items@3#0145e432':
    'itemModelAny: membaca `items.model` tanpa penyaring hidup khusus untuk pesan penolakan gerbang tipe pada Cek ulang atau jalur serial `existing` Gudang yang Item-nya sudah soft-delete; tidak membuka pilihan tulis baru.',
  'server/src/modules/arrival/options.ts#brands@1#438840ce':
    'Penampil rujukan: `arrivals.itemOptions` menampilkan nama merk walau merk terhapus (LEFT JOIN dari item hidup yang sudah disaring `liveWhere`); bukan keputusan hak atau aturan.',
  'server/src/modules/arrival/repo.ts#items@1#7aaede49':
    'Penampil rujukan: ringkasan grup per tipe pada detail entry Barang Masuk (dengan serial terbaca) tetap menampilkan nama model walau item terhapus (LEFT JOIN); catatan historis, bukan pilihan tulis.',
  'server/src/modules/arrival/repo.ts#items@2#874ac98b':
    'Penampil rujukan: ringkasan grup per tipe pada detail entry Barang Masuk (tanpa hak baca serial) tetap menampilkan nama model walau item terhapus (LEFT JOIN); catatan historis, bukan pilihan tulis.',
  'server/src/modules/arrival/repo.ts#items@3#18120ab8':
    'Penampil rujukan: daftar baris serial pada detail entry Barang Masuk tetap menampilkan nama model walau item terhapus (LEFT JOIN); catatan historis, bukan pilihan tulis.',
  'server/src/modules/arrival/serial-arrival.ts#brands@1#4037ea2d':
    'Penampil rujukan: kartu Kedatangan pada detail serial tetap menampilkan nama merk entry walau merk terhapus (LEFT JOIN dari entry aktif hidup, aturan tampilan soft delete).',
  'server/src/modules/arrival/serial-arrival.ts#business_units@1#4037ea2d':
    'Penampil rujukan: kartu Kedatangan pada detail serial tetap menampilkan kode/nama BU entry walau BU terhapus (BU terhapus tetap memberi nama dan hak, soft delete butir 9).',
  'server/src/modules/arrival/serial-arrival.ts#items@1#4037ea2d':
    'Penampil rujukan: kartu Kedatangan pada detail serial tetap menampilkan nama tipe rujukan walau item terhapus (LEFT JOIN, cadangan `sku` bila kosong); catatan historis, bukan pilihan tulis.',
  'server/src/modules/arrival/gate.ts#items@1#35af3762':
    'Rujukan historis: nama tipe entry tetap dibaca walau Item sudah terhapus (konsisten dengan kartu Kedatangan)',
  'server/src/modules/serial/soft-delete.ts#serial_numbers@3#3b4af089':
    'Pulihkan unit pair: nomor ke-2 unit ini dicari termasuk yang terhapus bersama induknya (itulah yang dipulihkan)',
  'server/src/modules/serial/soft-delete.ts#items@1#c6bf669d':
    'Pemulihan unit pair memeriksa serial_count item apa adanya, juga bila item terhapus (rujukan tersimpan tetap sah)',
  'server/src/modules/qcform/repo.ts#qc_forms@1#480cf097':
    'Pemuat per id untuk rute get/hapus/pulihkan/simpan: sengaja membaca form hidup MAUPUN terhapus; pemanggil (readableForm, loadForAction, saveQcForm) menilai deleted_at dan hak (terhapus hanya untuk qcform: manage).',
  'server/src/modules/qcform/repo.ts#brands@1#aea925e2':
    'Penampil rujukan: LEFT JOIN merk hanya untuk menampilkan nama merk Tipe tertaut walau merk terhapus; tak ada keputusan hak atau aturan.',
  'server/src/modules/qcform/service.ts#brands@1#d75067e9':
    'Penampil rujukan: pemilih Tipe menampilkan nama merk walau merk terhapus (LEFT JOIN dari item hidup); tak ada keputusan hak atau aturan.',
  'server/src/modules/serial/qc-result-read.ts#qc_forms@1#1fcba4c2':
    'Nama form tetap tampil pada hasil lama walau form-nya kemudian dihapus (hasil Tipe tetap terbaca); hanya label, tanpa efek aturan',
  'server/src/modules/item/repo.ts#qc_forms@1#6fdd8497':
    'Penampil rujukan: nama Form QC tertaut pada item tetap tampil walau form terhapus (qcFormDeleted menandainya); hanya label, bukan keputusan hak atau aturan.',
  'server/src/modules/serial/qc-pdf/repo.ts#business_units@1#c047d343':
    'Penampil rujukan: memuat kode/nama BU asal atau tujuan kejadian hasil QC walau BU sudah dihapus lunak (soft delete 9); hanya label tampilan, bukan hak atau pilihan.',
  'server/src/modules/serial/report-create.ts#serial_cases@1#21eed123':
    'Pemeriksaan idempotensi replay `serialReports.create` (`assertReportReplayMatches`): sengaja membaca seluruh unit yang pernah masuk laporan tanpa saringan hidup agar replay sah setelah hapus lunak / removeUnits tidak ditolak CONFLICT palsu (keputusan pemilik 2026-11-23).',
  'server/src/modules/serial/report-create.ts#serials@1#21eed123':
    'Pemeriksaan idempotensi replay `serialReports.create` (`assertReportReplayMatches`): sengaja membaca `serials` tanpa `liveWhere` agar replay sah atas serial yang kemudian dihapus lunak tetap cocok; hak baca tetap diperiksa oleh `getSerialReport`.',
  'server/src/modules/serial/report-create.ts#serial_numbers@1#21eed123':
    'Pemeriksaan idempotensi replay `serialReports.create` (`assertReportReplayMatches`): sengaja membaca slot 2 `serial_numbers` tanpa `liveWhere` agar unit berpasangan yang kemudian dihapus lunak tetap cocok pada replay.',
  'server/src/modules/serial/report-create.ts#serial_events@2#18182b92':
    'Pemeriksaan idempotensi replay `serialReports.create` (`assertReportReplayMatches`): membaca riwayat ganti nomor `data_changed` milik serial anggota laporan (termasuk yang terhapus lunak) agar replay setelah `serials.update` tetap cocok.',
  'server/src/modules/arrival/repo.ts#items@4#deb46a51':
    'Penampil rujukan: daftar serial lintas entry Barang Masuk tetap menampilkan nama model walau item terhapus (LEFT JOIN); catatan historis, bukan pilihan tulis.',
  'server/src/modules/arrival/repo.ts#business_units@4#deb46a51':
    'Penampil rujukan: kode BU pada daftar serial lintas entry Barang Masuk tetap tampil walau BU terhapus; entry disaring liveWhere dan dibatasi BU hak view.',
  'server/src/modules/arrival/repo.ts#items@5#a44f3d33':
    'Penampil rujukan: judul grup Tipe pada tampilan Per Serial tetap menampilkan nama model walau item terhapus (LEFT JOIN); hitungan diambil dari baris entry hidup.',
  'server/src/modules/arrival/options.ts#brands@2#84111ad7':
    'Penampil rujukan: opsi filter Tipe Barang Masuk menampilkan nama merk walau merk terhapus (LEFT JOIN dari item hidup yang sudah disaring `liveWhere`); bukan keputusan hak atau aturan.',
  'server/src/modules/serialwh/dispatches.ts#item_business_units@1#34f45777':
    'Tabel penghubung item_business_units tanpa deleted_at; hanya memeriksa tautan item ke BU tulis pengguna',
  'server/src/modules/item/service.ts#item_sticker_needs@1#4c0be7b7':
    'Rujukan tersimpan stiker tanpa foto milik item yang sedang diubah; planItemWrite sudah memastikan itemnya hidup.',
  'server/src/modules/sticker/instruction-repo.ts#item_sticker_needs@1#65458c4b':
    'Anak item (stiker tanpa foto) dimuat menurut id item yang sudah disaring hidup oleh pemanggil (detail item, katalog desktop).',
  'server/src/modules/sticker/instruction-repo.ts#item_sticker_needs@2#89a6f992':
    "Turunan 'punya instruksi' menurut id item halaman daftar yang sudah disaring oleh kueri daftarnya.",
  'server/src/modules/serial/proof/repo.ts#serial_proof_photos@5#23762823':
    'Foto selesai satu serial untuk Perbarui cap foto: restampProofs sudah memuat serialnya lewat loadReadableSerialRow dan menolak yang terhapus sebelum kueri ini.',
  'server/src/modules/serial/soft-delete.ts#serial_events@2#38d1a6b8':
    'Penanda data.restored pada riwayat serial yang SEDANG dipulihkan (terhapus); hak sudah diperiksa pemuat.',
  'server/src/modules/serial/take-over.ts#serial_events@1#8d691e0f':
    'Riwayat satu serial hidup atau terhapus yang akan dihidupkan, menurut id dari baris serial yang sudah dipilih.',
  'server/src/modules/serial/take-over.ts#serial_cases@1#21ac4b73':
    'Laporan terbuka milik catatan TERHAPUS yang akan dihidupkan; menyaring serial hidup justru meloloskannya.',
  'server/src/modules/serial/report-create.ts#serial_events@1#21eed123':
    'Pemeriksaan idempotensi replay serialReports.create (assertReportReplayMatches): sengaja membaca kejadian report_failure unit laporan tanpa saringan hidup untuk data.unitClientId, agar replay sah atas serial yang kemudian terhapus tetap cocok.',
  'server/src/modules/serial/report-manage.ts#serial_cases@1#5fd0301b':
    'bornFromReport pada removeUnits: membaca kejadian kasus itu sendiri (RECORDED_BEFORE_CASE_SQL) untuk menentukan asal catatan; serial induk sudah dimuat hidup lebih dulu.',
  'server/src/modules/serial/report-units.ts#serial_events@1#f224a6ac':
    'Penjaga idempotensi clientId: kejadian milik serial terhapus sengaja ikut dihitung agar kiriman ulang tidak menghidupkan atau menulis ulang serial.',
  'server/src/modules/serial/history.ts#serial_events@1#f7c4e89f':
    'Subkueri kursor: tanggal kejadian jangkar halaman menurut (serial_id, seq) milik serial yang sudah lolos loadReadableSerialRow; anak serial, tanpa daftar lintas serial.',
  'server/src/modules/serial/report-manage.ts#serial_events@1#417df986':
    'wasBrokenBeforeCase pada removeUnits: membaca kejadian pembuka kasus itu sendiri untuk mengetahui status sebelum dilaporkan; serial induk sudah dimuat hidup lebih dulu.',
  'server/src/modules/serial/type-check.ts#brands@1#8fddd32a':
    'Nama merk terhapus tetap tampil pada Item hidup yang merujuknya (spek soft delete §5)',
};
