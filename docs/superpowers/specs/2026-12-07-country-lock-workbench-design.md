# Country Lock desktop: ruang kerja gaya editor (workbench)

Tanggal: 2026-12-07 (ditulis ulang 2026-12-07 setelah putaran revisi mockup lanjutan, "Sudah sesuai"). Mengganti tata letak dua kolom di `2026-12-07-country-lock-ruang-kerja-design.md` §5.1 dan §5.3 (butir 48); bagian penampil `WebContentsView` (§5.2, butir 46, 47, 49) tetap berlaku. Turunan dari spek induk `2026-11-28-country-lock-sync-bundel-design.md` §9 butir 50-67 (lihat dokumen itu untuk kronologi dan alasan tiap keputusan pemilik; dokumen ini TIDAK menyalin ulang teks keputusan, hanya merujuknya, agar keduanya tidak menyimpang) dan `2026-11-19-desktop-multi-device-design.md`. Mockup disetujui pemilik: kanvas "Ruang Kerja Country Lock (gaya VSCode)" (artefak Claude, privat milik pemilik; `Prototipe2.dc.html` adalah prototipe final yang disetujui, menggantikan `Prototipe.dc.html`). Rencana implementasi: `docs/superpowers/plans/2026-12-07-country-lock-workbench.md`.

Dokumen ini adalah tulis ulang penuh draf pertama (yang hanya mencakup putaran mockup pertama). Draf pertama sudah sebagian terbangun: lihat §3a untuk bentuk kode yang sudah di-commit sebelum tulis ulang ini, dan §7 untuk daftar bagian rencana yang berubah akibatnya.

## 1. Maksud

Operator Country Lock adalah pengguna teknis yang menjalankan banyak inject berturut-turut dan ingin **beberapa panel terlihat bersamaan di satu halaman, bisa diakses langsung tanpa banyak aksi, dan susunannya dapat diatur sendiri** (ukuran, panel yang tampil), seperti editor kode. Tata letak dua kolom yang ada (butir 48) dinilai pemilik belum cocok: kontrol dan pemantauan masih berupa kartu bertumpuk, tidak dapat diatur, dan halaman memiliki navbar serta sidebar ganda saat pengguna sudah login.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Satu halaman tanpa gulir halaman, berisi daerah tetap: **panel kontrol** (kiri), **editor** (tengah: penampil halaman perangkat; pada Multi ditambah tabel perangkat), **panel bawah** (Hasil inject dengan **Data perangkat**, Log, Draft Serial), dan **bilah status**.
- G2. Pengguna mengubah ukuran daerah, menyembunyikan/menampilkan panel (termasuk **Panel web**, §5.3), memilih preset, dan menyimpan susunan; pilihan diingat per akun di komputer itu.
- G3. Satu navbar dan satu sidebar vertikal: milik aplikasi web. Ruang kerja menumpang di navbar (mode, layout, palet perintah), tanpa bilah ikon aktivitas sendiri dan tanpa padding antara ruang kerja dan `<main>`.
- G4. Ganti mode Tunggal/Multi lewat tombol ganda khusus di navbar, terpisah dari layout.
- G5. Antrean kredensial tambahan berlaku untuk mode Tunggal maupun Multi (satu antrean bersama), ditampilkan sebagai daftar username (bukan cuma jumlah).
- G6. **Data perangkat adalah SATU tempat bersama di panel bawah** (sejak 2026-12-27 kolom kiri tab "Hasil inject", bukan tab sendiri) (bukan isi/sub-tab per perangkat yang dilihat): menampilkan baris perangkat yang sedang aktif (Tunggal) atau baris terpilih di tabel Multi. Berlaku untuk Tunggal dan Multi. (Menggantikan model "tiga isi per perangkat" draf pertama; butir 60.)
- G7. Layar kecil tetap dapat dipakai (tiga rentang lebar, jendela minimal 800×560).
- G8. Semua tombol ikon punya nama (tooltip + label aksesibel) dan pintasan bila ada.
- G9. Informasi sinkron bundel dan Data Item (katalog Tipe offline) tampil di **bilah status saja**, berlabel **"Data Item"** (butir 61).
- G10. Tabel perangkat Multi mengikuti konvensi kit `DataTable` yang berlaku di aplikasi web: checkbox, dropdown aksi per baris, bar aksi massal (butir 62).

**Bukan-tujuan**
- N1. Bukan seret-lepas penuh seperti VSCode (panel dipindah ke sisi lain atau dipecah menjadi grup baru). Daerahnya tetap; yang dapat diubah ukuran, disembunyikan, dan disimpan sebagai preset. (Pilihan A pemilik, 2026-12-07.)
- N2. Tidak mengubah mesin inject Multi (`countrylock/src/multi/engine.ts`), gerbang jaringan/router, atau aturan keamanan penampil (butir 46, 49). **Pengecualian sengaja**: `inject-runner.ts` (jalur Tunggal SAJA) mendapat tahap `verifying` baru (butir 64, §5.6); mesin Multi tidak disentuh.
- N3. Tidak membuat sidebar atau navbar baru, tidak menambah rute.
- N4. Tema terang/gelap tetap mengikuti aplikasi; mockup hanya menggambar tema gelap.
- N5. **Pengalih interface (port router) mode Tunggal TIDAK diimplementasikan putaran ini** — dokumentasi rancangan maju saja (§5.13, butir 66). Backend-nya di luar cakupan spek router fase 5a (butir N5 di sana: "fase 6").
- N6. **OCR (kamera atau pairing ponsel) untuk kredensial TIDAK dibangun putaran ini** — ditunda (§5.14, butir 65), konsisten dengan penundaan OCR stiker yang sudah berlaku.

**Anti-tujuan**
- A1. Halaman perangkat memperoleh akses ke jembatan, Node, atau kredensial bundel (tetap seperti butir 46).
- A2. Pintasan atau tombol mengganti mode, mengubah layout, atau menyembunyikan panel saat inject sedang berjalan sehingga merusak sesi.
- A3. Penyeretan pembatas macet karena tampilan asli menelan peristiwa tetikus (lihat 5.9).
- ~~A4. Sandi antrean kredensial ditampilkan kembali di renderer atau dicatat.~~ **DIBATALKAN 2026-12-07** (disetujui pemilik produk, butir 63 di spek induk — pembalikan keputusan yang dibuat beberapa menit sebelumnya di sesi yang sama hari itu): pemilik eksplisit menyatakan "tidak masalah jika bocor pun, bahkan perlu password itu ditampilkan apa adanya pada router-jump ataupun perangkat". Sandi antrean kredensial, sandi router-jump, dan sandi perangkat BOLEH ditampilkan apa adanya di renderer; L4.6 (spek Multi-Device) juga dianggap diperbarui untuk konteks ini. Alasan: operator perlu memverifikasi/menyalin sandi terhadap label fisik perangkat; aplikasi lokal satu operator, konsisten dengan penerimaan risiko butir 42 (sandi router lewat HTTP polos).
- A5. Baris Draft Serial yang tercatat lebih awal (butir 64) dianggap otomatis tervalidasi tanpa penanda; kegagalan `verifying` harus terlihat operator sebagai "Perlu dicek ulang", tidak didiamkan. Diubah 2026-12-27: penanda hilang hanya bila SN yang sama terbaca dengan negara Indonesia (`2026-12-27-country-lock-port-kredensial-inject-design.md` §4).

## 3. Keadaan nyata sebelum putaran mockup pertama (dasar rancangan awal; dari pemetaan kode 2026-12-07)

Bagian ini adalah potret SEBELUM Tugas 1-4 dan 10-12 dikerjakan (lihat §3a untuk keadaan sesudahnya). Dipertahankan sebagai dasar historis karena beberapa baris rancangan di bawah ini membandingkan "sebelum" dan "sesudah".

- `CountryLockPage` (`web/src/modules/countrylock/components/country-lock-page.tsx`) memegang mode (`useState<'single'|'multi'>('single')`, tidak persisten), merender `HeadroomFrame`/`HeadroomBar` (judul, bundel, sinkron, sakelar mode) lalu `WorkbenchLayout` dua kolom (`@container/ws`, ambang 80 rem). Kartu perangkat mode Tunggal adalah JSX inline (baris 228-411); log inject Tunggal hanya tampil di `InjectProgressDialog` (modal). Tombol `CatalogSyncButton` tampil inline di badan halaman (baris 470).
- `AppShell` (`web/src/app/shell/app-shell.tsx`) merender header (`SidebarTrigger`, `AppBreadcrumb`, `LocationPicker`, `OutboxChip`, `BundleSyncChip`, `NotificationBell`, `ThemeToggle`, `UserMenu`) sebagai JSX statis: **tidak ada slot** bagi halaman anak. `<main>` memakai `p-[var(--main-pad)]`. Rute `/country-lock` berada di luar `_app`: bila login memakai `AppShell`, bila tidak memakai header ringan sendiri (`routes/country-lock.tsx`).
- Penampil: `DeviceWebPanel` mengukur badan kosongnya (`getBoundingClientRect` tiap `requestAnimationFrame`) dan melapor lewat `bridge.deviceWeb.setBounds`; disembunyikan oleh `useOverlayOpen`, `blocked` (inject pada perangkat itu), geometri, lipatan, atau status gagal. Proses utama menolak IP selain privat, menerima sertifikat tak valid hanya untuk host yang dilihat, dan **tidak ada peringatan sertifikat di UI** (hanya "Perangkat tidak menjawab").
- Jembatan: `BRIDGE_VERSION` 16, `UI_MIN_BRIDGE_VERSION` 12. Antrean kredensial Multi hidup di memori mesin (`countrylock/src/multi/engine.ts`, TTL 30 menit, `credentials.ts`); **mode Tunggal mengirim sandi profil dari renderer** (`device.readInfo`/`inject.run` mewajibkan `target.username/password`) dan tidak punya antrean.
- `MultiDeviceDto` sudah memuat `mac, ip, status, message, model, serial, country, credentialsExhausted, alreadyRegistered, injectedThisSession, log: string[]` (maks. 100 baris per perangkat), `credentialSource`. Log inject Tunggal (`useCountryLock.log`, 500 baris) dan `lastResult` ada di hook tetapi tidak punya panel tetap. `InjectProgressDto.stage`: `'connecting' | 'sending' | 'running' | 'completed' | 'failed' | 'cancelled'` (tanpa tahap verifikasi terpisah dari `completed`; lihat §5.6).
- `window.ts`: 1280×800, tanpa `minWidth`/`minHeight`; `before-input-event` menelan F11, Ctrl/Cmd+`=`/`+`/`-`/`_`/`0`, dan F5/Ctrl+R saat inject. `Ctrl+B` sudah dipakai `SidebarProvider` web (di dalam `AppShell`).
- Tidak ada pustaka panel-bisa-diubah-ukuran di `web/package.json`.
- `CredentialStore` (belum ada; ditulis Tugas 5 draf pertama) tidak memiliki metode hapus/ubah per id, hanya `add/entries/touch/touchMany/prune/retain/count/clear`. Kanal jembatan kredensial (belum ada) direncanakan hanya `credentialAdd`/`credentialStatus` (jumlah saja), sesuai A4.

## 3a. Keadaan nyata sesudah Tugas 1-4, 10-12 (sudah di-commit sebelum tulis ulang ini)

Sembilan commit sudah masuk cabang `feat/country-lock-router-fase-5a` sebelum revisi mockup lanjutan ini ditulis (belum di-push, belum ada PR — menunggu uji perangkat nyata). Rencana ini menyesuaikan tugas-tugas berikutnya terhadap bentuk yang SUDAH ADA, bukan menulis ulang dari nol.

- **Layout tersimpan** (`web/src/modules/countrylock/lib/layout-prefs.ts`): `LayoutPrefs` versi `v: 1` = `{ v, preset, showPanel, showBottom, showStatus, sizes: { panel, bottom, multi }, bottomTab }`. **Belum ada `showWeb`** (butir 67 menambahkannya). `PRESETS` (Standar/Fokus penampil/Ringkas) adalah `Partial<LayoutPrefs>`; preset tidak menyentuh bidang yang tidak disebutkannya.
- **Kerangka daerah** (`web/src/modules/countrylock/components/workbench/workbench-frame.tsx`): tiga region `react-resizable-panels` — horizontal `[panel kontrol | kolom tengah]`, vertikal `[editor | panel bawah]` (hanya `showBottom` yang membuat `bottom` ResizablePanel dirender; **`editor` SELALU dirender, tidak ada mekanisme lipat untuknya** — ini yang harus ditambah untuk `showWeb`, §5.3). Properti `editorLeft` hanya dipakai rentang `small` + Multi (tab "Perangkat"/"Penampil" bergantian); belum ada split tabel-perangkat/penampil horizontal untuk rentang `medium`/`wide` pada Multi (itu bagian dari isi `editor` yang disuplai halaman, belum dibangun — Tugas 6).
- **Kontrol navbar** (`web/src/modules/countrylock/components/workbench/nav-controls.tsx`): tombol ganda mode, menu Layout (preset radio + TIGA kotak centang: Panel kontrol/Panel bawah/Bilah status — **belum ada "Panel web"**, butir 67 menambah baris keempat ke array yang sama), tombol Palet. Struktur generik (`[key, text, hint] as const` array yang di-`map`) membuat penambahan baris keempat sepele.
- **Kolam kredensial** (`countrylock/src/credentials/pool.ts`, dipindah dari `multi/credentials.ts`): `CredentialStore` = `{ add, entries, touch, touchMany, prune, retain, count, clear }`. **Tidak ada `remove(id)` atau `update(id, cred, now)`** — butir 63 menambah keduanya.
- **Jembatan v17** (`countrylock/src/bridge-channels.ts`, `bridge-contract.ts`): `credentialAdd({username,password}) -> id`, `credentialStatus() -> {count}` (HANYA jumlah, sesuai komentar sumber "Sandi hanya masuk; yang keluar hanya jumlah"), event `qc:credentials:changed` (tanpa muatan kecuali jumlah). `device.readInfo`/`inject.run` menerima `target.username/password` opsional; kosong = proses utama mencoba profil bundel lalu kolam. **Tidak ada kanal list/edit/remove** — butir 63 menambahkannya, membawa username, id, DAN sandi apa adanya (rancangan awal "TIDAK PERNAH sandi, sesuai A4" dibalik pemilik produk pada hari yang sama; lihat §5.10 dan catatan A4 di atas).
- `InjectProgressDto.stage`: masih `'connecting' | 'sending' | 'running' | 'completed' | 'failed' | 'cancelled'` (tidak berubah oleh Tugas 1-4/10-12). `inject-runner.ts`: satu panggilan `deps.runInject` tunggal yang mengembalikan `outcome.ok`; TIDAK ADA langkah baca-ulang info perangkat setelah skrip berjalan. Butir 64 menambah langkah ini.
- `web/src/app/shell/app-shell.tsx`: `HeaderSlot`/`HeaderSlotProvider` sudah ada (Tugas dasar sebelum workbench), `staticData.bleed` sudah ada. Tombol `CatalogSyncButton` dan `BundleSyncChip` BELUM dipindah ke bilah status (masih di tempat lama) — butir 61 belum dikerjakan.

## 4. Pendekatan

| Hal | Diambil | Ditolak |
|---|---|---|
| Panel dapat diubah ukuran | `react-resizable-panels` (sudah terpasang, Tugas 3) | — (selesai) |
| Navbar tunggal | `HeaderSlot` (sudah ada) | — (selesai) |
| Padding | `staticData.bleed` (sudah ada) | — (selesai) |
| Penyimpanan susunan | `localStorage` `LayoutPrefs v:1`, diperluas dengan `showWeb: boolean` (bawaan `true`) dalam versi yang sama (bukan `v:2`): belum ada rilis desktop yang membaca kunci ini, jadi tidak ada data lama untuk dimigrasikan; parsing defensif yang ada (`boolOr`) sudah menangani bidang baru yang hilang | Menaikkan versi skema (`v:2`) — tidak perlu, belum pernah dirilis |
| Lipat "Panel web" | Prop baru `showWeb: boolean` pada `WorkbenchFrame`; saat `false` di Tunggal, `editor` ResizablePanel diberi `defaultSize={0}`/disembunyikan dan `bottom` mengisi 100% (pola yang sama dengan toggle panel lain yang sudah ada, bukan `display:none` CSS manual seperti di mockup statis, karena di sini layout ditata `react-resizable-panels`, bukan flex mentah); saat `false` di Multi, yang dilipat adalah SISI PENAMPIL dari split tabel|penampil di DALAM `editor` (dikerjakan Tugas 6, bukan di `WorkbenchFrame`) | Overlay/kotak keterangan yang menimpa penampil tanpa mengubah ukuran region (ditolak pemilik eksplisit, lihat ringkasan ronde I pada riwayat percakapan) |
| Status bar dan Data Item | `BundleSyncChip` dan `CatalogSyncButton` (relabel "Data Item") dipindah dari badan halaman/header ke dalam `status` yang disuplai `WorkbenchFrame`; tombol sinkron yang sama juga masuk ke palet perintah | Mempertahankan tombol inline di halaman (bertentangan G9/butir 61) |
| Tabel Multi | `DataTable` kit (`web/src/components/data-table/`): kolom checkbox, `RowActions` dropdown, `BulkBar` dari `useRowSelection` | Tabel ad-hoc yang sudah ada (`DeviceActions` lama per baris, tanpa checkbox) |
| Antrean kredensial Tunggal | Kolam kredensial bersama (sudah ada, Tugas 5 draf 1); DIPERLUAS: `CredentialStore.remove(id)`/`update(id, cred, now)` (pool.ts, murni), kanal jembatan `credentialList() -> {id, username, password}[]` (**sandi ikut terkirim, A4 dibatalkan 2026-12-07**), `credentialUpdate({id, username, password}) -> boolean`, `credentialRemove(id) -> boolean` (tetap v17 — bridge BELUM dipush/dirilis, jadi aman diperluas di tempat tanpa menaikkan versi; bila sudah pernah dipush, akan perlu v18) | Menyamarkan sandi di daftar (pilihan awal yang kemudian dibalik sendiri oleh pemilik produk pada hari yang sama) |
| Hasil inject Tunggal | Tahap baru `'verifying'` pada `InjectProgressDto.stage` (opsional field `info?: {model,serial,country}` yang terisi mulai tahap ini); `inject-runner.ts` melakukan satu panggilan baca-ulang info perangkat SETELAH `runInject` sukses, SEBELUM mengembalikan `completed`; SN masuk Draft Serial begitu event `verifying` dengan `info` terisi diterima UI, ditandai `needsRecheck` bila event berikutnya `failed` (dengan `info` masih terisi) | Mengubah mesin Multi untuk perilaku serupa (ditolak, N2) | (Diubah 2026-12-27: baca-ulang yang gagal tidak membuat hasil `failed`; `2026-12-27-country-lock-port-kredensial-inject-design.md` §4.)
| Pengalih interface | Dokumentasi saja (§5.13); tidak ada kode | Membangun kontrol UI tanpa backend (kontrol mati) |
| OCR/pairing ponsel | Dokumentasi saja (§5.14); tidak ada kode | Membangun jalur unggah foto/pairing tanpa pengenal OCR nyata |

## 5. Rancangan

### 5.1 Cangkang, navbar, sidebar

- Ruang kerja menempati seluruh `<main>` (G3): `staticData.bleed: true` pada `/country-lock`. `AppShell` menurunkan `<main className>` dari `bleed`. Tinggi ruang kerja = `100dvh` dikurangi tinggi header dan jumlah tinggi elemen `[data-app-banner]` yang tampil.
- `HeaderSlot` menampung: pemisah, **tombol ganda Tunggal | Multi** (5.2), tombol **Layout: <nama>** (menu, kini empat kotak centang), tombol **Palet perintah**. Kontrol bawaan web tidak berubah.
- Tidak ada bilah ikon aktivitas dan tidak ada sidebar kedua.

### 5.2 Mode Tunggal | Multi

Tidak berubah dari draf pertama: tombol ganda di navbar, ditolak saat inject berjalan, menu Layout tidak pernah mengganti mode (butir 52).

### 5.3 Daerah, ukuran, dan "Panel web"

```
┌ navbar web (☰ breadcrumb | mode | layout | palet … lokasi bundel bell tema avatar) ┐
│ panel kontrol │ editor (Tunggal: penampil; Multi: tabel | penampil)                │
│               ├──────────────────────────────────────────────────────────────────┤
│               │ panel bawah: Hasil inject · Log · Draft Serial                    │
├ bilah status (Data Item, router, jaringan …) ──────────────────────────────────────┤
```

- Tiga kelompok `react-resizable-panels` tidak berubah dari draf pertama (lihat §4). Klik dua kali pembatas = ukuran bawaan; panah = geser 16 px; pembatas dapat difokus.
- Panel kontrol, panel bawah, dan **panel web** dapat dilipat (menu Layout, pintasan yang ada untuk kontrol/bawah, lihat §5.11). Saat panel kontrol tersembunyi, tombol "Tampilkan panel kontrol" muncul di ujung kiri deretan tab editor (butir 58).
- **Panel web** (`showWeb`, butir 67): lipatan SUNGGUHAN, bukan overlay. Pada Tunggal, menyembunyikannya membuat region `editor` berukuran 0 dan `bottom` mengisi 100% tinggi kolom tengah — pola yang sama dengan `showBottom=false` membuat `editor` mengisi 100%, hanya dibalik. Pada Multi, yang dilipat adalah sisi penampil di DALAM `editor` (lihat §5.5); tabel perangkat mengisi lebar penuh `editor`, panel bawah tidak berubah ukuran.
- **Keadaan kosong (pilihan perancang, dapat diubah pemilik)**: bila di Tunggal operator menyembunyikan Panel web DAN Panel bawah sekaligus, kolom tengah kehabisan isi. Daripada memblokir salah satu toggle (menambah logika saling-kunci yang tidak ada pada kombinasi tiga toggle lain yang sudah berlaku), kolom tengah menampilkan status kosong sederhana ("Semua panel tersembunyi") dengan dua tombol pulihkan (Panel web, Panel bawah). Konsisten dengan pola "tanpa saling-kunci antar toggle layout" yang sudah ada; mudah diubah belakangan bila pemilik lebih suka diblokir.
- Perbesar panel bawah (`Ctrl+Shift+J`): tidak berubah dari draf pertama.

### 5.4 Panel kontrol

Bagian berlabel yang dapat dilipat: **Perangkat target** (Tunggal: Merk, Tipe, Firmware, BU, Lokasi) atau **Konfigurasi batch** (Multi: sama + "Bersamaan 1-32"), dan **Kredensial** (§5.10, kini daftar username bukan jumlah saja). Bagian **Koneksi** (kartu jaringan dan router) TETAP di panel kontrol seperti draf pertama — bukan dipindah ke bilah status; hanya ringkasan sinkron bundel/Data Item yang pindah ke bilah status (butir 61 hanya menyebut itu). Di dasar panel, selalu terlihat: tombol utama **Inject**/**Inject All** + **Cancel All**, dan kotak centang **Auto Inject**.

Letak **pengalih interface** di mockup (langsung di bawah "Pengaturan inject", di atas "Kredensial dinamis") dicatat sebagai rancangan maju saja — lihat §5.13. Tidak ada kode untuk itu di panel kontrol putaran ini.

### 5.5 Editor

- **Toolbar tipis permanen** (butir 68, 2026-12-07; menjawab butir 58 yang perlu disesuaikan setelah model tab per perangkat dihapus butir 60): satu baris di ATAS isi editor, SELALU ada (Tunggal maupun Multi), berisi di kiri tombol "Tampilkan panel kontrol" (hanya tampil saat panel kontrol tersembunyi) dan di kanan tombol ikon mata **"Tampilkan atau sembunyikan panel web"** (jalur toggle KETIGA untuk `showWeb`, selain menu Layout §5.7 dan palet §5.11 — operator tidak perlu membuka menu untuk ini). Tombol mata SELALU ada di toolbar ini, terlepas dari ada/tidaknya baris terpilih di tabel Multi.
- **Isi editor**: Tunggal = satu penampil (tanpa sub-tab lagi, lihat di bawah); Multi = tabel perangkat sebagai bagian `editor` + penampil perangkat yang dipilih, berdampingan secara horizontal pada rentang `medium`/`wide` (split baru, Tugas 6) dan bergantian sebagai tab pada rentang `small` (`editorLeft`, sudah ada).
- **Data perangkat BUKAN lagi sub-tab di editor** (butir 60, menggantikan butir 55 draf pertama): Tipe, Serial, Negara, Firmware, Alamat, Status, "Di draft Serial", Aktivitas terakhir, sumber kredensial dipindah jadi **kolom "Data perangkat" di tab "Hasil inject" panel bawah** (sejak 2026-12-27) (§5.6), mengikuti baris yang sedang dilihat. Editor HANYA berisi penampil halaman web (Tunggal) atau tabel+penampil (Multi); "Riwayat inject" juga pindah ke panel bawah sebagai bagian tab "Log" (per-perangkat, lihat §5.6) — editor tidak lagi punya sub-tab sama sekali.
- **Tabel perangkat Multi** (butir 62, konvensi kit `DataTable`): kolom checkbox paling kiri (seleksi baris untuk aksi massal), Alamat, Tipe, Serial, Status (badge: "Selesai · ID", progres, "Antri", "Menunggu", "Ditolak" dengan tombol inline **"Isi kredensial…"** saat `credentialsExhausted` — lihat §5.10), kolom Aksi berisi SATU tombol dropdown per baris ("Lihat Detail", "Inject", "Stop", "Hapus"; isi menu menurut status baris, pola `RowAction.submenu` yang sudah ada di kit). `BulkBar` muncul dari pilihan checkbox (aksi massal: Inject, Stop, Hapus atas baris terpilih yang memenuhi syarat — pola `useBulkAction({eligible})` yang sudah ada di kit). Klik badan baris (bukan checkbox/Aksi) = pilih baris itu sebagai yang ditampilkan di penampil DAN di tab "Data perangkat"/"Log" panel bawah (menggantikan tombol "Lihat" lama dan tab-per-perangkat lama). Chip hitungan (Inject, Selesai, Gagal, Antri) dan tombol Scan, Stop antrean tetap di atas tabel.
- Penampil hanya hidup saat Panel web tampil (§5.3) dan, pada Multi, hanya untuk baris yang sedang dipilih; berpindah baris terpilih memuat ulang penampil ke IP baris itu (perilaku `DeviceWebPanel` yang ada).

### 5.6 Panel bawah

Tiga tab (G1, G6; keputusan pemilik 2026-12-27, lihat §9): **Hasil inject** (dua kolom: Data perangkat dan status inject di kiri, log SSH di kanan), **Log**, **Draft Serial**.

(Isi Hasil inject, Log, dan Data perangkat diubah keputusan pemilik 2026-12-24 dan 2026-12-27, lihat §9.)

- **Hasil inject**:
  - Tunggal: progres inline bertahap — **Terhubung → Kirim skrip → Simpan ke SN → Verifikasi** (dari `InjectProgressDto.stage`: `connecting → sending → running → verifying → completed/failed/cancelled`; label UI "Simpan ke SN" dipasang pada SAAT transisi ke `verifying`, bukan tahap tersendiri di kontrak) lalu hasil akhir (`lastResult`: berhasil/gagal/dibatalkan, waktu, pesan, Model/Serial/Negara/Alamat) dengan tombol Batal selama berjalan.
  - **Tahap `verifying` (butir 64, baru)**: setelah `runInject` (skrip SSH) sukses, `inject-runner.ts` melakukan SATU baca-ulang info perangkat (memakai `deps.readDeviceInfo` yang sudah ada, bukan fungsi baru) untuk memastikan perangkat masih menjawab dan melaporkan model/serial yang masuk akal. `InjectProgressDto` mendapat field opsional `info?: { model: string; serial: string; country: string }`, terisi mulai event `verifying`. UI (hook `useCountryLock` atau turunannya) menulis baris Draft Serial BEGITU menerima event `verifying` dengan `info` terisi (SN sudah diketahui; tidak menunggu `completed`). Bila event berikutnya untuk inject yang sama adalah `completed`: baris draft dikonfirmasi biasa. Bila `failed` (dengan `info` masih terisi, artinya gagal SAAT verifikasi, bukan sebelum): baris draft TIDAK dihapus, diberi bendera `needsRecheck: true` (baru, terpisah dari status centang draft yang ada) dan ditandai "Perlu dicek ulang" di tabel Draft Serial. Bila `failed` TANPA `info` (gagal sebelum SN pernah diketahui — galat konek/kirim skrip): tidak ada baris draft sama sekali, seperti sekarang. (Diubah 2026-12-27: baca-ulang yang gagal tidak membuat hasil `failed`; `2026-12-27-country-lock-port-kredensial-inject-design.md` §4.)
  - Multi: ringkasan batch (hitungan status, pesan mesin) — TIDAK mendapat tahap `verifying` atau `needsRecheck` (N2; mesin Multi mencatat SN hanya setelah seluruh alurnya sendiri menyatakan sukses, tidak berubah).
- **Log**: Tunggal = `useCountryLock.log` untuk perangkat/baris yang sedang dilihat; Multi = log baris Multi yang sedang dipilih di tabel (`MultiDeviceDto.log`, bukan lagi gabungan semua perangkat — menggantikan "gabungan log semua perangkat" draf pertama, karena Data perangkat/Log sekarang mengikuti satu baris terpilih, konsisten dengan model G6). Sandi tetap disamarkan di sumbernya.
- **Draft Serial** (diubah 2026-12-30, pemilik produk; lihat §9): daftar draft yang SAMA dengan form Catat Serial Number (`draft-list.tsx`: `StagingTable` atau `StagingCards`), jumlah baris di kepala tab, tombol "Catat Serial Number" (`RecordDialog`; hanya `canRecord`).
- **Data perangkat** (butir 60; sejak 2026-12-27 kolom kiri tab "Hasil inject"): Tipe, Serial, Negara, Firmware, Alamat, Status, "Di draft Serial", Aktivitas terakhir, sumber kredensial — untuk perangkat/baris yang sedang dilihat (Tunggal: `info` + `lastResult`; Multi: `MultiDeviceDto` baris terpilih). Nilai yang belum dibaca tampil "—". Ini adalah isi yang SAMA dengan sub-tab "Data perangkat" draf pertama, hanya dipindah lokasinya.

### 5.7 Layout, preset, penyimpanan

- Menu **Layout** (navbar): preset Standar/Fokus penampil/Ringkas (tidak berubah; preset tidak menyentuh `showWeb`, jadi nilainya ikut apa pun yang tersimpan sebelumnya — preset HANYA mengatur bidang yang disebutkan di `PRESETS`, sesuai perilaku `withPreset` yang ada); EMPAT kotak centang **Panel kontrol, Panel bawah, Panel web, Bilah status** (butir 67; baris keempat ditambahkan ke array `[key,text,hint]` di `LayoutMenu`, tanpa pintasan untuk Panel web — lihat §5.11); **Simpan susunan saat ini…** dan **Atur ulang ke bawaan**.
- Data tersimpan: `LayoutPrefs` tetap `v: 1`, ditambah bidang `showWeb: boolean` (bawaan `true`), diparse defensif seperti bidang lain (`boolOr`). Tidak perlu migrasi kunci (belum pernah dirilis).
- Mode (Tunggal/Multi) tidak ikut disimpan.

### 5.8 Layar kecil (G7)

Tidak berubah dari draf pertama (tiga rentang ≥1100/900-1099/<900; `window.ts` `minWidth: 800, minHeight: 560`). Panel web pada rentang kecil mengikuti aturan tab `small` yang sudah ada (§5.5 lama): menyembunyikan Panel web di rentang `small` menyembunyikan tab "Penampil", menyisakan tab "Perangkat".

### 5.9 Penampil: aturan z-order, seret, sertifikat, dan lipat Panel web

- Aturan sembunyi yang ada tetap (overlay terbuka, `blocked`, geometri, lipatan, gagal, seret pembatas — A3) ditambah **`showWeb === false`**: proses utama dipanggil `deviceWeb.setVisible(false)` dan BUKAN `deviceWeb.close()` — bedanya penting: `close()` membuang sesi `WebContentsView` (muat ulang saat dibuka lagi), `setVisible(false)` hanya menyembunyikan dan BERHENTI mengirim `setBounds` (hemat kerja) TANPA membuang sesinya, sehingga halaman perangkat tetap hidup dan tidak dimuat ulang saat Panel web ditampilkan kembali (review focus: lipatan tidak boleh berarti reload). Ini pola yang SAMA dengan alasan sembunyi yang sudah ada (overlay/lipatan), bukan mekanisme baru.
- Kotak keterangan menggantikan penampil selama tersembunyi karena lapisan melayang ("Penampil disembunyikan sementara …"); saat tersembunyi karena `showWeb===false`, TIDAK ADA kotak keterangan — region `editor` memang hilang dari layout (§5.3), bukan ditimpa kotak.
- **Tanpa peringatan sertifikat** (butir 54): tidak berubah dari draf pertama.
- **Pintasan mati selama fokus di penampil** (termasuk pintasan baru apa pun): TIDAK diperbaiki putaran ini, risiko yang sudah diterima (§8, draf pertama) — Panel web sendiri tidak menambah pintasan baru (hanya lewat menu/palet), jadi tidak memperburuk ini.

### 5.10 Antrean kredensial bersama (G5, butir 53, 63)

- Kolam kredensial (`CredentialStore`, sudah ada §3a) DIPERLUAS murni di `countrylock/src/credentials/pool.ts`: `remove(id): boolean` (membuang entri ber-id; `false` bila id tak ada atau sedang dipegang/`held`), `update(id, cred, now): boolean` (menimpa username/password entri ber-id yang MASIH ADA, menyegarkan `usedAt`; `false` bila id tak ada, sedang dipegang, atau `cred` kosong — ditolak seperti `add`). Keduanya TIDAK mengubah `nextId`/urutan entri lain (konsisten dengan komentar "membuang satu entri tidak menggeser perangkat lain ke password lain").
- Jembatan v17 DIPERLUAS (bridge ini belum pernah dipush/dirilis — aman diperluas di tempat tanpa menaikkan nomor versi; `CREDENTIALS_BRIDGE_VERSION` tetap 17): kanal baru `credentialList(): { id: number; username: string; password: string }[]` (**sandi IKUT terkirim — A4 dibatalkan, butir 63 diubah 2026-12-07**), `credentialUpdate({ id, username, password }): boolean`, `credentialRemove(id): boolean`. Event `qc:credentials:changed` tetap tanpa muatan (renderer memanggil ulang `credentialList`/`credentialStatus`).
- Web: bagian "Kredensial" di panel kontrol (§5.4) menampilkan DAFTAR baris `{username, password, id}` dengan **sandi tampil apa adanya** (bukan disamarkan), tombol Hapus per baris (`credentialRemove`), tombol "Tambah" membuka dialog kosong dan tombol "Ubah" per baris membuka dialog YANG SUDAH DIISI username dan password baris itu (operator dapat melihat dan menyunting nilai tersimpan); Simpan memanggil `credentialAdd` (baru) atau `credentialUpdate({id, ...})` (mengubah entri yang sudah ada).
- **Kredensial ditolak terlihat saat baca, bukan hanya setelah mencoba Inject** (fitur UI baru, dibangun di atas field yang SUDAH ADA): `MultiDeviceDto.credentialsExhausted` (sudah ada di §3a) ditampilkan di badge status baris tabel Multi sebagai "Ditolak" dengan tombol inline **"Isi kredensial…"** (§5.5) yang membuka dialog tambah kredensial (di atas) terfokus pada profil/Merk baris itu; menyimpan kredensial baru lalu memicu aksi "Ulangi" yang sudah ada untuk baris itu (perilaku Retry/`advanceCredential` di `engine.ts` tidak berubah, hanya dipicu otomatis dari dialog). Pada Tunggal, status serupa ditampilkan di bagian "Hasil inject" bila kredensial profil ditolak dan kolam kosong.
- Di luar cakupan (tidak berubah dari draf pertama): membuang `username/password` profil dari `BundleDto` yang dikirim ke renderer — TIDAK diperlukan lagi sebagai mitigasi risiko (A4 dibatalkan), tetap di luar cakupan karena tidak ada alasan lain untuk mengubahnya.

### 5.11 Pintasan dan palet perintah

- Palet perintah (`Ctrl+Shift+P`): daftar yang ada ditambah **"Tampilkan atau sembunyikan panel web"** (tanpa pintasan khusus — `Ctrl+Alt+V` sudah dipakai preset "Fokus penampil", butir 59). Toggle `showWeb` kini punya TIGA jalan (butir 67, 68): kotak centang menu Layout (§5.7), perintah palet ini, dan tombol ikon mata di toolbar editor (§5.5) — ketiganya memanggil `layout.setFlag('showWeb', ...)` yang sama.
- Tabel pintasan (`useWorkbenchShortcuts`) tidak bertambah entri baru selain yang sudah ada di butir 59 (`Ctrl+Shift+P`, `Ctrl+J`, `Ctrl+Shift+J`, `Ctrl+Alt+B`, `Ctrl+Alt+V`, `Ctrl+Alt+M`, `Ctrl+Enter`). Pintasan pengalih interface (`Ctrl+Alt+[`/`Ctrl+Alt+]`) yang tampil di mockup TIDAK diimplementasikan (§5.13 — tidak ada kontrolnya untuk dipintas).

### 5.12 Aksesibilitas

Tidak berubah dari draf pertama. Tambahan: tab panel bawah (kini tiga, Data perangkat ada di dalam "Hasil inject") memakai peran `tablist/tab`; kotak centang Panel web di menu Layout memakai `menuitemcheckbox` seperti tiga lainnya.

### 5.13 Pengalih interface (rancangan maju — TIDAK diimplementasikan)

Dicatat di sini sebagai referensi desain untuk fase mendatang (belum punya nama atau rencana; di luar cakupan router fase 5a butir N5). Diperoleh dari pemetaan konfigurasi legacy `.QC` dan `2026-11-06-countrylock-legacy-behavior.md` §1.6:

- **Model mental yang benar** (koreksi dari rancangan pertama yang keliru memodelkan ini sebagai "ganti perangkat"): pada mode Tunggal, alamat IP target TETAP (`mode.single.ip` di konfigurasi legacy, mis. `192.168.88.50` untuk Ubiquiti atau `192.168.88.1` untuk Mikrotik). Yang berganti adalah PORT ROUTER yang dijembatani ke alamat itu (`ether2`, `ether3`, `ether4`, …), lewat tiga perintah SSH berurutan ke router jump (`SwitchBridgePort`): lepas semua port dari bridge kecuali port komputer sendiri (`interfaceComp`), lalu tambahkan port target ke bridge yang sesuai (`UBNTSingle` untuk Ubiquiti, `BridgeAll` untuk Mikrotik, dari `mode.single.interfaceBridge`).
- **Daftar port dapat diatur per komputer** (`server.interfaceList`, bawaan legacy `ether1,ether2,ether3,ether4,ether5`, dikurangi `interfaceComp` milik komputer itu sendiri) dan berputar (loop) saat mencapai akhir daftar.
- **Mode Multi TIDAK memerlukan pengalih ini**: Multi menjembatani SEMUA interface ke satu bridge sekaligus (`BridgePortSetup`), bukan merotasi satu per satu — makanya pengalih ini HANYA relevan untuk Tunggal.
- **Rancangan UI yang disetujui pemilik di mockup** (untuk dibangun nanti, setelah fase 6 mendefinisikan backend-nya): bar di panel kontrol Tunggal, tepat di bawah "Pengaturan inject" dan di atas "Kredensial dinamis", berisi: tombol ◀ (interface sebelumnya), trigger dropdown bertuliskan nama interface aktif + model perangkat di belokan itu (klik membuka daftar semua interface konfigurasi untuk loncat langsung), tombol ▶ (interface berikutnya); rotasi berputar (loop) dari daftar; pintasan usulan `Ctrl+Alt+[`/`Ctrl+Alt+]` (TIDAK didaftarkan di tabel pintasan nyata, §5.11, sampai kontrolnya benar beroperasi).
- Pekerjaan yang masih dibutuhkan sebelum ini dapat dibangun: rute/kanal jembatan untuk menjalankan `SwitchBridgePort` dari desktop (saat ini rotasi bridge Tunggal dimatikan sementara, spek sinkron bundel §9 butir 20b), UI pengaturan daftar interface per komputer, dan keputusan pemilik tentang di mana daftar itu disimpan (per `settings.json` desktop lokal, bukan di bundel server — bundel server dibagikan ke semua komputer, sedangkan daftar interface adalah properti satu komputer fisik).

### 5.14 OCR dan pairing ponsel (rancangan maju — TIDAK dibangun)

Dicatat sebagai referensi desain, konsisten dengan penundaan OCR stiker yang sudah berlaku (CLAUDE.md) dan L4.6 (OCR = Fase 4 terpisah di spek Multi-Device). Rancangan di mockup (papan `Dinamis.dc.html`): kredensial dari OCR via kamera bawaan (panel persisten yang membaca label kredensial pabrik dari kamera) ATAU lewat ponsel yang di-pairing per akun (kode QR sekali, ponsel mengambil foto dan mengenali teksnya, hasilnya masuk ke antrean kredensial yang sama seperti tambah manual). Tidak ada task implementasi untuk ini di rencana §-nya; akan dirancang ulang sebagai spek tersendiri saat fase OCR dikerjakan.

**Syarat rancangan tambahan (butir 69, disetujui pemilik 2026-12-07, untuk builder fase OCR mendatang)**: pada mode Tunggal, bila kamera OCR bawaan sedang aktif DAN Panel web disembunyikan (`showWeb===false`, §5.3), panel OCR tetap tampil — sama seperti pada mode Multi (di mana OCR tidak pernah ikut tersembunyi karena bukan bagian dari region `editor` yang dilipat `showWeb`). Alasan: OCR adalah alat bantu entri kredensial yang independen dari penampil halaman perangkat.

## 6. Pengujian

- Murni: serialisasi/parsing susunan (`v:1` + `showWeb`, bidang rusak, kunci per akun), tabel pintasan, kolam kredensial (TTL, urutan bawaan→antrean, `PERMISSION_DENIED` lanjut, **`remove`/`update` baru**: id tak ada, id dipegang, pasangan kosong ditolak), skema jembatan v17 diperluas (`credentialList`/`credentialUpdate`/`credentialRemove`, `credentialList` membawa sandi apa adanya sesuai butir 63), **tahap `verifying` baru** (`InjectProgressDto` dengan `info`, `inject-runner.ts`: sukses skrip lalu baca-ulang sukses = `completed`; sukses skrip lalu baca-ulang gagal = tetap berhasil dengan status "perlu dicek ulang" (diubah 2026-12-27, disetujui pemilik produk); galat sebelum skrip sukses = `failed` tanpa `info`).
- Web (vitest + testing-library): kotak centang Panel web di menu Layout (lipat sungguhan, bukan overlay — assert region hilang dari DOM/layout, bukan hanya kelas CSS berganti), tabel Multi dengan `DataTable` kit (checkbox, dropdown aksi per baris, `BulkBar`), kolom "Data perangkat" di panel bawah (Tunggal dan Multi, ikut baris terpilih), tahap `verifying` pada panel "Hasil inject" (SN tercatat ke Draft Serial saat `verifying` diterima, ditandai `needsRecheck` saat `failed` dengan `info` terisi, tidak dicatat saat `failed` tanpa `info`), daftar kredensial (sandi tampil apa adanya di daftar dan di dialog Ubah; dialog Ubah terisi nilai lama; dialog Tambah mulai kosong), tombol "Isi kredensial…" inline pada baris `credentialsExhausted`, keadaan kosong Tunggal (Panel web + Panel bawah tersembunyi sekaligus).
- Desktop (vitest Node): `deviceWeb.setVisible(false)` dipanggil (bukan `close()`) saat `showWeb` dimatikan — pengujian lewat mock IPC, memastikan tidak ada muat ulang; `ipc.ts` menerima `credentialList/Update/Remove` dan meneruskannya ke `CredentialStore`.
- Perangkat nyata (checklist E2E bagian P, diperluas): seret pembatas melewati area penampil, preset dan ingatan per akun (termasuk `showWeb`), jendela 800×560, Multi dengan tabel `DataTable` + kolom Data perangkat, Tunggal dengan antrean kredensial (tambah/ubah/hapus, kredensial bawaan ditolak lalu antrean berhasil), **Panel web disembunyikan lalu ditampilkan lagi TANPA memuat ulang halaman perangkat** (butir baru, kritis — buktikan `setVisible` bukan `close`), tahap `verifying` pada perangkat nyata yang gagal merespons setelah skrip (SN tercatat lalu ditandai "Perlu dicek ulang").

## 7. Dampak pada dokumen lain

Spek induk §9: butir 60-67 (lihat dokumen itu, bukan disalin di sini — lihat catatan di kepala dokumen ini). Butir 55 di spek induk ditandai DIGANTIKAN butir 60. `2026-12-07-country-lock-ruang-kerja-design.md`: tidak berubah dari draf pertama (§5.1/§5.3 ditandai digantikan; butir 48 digantikan butir 50). `2026-11-19-desktop-multi-device-design.md`: antrean kredensial (L4.6) kini berlaku bersama mode Tunggal DAN tampil sebagai daftar `{username, password}` LENGKAP, sandi apa adanya (bukan cuma jumlah) — A4/L4.6 DIBALIK untuk sandi (keputusan pemilik produk 2026-12-07, butir 63; lihat A4 di §3 dan §5.10 dokumen ini), bukan lagi dipertahankan. `2026-12-06-country-lock-router-fase-5a-design.md`: butir N5 dirujuk sebagai alasan pengalih interface tidak dibangun (§5.13); dokumen itu sendiri tidak diubah. CLAUDE.md: ganti butir "ruang kerja dua kolom" dengan ringkasan ruang kerja ini (termasuk tab Data perangkat bersama, bukan sub-tab per perangkat). Checklist `docs/e2e-checklist-desktop.md`: bagian P diperluas (lihat §6). Fragmen changelog `server/changelog.d/` dan `desktop/changelog.d/` (perubahan `web/` dihitung keduanya).

**Rencana implementasi** (`docs/superpowers/plans/2026-12-07-country-lock-workbench.md`): Tugas 1-4, 10-12 SUDAH SELESAI dan tidak ditulis ulang. Tugas 5 (sebagian: `CredentialStore`) sudah ada dasarnya, diperluas. Tugas 5 (bagian panel kontrol UI), 6 (editor+isi perangkat), 7 (panel bawah), 8 (status bar+palet+pintasan), 9 (integrasi), 13 (pengkabelan kredensial Tunggal) ditulis ulang total mengikuti rancangan di atas. Tugas baru ditambahkan untuk: perluasan `CredentialStore`+jembatan (list/update/remove), tahap `verifying`+`needsRecheck`, dan tabel `DataTable` Multi.

## 8. Risiko

- **Penampil belum pernah diuji di perangkat nyata** (tidak berubah dari draf pertama) — termasuk sekarang perilaku `setVisible(false)` untuk Panel web, yang BELUM terbukti tidak memuat ulang halaman di Electron/`WebContentsView` nyata (baru terbukti benar secara desain/kode, lewat mock).
- Menyembunyikan penampil selama seret mengubah isi layar sekejap (tidak berubah).
- Pintasan mati saat fokus di penampil (tidak berubah, diterima).
- Antrean bersama menyentuh mesin Multi tidak lagi berisiko SEBESAR draf pertama untuk bagian `verifying` (karena N2 mengecualikan Multi dari perubahan itu), tetapi perluasan `CredentialStore` (`remove`/`update`) tetap menyentuh kolam yang dipakai mesin Multi — mitigasi sama: tes mesin dijalankan penuh sebelum menyentuh jalur Tunggal.
- **Baris Draft Serial yang `needsRecheck` dapat terlupakan operator** bila tidak ditandai cukup mencolok di tabel Draft Serial (operator biasa melihat draft sebagai "siap dicatat"). Mitigasi: badge warna beda ("Perlu dicek ulang" vs status centang biasa) dan hitungan terpisah di tab bila memungkinkan (diserahkan ke builder, bukan keputusan pemilik — kosmetik).
- ~~Daftar kredensial yang hanya menampilkan username (bukan sandi)...~~ TIDAK BERLAKU LAGI (A4 dibatalkan 2026-12-07, butir 63 diubah): daftar kini menampilkan sandi apa adanya, sehingga risiko ini hilang. Risiko PENGGANTI yang diterima pemilik: sandi router-jump dan sandi perangkat terlihat di renderer (proses yang juga memuat halaman admin perangkat pihak ketiga lewat `WebContentsView` terpisah) — diterima karena aplikasi berjalan lokal untuk satu operator, konsisten dengan butir 42.
- UI hibrid dapat lebih baru daripada aplikasi desktop terpasang: jembatan v17 yang diperluas tetap v17 (kanal baru, bukan versi baru) — UI baru di jembatan v17 LAMA (sebelum perluasan ini dirilis) akan mendapati kanal `credentialList/Update/Remove` tidak ada; perlu `supported`/deteksi keberadaan kanal, bukan hanya nomor versi, ATAU dipastikan jembatan v17 belum pernah dirilis ke siapa pun di luar cabang ini (benar per §3a: belum dipush/dirilis) sehingga aman menganggap SEMUA v17 di lapangan sudah membawa kanal baru begitu dirilis bersama.

## 9. Keputusan

Lihat `2026-11-28-country-lock-sync-bundel-design.md` §9 butir 50-67 (termasuk butir 55 yang DIGANTIKAN butir 60). Tidak disalin ulang di sini agar kedua dokumen tidak menyimpang; tiap keputusan ditulis sekali, di tempat tunggal itu.

Pilihan perancang yang dapat diubah pemilik (draf pertama, masih berlaku): (a) `react-resizable-panels`; (b) dialog progres inject diganti panel inline; (c) penampil disembunyikan selama pembatas diseret; (d) kolom Tipe dan Serial di tabel Multi; (e) kunci susunan memakai `anon` untuk sesi tanpa login; (f) mode tidak persisten.

Pilihan perancang BARU (dapat diubah pemilik): (g) keadaan kosong Tunggal (Panel web + Panel bawah tersembunyi) ditampilkan sebagai status dengan dua tombol pulihkan, bukan diblokir (§5.3); (h) badge "Perlu dicek ulang" pada Draft Serial (warna dan posisi persis diserahkan ke builder).

**Keputusan pemilik produk 2026-12-24 (sesudah mencoba aplikasi):**

- **Log SSH pindah ke tab Hasil inject** (sejak 2026-12-27 di kolom kanannya), tampil selama inject dan sesudahnya. Tab **Log** hanya peristiwa ringkas (mis. "Proses inject dimulai", "Country berhasil Indonesia"). Negara hanya disebut bila perangkat berhasil dibaca ulang sesudah skrip. Mesin Multi memisahkan keduanya (`log`, `sshLog`).
- **Hasil inject, Log, dan Data perangkat disimpan per interface router dan SN** (sejak 2026-12-27 hasil inject dan log SSH yang tampil mengikuti SN, lihat bawah), tetap tampil sesudah perangkat terputus dengan keterangan "Perangkat terputus, ini data terakhir" dan waktu pembaruannya. Yang tampil: perangkat yang terhubung, lalu yang terakhir di interface aktif, lalu yang terbaru. Perangkat baru di interface itu menggantikan tampilannya. [Pilihan implementer] Mode Tunggal: 20 perangkat terakhir di `localStorage` komputer (`qc.countrylock.devices`, log tersamar, **tanpa sandi**; dari kredensial hanya sumber dan username). Mode Multi: per MAC selama halaman terbuka, karena mesin Multi tidak tahu interface router.
- **Interface aktif berpindah = serial yang terbaca dibuang dan perangkat dibaca ulang**, karena alamat perangkat sama di semua interface.
- **Toast** yang dapat ditutup untuk proses inject (satu toast, diganti hasilnya; Multi satu toast per batch), pencatatan SN ke draft, ganti mode/bridge/interface, dan masalah yang tidak diketahui.
- "Kredensial tambahan" menjadi **"Kredensial"**; "(lihat kartu ...)" dihapus dari pesan router.
- **Tombol "Lihat perangkat" mode Tunggal dihapus**: penampil terbuka sendiri. Sesudah ditutup, "Muat ulang" di penampil membukanya lagi.
- **Draft Serial**: cari, ubah, dan hapus (keputusan pemilik 2026-12-28; bentuk tabel, konfirmasi hapus satu baris, dan batas render diubah 2026-12-30, butir di bawah).
- **Hasil inject disimpan ke riwayat Serial Number** (`data.inject` kejadian `recorded`/`recheck`: hasil, waktu, model, negara, firmware, interface; tanpa log SSH). "Perlu dicek ulang" kini diturunkan dari hasil itu dan ikut tersimpan di draft. Mode Multi tidak membaca ulang perangkat, jadi negaranya tidak dicatat.
- **Inject yang gagal dibaca karena perangkat memulai ulang menjadi berhasil sendiri** (Mode Tunggal). Alasan: skrip inject rutin diakhiri reboot, sehingga hasilnya hampir selalu "Gagal, perlu dicek ulang" padahal skrip selesai. Syaratnya: skrip selesai (tahap `verifying` tercapai), itu inject terbaru untuk SN tersebut, dan SN yang sama terbaca lagi, di interface mana pun, sesudah ping sempat putus atau dengan negara yang berubah (perangkat yang tidak pernah terputus dan negaranya tetap sama masih "Perlu dicek ulang"). Hasil inject, Log, toast, dan baris draft ikut berubah dengan negara yang baru terbaca; negaranya ditampilkan apa adanya, tidak dibandingkan dengan negara tujuan. SN lain atau skrip yang tidak selesai tetap gagal. Tetap berlaku sesudah tampilan dimuat ulang. Baris yang sudah disimpan ke Daftar Serial Number sebelum perangkat terbaca lagi tidak ikut berubah. [Pilihan implementer] Interface maju ke kandidat berikutnya seperti inject yang langsung berhasil, hanya di Mode Tunggal, dengan Merk yang sama, dan bila perangkat terbaca di interface yang sama dalam 10 menit. Batas: inject Mode Multi untuk SN yang sama tidak dihitung sebagai "inject terbaru"; bila aplikasi mati tepat di tengah inject ulang SN itu di interface lain, hasil inject sebelumnya masih dapat dipastikan. **Diubah 2026-12-27 (pemilik produk)**: bukti pergerakan ping dan batas interface/waktu di butir ini tidak dipakai; syaratnya SN yang sama terbaca bernegara Indonesia, interface tidak maju otomatis selama belum terverifikasi (`2026-12-27-country-lock-port-kredensial-inject-design.md` §4).

**Keputusan pemilik produk 2026-12-27 (sesudah mencoba aplikasi):**

- **Panel kontrol minimal 300px** (sebelumnya 240px): di bawah itu field Tipe, Firmware, Business Unit, dan Lokasi melipat. Ukuran tersimpan yang lebih sempit kembali ke bawaan.
- **Halaman tidak boleh bisa digulir.** Dugaan sebabnya (dari kode, belum diukur di jendela nyata): judul tersembunyi palet perintah dirender di luar dialog; dipindah ke dalam `DialogContent`.
- **Tab "Hasil inject" dan "Data perangkat" digabung** menjadi "Hasil inject" dua kolom (ditumpuk bila sempit): kiri status inject (tahap, Batalkan, hasil, pesan, hitungan Multi) lalu data perangkat; kanan hanya log SSH. Blok Model/Serial/Negara/Alamat di panel kontrol dihapus. Preferensi tab lama `data` membuka "Hasil inject". [Pilihan implementer] status inject diletakkan di kolom kiri agar tombol Batalkan dan pesan galat tidak hilang.
- **Tab Log diwarnai menurut jenis** (galat, peringatan, berhasil, info). [Pilihan implementer] Mode Tunggal menyimpan jenisnya di baris log; log Multi (teks dari mesin) dan data lama ditebak dari teksnya.
- **Hasil inject diingat menurut SN**: perangkat yang dipindah interface, berganti IP, dimulai ulang, atau dibaca sesudah aplikasi dibuka lagi menampilkan hasil dan log SSH terbarunya. Penyimpanan tetap per interface dan SN (dipakai rotasi dan pemastian hasil); batas 20 catatan tetap berlaku.

**Keputusan pemilik produk 2026-12-29 (revisi tampilan sesudah mencoba beta):**

- **Baris perangkat Multi tanpa tombol mata** ("Buka di peramban" dipindah ke panel web).
- **Panel web punya tombol "Buka di peramban"** di kepalanya, untuk Tunggal dan Multi (jembatan v28 `deviceWeb.openExternal`, tanpa argumen: alamat yang dibuka adalah alamat penampil yang dihitung proses utama). Desktop lama memakai jalur `multi.openWeb` (Multi saja).
- **Footer panel kontrol Multi = Concurrent + Auto Inject + Mulai/Hentikan** (mengikuti gambar pemilik) beserta petunjuk isian; melipat "Konfigurasi batch" tidak menghilangkannya.
- **Scan, Inject All, Stop Antrean, Cancel All di atas tabel perangkat**, di bar alat kolom tengah; di Multi bar itu hanya selebar kolom tabel (tombol panel web di ujung kanannya, mengikuti gambar pemilik), kecuali rentang `small`.
- **Tabel perangkat tanpa bingkai dan tanpa jarak** ke pembungkusnya.

## 10. Diserahkan ke builder

Nama berkas baru dan pemecahan komponen di `web/src/modules/countrylock/`; kelas Tailwind dan ukuran piksel tepat (ikuti mockup); teks bantuan dan toast dalam bahasa Indonesia santai; bentuk fixture uji; urutan fokus rinci; cara `useWorkbenchHeight` mengukur spanduk; warna/posisi badge "Perlu dicek ulang"; apakah `deviceWeb.setVisible` butuh parameter tambahan atau kanal yang sudah ada (jembatan v16) sudah cukup untuk kebutuhan "sembunyikan tanpa membuang sesi".

**Keputusan pemilik produk 2026-12-30:**

- **Tab Draft Serial memakai komponen draft yang sama dengan form Catat Serial Number**, bukan tabel tersendiri. Alasan: pemilik sudah meminta komponen yang sama. Sumber data tetap draft desktop; Serial baris inject tetap terkunci. Akibatnya kolom "Sumber" dan "Tersimpan" hilang, hapus satu baris langsung (tanpa konfirmasi, seperti di form; akibat memakai komponen yang sama, mengubah butir 2026-12-28), dan penanda "Perlu dicek ulang" menjadi lencana baris (juga tampil di form). [Pilihan implementer] 100 baris dirender dulu; pilih semua hanya atas baris yang tampil. Tanpa hak `serial: edit` daftar yang sama tampil hanya-baca (lihat, pilih, hapus).
- **Pencarian draft** (Serial, Tipe, BU, lokasi) ada di komponen bersama, jadi juga di form Catat Serial Number. Pencarian hanya menyaring tampilan: Simpan tetap menyimpan semua baris.
- **Bar atas panel kontrol, alat editor, dan penampil perangkat sama tinggi** (`workbench/bar.ts`), [Pilihan implementer] Bar tidak membungkus baris (isi yang tak muat digeser ke samping). Ringkasan baris terpilih pada Multi pindah ke bawah penampil agar bar penampil tidak turun.
