# Perbaikan draft Catat SN, batas widget, dan riwayat stok stiker (desain singkat)

Disetujui pemilik lewat percakapan 2026-12-16 (jawaban atas usulan: "iya benar", "oke perbaiki ya", "buatkan jalan pintas ya", "per detik saja"; ditambah revisi tampilan badge stiker per chip).

## Tujuan
- Draft SN: tombol foto di setiap baris kartu ponsel, stiker default terlihat sebagai chip rapi di tabel maupun kartu, dan dialog wajib foto lebih ringkas (sedikit aksi).
- Laporan terjadwal, tautan publik, dan `dashboard.query`: jumlah widget tanpa batas.
- Riwayat stok stiker: entri pemotongan `serial` digabung agar tidak menumpuk satu baris per serial.

## Non-tujuan
- Mengubah cara stok dipotong (tetap per serial, atomik di server).
- Mengubah entri stok selain jenis `serial`.
- Mengubah item/BU lewat dialog wajib foto (mengubah minimum foto dan daftar stiker).

## Pendekatan (keputusan dan implementasi akhir)
1. **Kartu ponsel (`StagingCards`)**: tiap kartu punya tombol dropdown `Foto (n)` (`ProofPhotoAdder` + `PhotoAddMenu` dengan pilihan *Ambil foto* dan *Upload dari berkas*) di footer kartu (dinonaktifkan selama mode pilih). Tabel desktop sudah memiliki tombol `Foto (n)`.
2. **Stiker default di draft (`RecordPage`, `StagingTable`, `StagingCards`)**: baris baru tetap menyimpan `stickers: null` (supaya perilaku `prepareSave` dan aturan pembaruan bawaan tidak berubah). Daftar stiker bawaan per pasangan `(itemId, buId)` dimuat lewat `useQueries` (berbagi cache dengan `prepareSave`) dan ditampilkan di `RowBadges` sebagai **chip terpisah per stiker** (`<nama> ×<qty>`, `rounded-md border bg-muted/40`) tanpa awalan teks panjang "Stiker bawaan:", baik di tabel desktop (lebar sel Item `max-w-56`) maupun kartu ponsel.
3. **`FileDialog` & `FilePickerInput` (`web/src/components/file-dialog/`)**:
   - Prop `autoStart?: 'camera'` langsung membuka `CameraDialog` saat dialog terbuka (bila kamera tersedia). Bila kamera ditutup tanpa mengambil satu pun jepretan, `FileDialog` ikut menutup otomatis agar tidak menyisakan dialog kosong.
   - Karena pemilih berkas OS wajib dipicu langsung dari gestur klik pengguna, `file-picker.tsx` mengekspor `FilePickerInput` (imperatif lewat `FilePickerHandle.open()`) sehingga `<input type="file">` tetap hanya ada di `file-picker.tsx` (memenuhi penjaga `scripts/no-native-file-input.test.ts`). `ProofPhotoAdder` memakainya untuk tombol Upload, lalu berkas yang dipilih masuk ke `FileDialog` lewat `initialFiles` untuk dikonfirmasi.
   - Pada tampilan ponsel (`useIsMobile()`), tombol **Telusuri** dan **Kamera** dipindah ke `AlertDialogFooter` tepat di atas **Batal** dan **Tambahkan**, agar mudah dijangkau ibu jari.
4. **Dialog wajib foto (`StrictScanDialog`)**:
   - Kartu "Informasi item" punya tombol **Edit** / **Selesai** untuk mengubah **Lokasi**, **Tanggal uji**, dan **Sample** khusus baris ini (tidak mengubah Default halaman; Item dan BU tetap terkunci).
   - Ada field **Catatan (opsional)** (`SerialNoteField`) langsung di langkah konfirmasi.
   - Tombol **Scan ulang** dipindah sejajar di samping field Serial Number.
   - Bagian "Lampiran foto" punya dua tombol langsung: **Upload** dan **Ambil** (`PhotoAddButtons`).
   - Footer mengganti tombol Scan ulang dengan dropdown **Tambah foto ▾** (`PhotoAddMenu`: *Ambil foto* / *Upload dari berkas*).
5. **Widget dashboard**: `REPORT_LIMITS.widgetsMax` (12), `SHARE_LIMITS.widgetsMax` (30), dan `QUERY_WIDGETS_MAX` (30) dihapus beserta pemeriksaannya di validator server dan `report-form-page.tsx`. Aturan minimal 1 widget, id dikenal, dan tanpa ganda tetap berlaku (maks. praktis = seluruh `WIDGET_IDS`). Teks UI menjadi `N widget dipilih.`.
6. **Riwayat stok stiker (`stock-repo.ts`, `stock-service.ts`, `stock-history.tsx`)**:
   - `historyStatement` menggabung entri `kind = 'serial'` lewat SQL `GROUP BY` + `SUM` dengan kunci `(sticker_id, location_id, actor, LEFT(ts, 19))` (jendela per detik ISO UTC). Entri jenis lain tidak digabung (kunci = `id`).
   - Baris gabungan memakai `MAX(id)`, `MAX(ts)`, `SUM(delta)`, `qty_after` dari entri ber-`id` terbesar, dan `COUNT(*)` sebagai `StockEntryDto.entryCount` (wajib; `1` untuk baris non-gabungan).
   - Paginasi kursor `ts~id` disaring pada tingkat grup (`HAVING`), dengan jendela baca (`historyBoundStatement`) yang melebar otomatis bila grup dalam jendela kurang dari `limit + 1`.
   - Di UI (`StockHistory`), entri dengan `entryCount > 1` menampilkan keterangan `(N entri serial digabung)` pada kolom/meta Alasan (label jenis tetap "Dipotong Serial Number").
