# Country Lock desktop: ruang kerja gaya editor (workbench)

Tanggal: 2026-12-07. Mengganti tata letak dua kolom di `2026-12-07-country-lock-ruang-kerja-design.md` §5.1 dan §5.3 (butir 48); bagian penampil `WebContentsView` (§5.2, butir 46, 47, 49) tetap berlaku. Turunan dari spek induk `2026-11-28-country-lock-sync-bundel-design.md` dan `2026-11-19-desktop-multi-device-design.md`. Mockup disetujui pemilik: kanvas "Ruang Kerja Country Lock (gaya VSCode)" (artefak Claude, privat milik pemilik; papan Prototipe interaktif, Peta kontrol, dan sembilan papan lain). Rencana implementasi: `docs/superpowers/plans/2026-12-07-country-lock-workbench.md`.

## 1. Maksud

Operator Country Lock adalah pengguna teknis yang menjalankan banyak inject berturut-turut dan ingin **beberapa panel terlihat bersamaan di satu halaman, bisa diakses langsung tanpa banyak aksi, dan susunannya dapat diatur sendiri** (ukuran, panel yang tampil), seperti editor kode. Tata letak dua kolom yang ada (butir 48) dinilai pemilik belum cocok: kontrol dan pemantauan masih berupa kartu bertumpuk, tidak dapat diatur, dan halaman memiliki navbar serta sidebar ganda saat pengguna sudah login.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Satu halaman tanpa gulir halaman, berisi daerah tetap: **panel kontrol** (kiri), **editor** (tengah: penampil halaman perangkat; pada Multi ditambah tabel perangkat), **panel bawah** (Hasil inject, Log, Draft Serial), dan **bilah status**.
- G2. Pengguna mengubah ukuran daerah, menyembunyikan/menampilkan panel, memilih preset, dan menyimpan susunan; pilihan diingat per akun di komputer itu.
- G3. Satu navbar dan satu sidebar vertikal: milik aplikasi web. Ruang kerja menumpang di navbar (mode, layout, palet perintah), tanpa bilah ikon aktivitas sendiri dan tanpa padding antara ruang kerja dan `<main>`.
- G4. Ganti mode Tunggal/Multi lewat tombol ganda khusus di navbar, terpisah dari layout.
- G5. Antrean kredensial tambahan berlaku untuk mode Tunggal maupun Multi (satu antrean bersama).
- G6. Pada Multi, tiap perangkat punya tiga isi: **Halaman web**, **Riwayat inject**, **Data perangkat** (tipe, serial, negara, status, dan lain-lain).
- G7. Layar kecil tetap dapat dipakai (tiga rentang lebar, jendela minimal 800×560).
- G8. Semua tombol ikon punya nama (tooltip + label aksesibel) dan pintasan bila ada.

**Bukan-tujuan**
- N1. Bukan seret-lepas penuh seperti VSCode (panel dipindah ke sisi lain atau dipecah menjadi grup baru). Daerahnya tetap; yang dapat diubah ukuran, disembunyikan, dan disimpan sebagai preset. (Pilihan A pemilik, 2026-12-07.)
- N2. Tidak mengubah mesin inject, mesin Multi, gerbang jaringan/router, atau aturan keamanan penampil (butir 46, 49).
- N3. Tidak membuat sidebar atau navbar baru, tidak menambah rute.
- N4. Tema terang/gelap tetap mengikuti aplikasi; mockup hanya menggambar tema gelap.

**Anti-tujuan**
- A1. Halaman perangkat memperoleh akses ke jembatan, Node, atau kredensial bundel (tetap seperti butir 46).
- A2. Pintasan atau tombol mengganti mode, mengubah layout, atau menyembunyikan panel saat inject sedang berjalan sehingga merusak sesi.
- A3. Penyeretan pembatas macet karena tampilan asli menelan peristiwa tetikus (lihat 5.9).
- A4. Sandi antrean kredensial ditampilkan kembali di renderer atau dicatat (tetap seperti L4.6).

## 3. Keadaan nyata (dasar rancangan; dari pemetaan kode 2026-12-07)

- `CountryLockPage` (`web/src/modules/countrylock/components/country-lock-page.tsx`) memegang mode (`useState<'single'|'multi'>('single')`, tidak persisten), merender `HeadroomFrame`/`HeadroomBar` (judul, bundel, sinkron, sakelar mode) lalu `WorkbenchLayout` dua kolom (`@container/ws`, ambang 80 rem). Kartu perangkat mode Tunggal adalah JSX inline (baris 228-411); log inject Tunggal hanya tampil di `InjectProgressDialog` (modal).
- `AppShell` (`web/src/app/shell/app-shell.tsx`) merender header (`SidebarTrigger`, `AppBreadcrumb`, `LocationPicker`, `OutboxChip`, `BundleSyncChip`, `NotificationBell`, `ThemeToggle`, `UserMenu`) sebagai JSX statis: **tidak ada slot** bagi halaman anak. `<main>` memakai `p-[var(--main-pad)]`. Rute `/country-lock` berada di luar `_app`: bila login memakai `AppShell`, bila tidak memakai header ringan sendiri (`routes/country-lock.tsx`).
- Penampil: `DeviceWebPanel` mengukur badan kosongnya (`getBoundingClientRect` tiap `requestAnimationFrame`) dan melapor lewat `bridge.deviceWeb.setBounds`; disembunyikan oleh `useOverlayOpen`, `blocked` (inject pada perangkat itu), geometri, lipatan, atau status gagal. Proses utama menolak IP selain privat, menerima sertifikat tak valid hanya untuk host yang dilihat, dan **tidak ada peringatan sertifikat di UI** (hanya "Perangkat tidak menjawab").
- Jembatan: `BRIDGE_VERSION` 16, `UI_MIN_BRIDGE_VERSION` 12. Antrean kredensial Multi hidup di memori mesin (`countrylock/src/multi/engine.ts`, TTL 30 menit, `credentials.ts`); **mode Tunggal mengirim sandi profil dari renderer** (`device.readInfo`/`inject.run` mewajibkan `target.username/password`) dan tidak punya antrean.
- `MultiDeviceDto` sudah memuat `mac, ip, status, message, model, serial, country, credentialsExhausted, alreadyRegistered, injectedThisSession, log: string[]` (maks. 100 baris per perangkat), `credentialSource`. Log inject Tunggal (`useCountryLock.log`, 500 baris) dan `lastResult` ada di hook tetapi tidak punya panel tetap.
- `window.ts`: 1280×800, tanpa `minWidth`/`minHeight`; `before-input-event` menelan F11, Ctrl/Cmd+`=`/`+`/`-`/`_`/`0`, dan F5/Ctrl+R saat inject. `Ctrl+B` sudah dipakai `SidebarProvider` web (di dalam `AppShell`).
- Tidak ada pustaka panel-bisa-diubah-ukuran di `web/package.json` (tidak ada `react-resizable-panels` maupun `ui/resizable.tsx`).

## 4. Pendekatan

| Hal | Diambil | Ditolak |
|---|---|---|
| Panel dapat diubah ukuran | `react-resizable-panels` lewat komponen shadcn `resizable` (`bunx --bun shadcn@latest add resizable`): pembatas dapat diseret dan digeser papan ketik, panel dapat dilipat, ada `onDragging` | Menulis pembatas sendiri (aksesibilitas dan papan ketik dikerjakan ulang); pustaka dock penuh seperti `dockview` (N1) |
| Navbar tunggal | Konteks `HeaderSlot` di `AppShell`: elemen target di header, halaman menyisipkan kontrolnya lewat `createPortal`; rute tanpa shell memakai konteks dan target yang sama di header ringannya | Mengangkat state ruang kerja ke `AppShell`; header kedua di bawah header web |
| Padding | Opsi `staticData.bleed` (route-meta): `<main>` memakai `p-0 [--main-pad:0px]` dan tanpa padding bawah tambahan; rute tanpa shell memakai kelas yang sama | Margin negatif per halaman (bergantung nilai `--main-pad` yang berubah di `md`) |
| Tinggi ruang kerja | Ruang kerja memenuhi sisa viewport di bawah header dan spanduk (`[data-app-banner]`), tanpa `HeadroomBar` | `HeadroomFrame` yang menyembunyikan diri (mengubah `--headroom-offset` dan membuat bounds penampil bergeser) |
| Penyimpanan susunan | `localStorage` kunci `qc.countrylock.layout:<email atau anon>` (JSON berversi) memuat preset, bendera tampil, dan ukuran; kunci lama `qc.countrylock.workbench` (`viewerOpen`) dimigrasikan | IndexedDB `qc-device` (berlebihan, butuh naik versi DB); `settings.json` desktop (butuh kanal jembatan) |
| Antrean kredensial Tunggal | Kolam kredensial bersama di proses utama; `device.readInfo` dan `inject.run` boleh tanpa `target.username/password` (main memakai profil bundel + kolam). Jembatan v17, `UI_MIN_BRIDGE_VERSION` tetap 12: UI baru di jembatan lama memakai alur lama (dialog kredensial, sandi di renderer) | Memaksa jembatan 17 (UI hibrid dapat lebih baru daripada aplikasi desktop terpasang) |
| Dialog progres inject | Diganti progres inline di panel bawah "Hasil inject" (tanpa modal) | Mempertahankan `InjectProgressDialog`: modal menyembunyikan penampil dan memutus alur pemantauan |

## 5. Rancangan

### 5.1 Cangkang, navbar, sidebar

- Ruang kerja menempati seluruh `<main>` (G3): `staticData.bleed: true` pada `/country-lock`. `AppShell` menurunkan `<main className>` dari `bleed` (`p-0 [--main-pad:0px]`, tanpa `pb` tambahan). Tinggi ruang kerja = `100dvh` dikurangi tinggi header (`h-14`) dan jumlah tinggi elemen `[data-app-banner]` yang tampil, diukur oleh hook kecil `useWorkbenchHeight` (pola `useAppBannerHeight`/`useViewportFit`).
- `HeaderSlot`: `HeaderSlotProvider` memegang node target; `<HeaderSlotTarget/>` dirender `AppShell` di header setelah `AppBreadcrumb` (dan oleh header ringan rute tanpa shell); `<HeaderSlot>{children}</HeaderSlot>` memakai `createPortal` ke target, tidak merender apa pun bila target belum ada.
- Isi slot (dirender `CountryLockPage`): pemisah, **tombol ganda Tunggal | Multi** (5.2), tombol **Layout: <nama>** (menu), tombol **Palet perintah**. Kontrol bawaan web (`SidebarTrigger`, breadcrumb, lokasi, chip antrean, chip bundel, notifikasi, tema, menu pengguna) tidak berubah. Belum login: header ringan menampilkan merek, slot yang sama, chip bundel, tema, dan "Masuk".
- Tidak ada bilah ikon aktivitas dan tidak ada sidebar kedua. Sidebar aplikasi mengikuti aturan web (lebar: terbuka/rel ikon lewat `Ctrl+B`; 768-959 px melayang).

### 5.2 Mode Tunggal | Multi

- Satu tombol ganda (radio) di navbar; state tetap di `CountryLockPage` (tidak persisten, seperti sekarang). Berganti mode ditolak bila inject berjalan: tombol tetap tampil tetapi menolak dengan toast "Inject sedang berjalan. Hentikan dulu sebelum ganti mode." (aturan penolakan di proses utama tidak berubah, `ipc.ts:297-325`). Berganti mode menutup penampil (perilaku yang ada) dan mematikan Auto Inject Tunggal bila ke Multi.
- Menu Layout tidak pernah mengganti mode (butir 52).

### 5.3 Daerah dan ukuran

```
┌ navbar web (☰ breadcrumb | mode | layout | palet … lokasi bundel bell tema avatar) ┐
│ panel kontrol │ editor (tab: penampil; Multi: tabel | penampil) │
│               ├──────────────────────────────────────────────────┤
│               │ panel bawah: Hasil inject · Log · Draft Serial   │
├ bilah status ─────────────────────────────────────────────────────┤
```

- Tiga kelompok `react-resizable-panels`: horizontal `[panel kontrol | kolom tengah]`, vertikal di kolom tengah `[editor | panel bawah]`, dan (Multi) horizontal di editor `[tabel perangkat | penampil]`. Ukuran awal: panel kontrol 300 px (min 240, maks 480), panel bawah 230 px (min 90, maks 420), Multi tabel:penampil 1,4:1. Klik dua kali pembatas = ukuran bawaan; panah = geser 16 px; pembatas dapat difokus.
- Panel kontrol dan panel bawah dapat dilipat (menu Layout, `Ctrl+Alt+B`, `Ctrl+J`, tombol di header panel). Saat panel kontrol tersembunyi, tombol "Tampilkan panel kontrol" muncul di **ujung kiri deretan tab editor** (searah dengan letak panelnya; keputusan pemilik 2026-12-07).
- Perbesar panel bawah (`Ctrl+Shift+J`): panel bawah memenuhi editor; `Esc`/klik ulang kembali.

### 5.4 Panel kontrol

Bagian berlabel yang dapat dilipat (bukan ikon): **Koneksi** (kartu jaringan dan router yang ada, ikon segarkan), **Perangkat target** (Tunggal: Merk, Tipe, Firmware, BU, Lokasi) atau **Konfigurasi batch** (Multi: sama + "Bersamaan 1-32"), dan **Kredensial tambahan** (jumlah antrean + kolom username/password + tombol tambah; teks bantuan; TTL 30 menit). Di dasar panel, selalu terlihat: tombol utama **Inject** (Tunggal; `Ctrl+Enter`) atau **Inject All** + **Cancel All** (Multi), dan kotak centang **Auto Inject**. Komponen yang ada dipindahkan, bukan ditulis ulang; kartu Perangkat Tunggal (inline di halaman) diekstrak menjadi komponen sendiri.

### 5.5 Editor

- **Tab editor**: Tunggal = satu tab perangkat; Multi = tab "Perangkat" (tabel) dan satu tab per perangkat yang dibuka dari tombol "Lihat" (dapat ditutup).
- **Isi perangkat** (G6), tiga sub-tab per perangkat yang dilihat, **berlaku untuk Tunggal dan Multi**:
  - **Halaman web**: bilah alamat (ikon netral, tanpa peringatan sertifikat; tombol kembali, maju, muat ulang, zoom, buka di peramban sistem) dan badan penampil.
  - **Riwayat inject**: baris log perangkat itu, terbaru di atas, dengan jumlah. Multi: `MultiDeviceDto.log`. Tunggal: `useCountryLock.log` (hanya inject terakhir; tidak persisten, seperti sekarang).
  - **Data perangkat**: Tipe, Serial, Negara perangkat, Firmware, Alamat, Status, "Di draft Serial", Aktivitas terakhir, sumber kredensial; dari `MultiDeviceDto` (Multi) atau `info` + `lastResult` (Tunggal). Nilai yang belum dibaca tampil "—".
- **Tabel perangkat Multi**: kolom Alamat, Tipe, Serial, Status ("Selesai · ID", progres, "Antri", "Menunggu", "Kredensial ditolak"), aksi (Lihat/Ulangi); chip hitungan (Inject, Selesai, Gagal, Antri) dan tombol Scan dan Stop antrean di atas tabel. Aksi per perangkat yang ada (`DeviceActions`) dipertahankan. Filter yang ada dipertahankan.
- Penampil hanya hidup di sub-tab "Halaman web"; membuka sub-tab lain menyembunyikan (tidak menutup) tampilan, tanpa muat ulang.

### 5.6 Panel bawah

- **Hasil inject**: Tunggal = progres inline (tahap Terhubung → Skrip → Verifikasi → Draft dari `progress`) lalu hasil (`lastResult`: berhasil/gagal/dibatalkan, waktu, pesan, Model/Serial/Negara/Alamat) dengan tombol Batal selama berjalan; Multi = ringkasan batch (hitungan status, pesan mesin). Menggantikan `InjectProgressDialog` (pilihan perancang; 4).
- **Log**: Tunggal = `useCountryLock.log`; Multi = gabungan log semua perangkat (baris `[HH:MM:SS]` + akhiran alamat, diurutkan menurut waktu, 200 terakhir). Sandi tetap disamarkan di sumbernya.
- **Draft Serial**: tabel baris draft (No, Serial, Tipe, Sumber), jumlah di tab, tombol "Catat Serial Number" (`RecordDialog` yang ada; hanya `canRecord`).

### 5.7 Layout, preset, penyimpanan

- Menu **Layout** (navbar): preset **Standar** (panel kontrol 300, panel bawah 230), **Fokus penampil** (panel kontrol disembunyikan, panel bawah 110, sidebar aplikasi dilipat ke rel; `Ctrl+Alt+V`), **Ringkas** (tanpa panel bawah); kotak centang Panel kontrol, Panel bawah, Bilah status; **Simpan susunan saat ini…** (menyimpan ukuran dan bendera ke akun ini; dapat dipanggil lagi dari menu) dan **Atur ulang ke bawaan**. Mengubah apa pun dari preset menamai susunan "Kustom".
- Data tersimpan (JSON berversi `v: 1`): `{ preset, showPanel, showBottom, showStatus, sizes: { h, v, multi }, bottomTab }`; parsing defensif per bidang, nilai tak sah jatuh ke bawaan; versi tak dikenal diabaikan. Kunci `qc.countrylock.layout:<email lower-case | anon>`; `qc.countrylock.workbench` lama dimigrasikan sekali (`viewerOpen` → `showViewer` tak lagi dipakai; penampil dilipat lewat sub-tab/tab).
- Mode (Tunggal/Multi) tidak ikut disimpan.

### 5.8 Layar kecil (G7)

Berdasar lebar area ruang kerja (bukan viewport), cermin aturan `lib/layout.ts`:

| Lebar | Perilaku |
|---|---|
| ≥ 1100 px | Panel kontrol sejajar dengan editor; sidebar aplikasi terbuka atau rel ikon. |
| 900-1099 px | Panel kontrol **melayang** dari kiri di atas editor (dengan penutup latar); penampil disembunyikan selama panel terbuka; tabel Multi dan penampil tetap berdampingan. Sidebar aplikasi sebagai rel (melayang di 768-959 px, aturan web). |
| < 900 px | Navbar ringkas (ikon, label disembunyikan; "Operasional ›" disembunyikan); tabel Multi dan penampil menjadi **tab "Perangkat | Penampil"**; panel bawah maksimal 150 px; kolom Tipe dan Serial di tabel disembunyikan (ada di Data perangkat). |

`window.ts`: `minWidth: 800`, `minHeight: 560` (butir 56).

### 5.9 Penampil: aturan z-order, seret, sertifikat

- Aturan sembunyi yang ada tetap (overlay terbuka, `blocked`, geometri, lipatan, gagal) ditambah: sub-tab bukan "Halaman web", panel kontrol melayang terbuka, menu Layout/palet/menu pengguna terbuka (tercakup `useOverlayOpen`), **selama pembatas diseret**. Alasan terakhir: tampilan asli menelan peristiwa tetikus, sehingga seretan yang melewatinya putus (A3), dan menghindari banjir `setBounds` selama animasi. `PanelResizeHandle.onDragging` menyembunyikan penampil dan menampilkannya lagi saat dilepas.
- Kotak keterangan menggantikan penampil selama tersembunyi karena lapisan melayang ("Penampil disembunyikan sementara …").
- **Tanpa peringatan sertifikat** (butir 54): bilah alamat memakai ikon netral; tidak ada chip, ikon gembok, atau teks tentang sertifikat. Penerimaan sertifikat tak valid tetap hanya untuk host IP privat yang sedang dilihat (butir 49). Tes memastikan tidak ada teks "sertifikat" di panel.

### 5.10 Antrean kredensial bersama (G5, butir 53)

- Proses utama memegang **satu kolam kredensial** (logika murni `pruneCredentials`, `addCredential`, `credentialById`, TTL 30 menit dari `countrylock/src/multi/credentials.ts`, dipindah ke `countrylock/src/credentials/`), dipakai mesin Multi lewat antarmuka `CredentialStore` (perilaku mesin tidak berubah; tes mesin tetap hijau) dan oleh jalur Tunggal.
- Jembatan v17 (`CREDENTIALS_BRIDGE_VERSION` 17; `UI_MIN_BRIDGE_VERSION` tetap 12): kanal `credentialAdd({ username, password })`, `credentialStatus()` (hanya `count`), event `qc:credentials:changed`; `DeviceRequestSchema`/`InjectRequestSchema` menjadikan `target.username/password` **opsional**. Bila kosong, proses utama mencoba kredensial bawaan profil Merk bundel aktif lalu kolam (pola `markUsed` mesin); kredensial yang ditolak (`PERMISSION_DENIED`) lanjut ke berikutnya; semua gagal = galat kredensial seperti sekarang.
- Penambahan lewat kolam yang sama: Multi `addCredential` tetap berfungsi (meneruskan ke kolam); menambah kredensial mencoba ulang perangkat Multi yang menolak (perilaku ada) dan memungkinkan inject Tunggal diulang.
- Web: `useCredentials(bridge)` (`supported` = `bridge.version >= 17`). Bila didukung, `useCountryLock` mengirim permintaan tanpa kredensial dan `CredentialDialog` ditiadakan di jalur ini (diganti bagian "Kredensial tambahan"); bila tidak, alur lama utuh (dialog, sandi di renderer). Sandi tidak pernah dirender atau dicatat (A4).
- Di luar cakupan: membuang `username/password` profil dari `BundleDto` yang dikirim ke renderer (dicatat sebagai tindak lanjut; risiko lama, tidak diperburuk).

### 5.11 Pintasan dan palet perintah

- Palet perintah (`Ctrl+Shift+P`): kotak cari + daftar: Inject, Inject All, Mode Tunggal/Multi, tampil/sembunyi panel kontrol dan bawah, preset layout, Sinkronkan bundel, Sinkronkan katalog, Periksa ulang koneksi. Menjalankan butir menutup palet.
- Pintasan (hanya di renderer web, lewat satu hook `useWorkbenchShortcuts` dengan tabel tunggal): `Ctrl+Shift+P` palet, `Ctrl+J` panel bawah, `Ctrl+Shift+J` perbesar panel bawah, `Ctrl+Alt+B` panel kontrol, `Ctrl+Alt+V` Fokus penampil, `Ctrl+Alt+M` ganti mode, `Ctrl+Enter` Inject (hanya bila fokus di dalam ruang kerja dan bukan di kolom ketik). `Ctrl+B` (sidebar aplikasi) tidak diubah. Kombinasi dengan Alt diabaikan bila `getModifierState('AltGraph')` (papan ketik Eropa). Pintasan mati selama fokus di dalam penampil (tampilan asli); yang ditelan proses utama (F11, Ctrl+`=`/`-`/`0`, F5/Ctrl+R saat inject) tidak dipakai.

### 5.12 Aksesibilitas

Pembatas = `separator` fokusable dengan panah; tombol ikon punya `aria-label` + tooltip; tombol ganda mode dan susunan layout memakai `aria-pressed`/`menuitemradio`; tab (sub-tab, tab panel bawah) memakai peran `tablist/tab`; urutan fokus: navbar → panel kontrol → editor → panel bawah → bilah status.

## 6. Pengujian

- Murni: serialisasi/parsing susunan (`v:1`, bidang rusak, kunci per akun, migrasi kunci lama), tabel pintasan (termasuk AltGraph), penggabungan log Multi, kolam kredensial (TTL, urutan bawaan→antrean, `PERMISSION_DENIED` lanjut), skema jembatan v17 (opsional kredensial, kanal baru).
- Web (vitest + testing-library): `HeaderSlot` (portal ke target AppShell dan header ringan), `bleed` menghapus padding, tombol ganda mode (menolak saat inject), menu Layout (preset, kotak centang, simpan, atur ulang), panel kontrol (lipat, tombol tampil di kiri tab), sub-tab perangkat (Halaman web/Riwayat/Data) untuk Tunggal dan Multi, tabel Multi dengan kolom baru, panel bawah (hasil inline menggantikan dialog, log gabungan, tabel draft), palet (cari, jalankan), tiga rentang lebar, penampil: tersembunyi saat sub-tab lain/seret/overlay, tidak ada teks "sertifikat". Tes lama `workbench-layout.test.tsx`, `country-lock-page.test.tsx`, `device-web-panel.test.tsx` ditulis ulang sesuai struktur baru.
- Desktop (vitest Node): `minWidth/minHeight`, `ipc` menerima permintaan tanpa kredensial dan memakai kolam, `credentialAdd/Status`, kolam bersama dengan mesin Multi.
- Perangkat nyata (checklist E2E bagian P baru): seret pembatas melewati area penampil, preset dan ingatan per akun, jendela 800×560, Multi dengan tab Riwayat/Data, Tunggal dengan antrean kredensial (kredensial bawaan ditolak lalu antrean berhasil), pintasan saat fokus di penampil (mati), DPI tinggi.

## 7. Dampak pada dokumen lain

Spek induk §9: butir 50-59 (di bawah). `2026-12-07-country-lock-ruang-kerja-design.md`: §5.1 dan §5.3 ditandai digantikan; butir 48 digantikan butir 50. `2026-11-19-desktop-multi-device-design.md`: antrean kredensial (L4.6) kini berlaku bersama mode Tunggal. CLAUDE.md: ganti butir "ruang kerja dua kolom" dengan ringkasan ruang kerja ini. Checklist `docs/e2e-checklist-desktop.md`: bagian P. Fragmen changelog `server/changelog.d/` dan `desktop/changelog.d/` (perubahan `web/` dihitung keduanya).

## 8. Risiko

- **Penampil belum pernah diuji di perangkat nyata** (build kemas pemilik masih jembatan v15). Seluruh rancangan sub-tab, seret, dan hitung bounds bergantung padanya; pemilik perlu membangun ulang dengan `CATALOG_TOKEN` miliknya dan menjalankan checklist O sebelum P.
- Menyembunyikan penampil selama seret mengubah isi layar sekejap; dapat dirasa berkedip. Dapat diganti tangkapan layar statis nanti.
- Pintasan mati saat fokus di penampil; Esc dan lain-lain sampai ke halaman perangkat. Diterima.
- Antrean bersama menyentuh mesin Multi (1300+ baris tes). Mitigasi: refaktor ke `CredentialStore` tanpa mengubah perilaku, tes mesin dijalankan penuh sebelum menyentuh jalur Tunggal.
- Satu antrean bersama berarti kredensial yang diketik untuk Tunggal juga dicoba pada perangkat Multi (dan sebaliknya). Diterima: sama-sama operator yang sama di komputer yang sama; TTL 30 menit.
- UI hibrid dapat lebih baru daripada aplikasi desktop terpasang: semua fitur butuh `supported` (jembatan ≥ 16 penampil, ≥ 17 kredensial) dan jatuh ke perilaku lama.

## 9. Keputusan

50. **Ruang kerja gaya editor menggantikan tata letak dua kolom (butir 48)**: daerah tetap (panel kontrol, editor, panel bawah, bilah status) dengan ukuran dapat diubah, panel dapat disembunyikan, preset, dan susunan tersimpan per akun; bukan seret-lepas penuh. Disetujui pemilik produk 2026-12-07 (opsi A, "kesederhanaan"). Alasan pemilik: ingin beberapa panel dalam satu halaman, mudah diakses tanpa banyak aksi, dengan kontrol atas layout.
51. **Navbar dan sidebar aplikasi web dipakai apa adanya; ruang kerja menumpang di navbar lewat slot; tanpa bilah ikon aktivitas dan tanpa padding antara ruang kerja dan `<main>`.** Disetujui pemilik produk 2026-12-07. Alasan: tidak boleh ada navbar atau sidebar ganda; tombol ikon tanpa nama membingungkan.
52. **Mode Tunggal/Multi diganti lewat tombol ganda khusus di navbar, terpisah dari menu Layout.** Disetujui pemilik produk 2026-12-07.
53. **Antrean kredensial tambahan berlaku juga untuk mode Tunggal (satu antrean bersama dengan Multi).** Disetujui pemilik produk 2026-12-07. Memperluas L4.6 spek Multi-Device; butuh jembatan v17.
54. **Penampil tidak menampilkan peringatan sertifikat**; pengguna langsung masuk ke halaman perangkat. Disetujui pemilik produk 2026-12-07. Penerimaan sertifikat tak valid tetap hanya untuk IP privat yang sedang dilihat (butir 49). Risiko diterima: operator mengetik sandi di halaman tanpa verifikasi sertifikat (sudah dicatat di spek ruang kerja §5.4).
55. **Pada Multi (dan Tunggal), tiap perangkat dilihat lewat tiga isi: Halaman web, Riwayat inject, Data perangkat.** Disetujui pemilik produk 2026-12-07.
56. **Layar kecil tiga rentang (≥1100, 900-1099, <900); jendela desktop minimal 800×560.** Disetujui pemilik produk 2026-12-07 ("pertimbangkan layar kecil"); ambang dan ukuran minimal adalah usulan perancang.
57. **Susunan layout diingat per akun di komputer itu** (kunci per email; tanpa login memakai satu kunci bersama), dengan preset Standar, Fokus penampil, Ringkas. Disetujui pemilik produk 2026-12-07 ("diingat per pengguna").
58. **Tombol "Tampilkan panel kontrol" berada di ujung kiri deretan tab editor** (searah dengan panelnya). Koreksi pemilik 2026-12-07.
59. **Pintasan ruang kerja** (`Ctrl+Shift+P`, `Ctrl+J`, `Ctrl+Shift+J`, `Ctrl+Alt+B`, `Ctrl+Alt+V`, `Ctrl+Alt+M`, `Ctrl+Enter`; `Ctrl+B` tetap milik sidebar aplikasi). Usulan perancang, ditampilkan di mockup yang disetujui pemilik.

Pilihan perancang yang dapat diubah pemilik: (a) `react-resizable-panels`; (b) dialog progres inject diganti panel inline; (c) penampil disembunyikan selama pembatas diseret; (d) log Multi gabungan di panel bawah; (e) kolom Tipe dan Serial di tabel Multi; (f) tombol Sinkron katalog pindah ke palet perintah dan bilah status (bukan lagi di bar halaman); (g) kunci susunan memakai `anon` untuk sesi tanpa login; (h) mode tidak persisten.

## 10. Diserahkan ke builder

Nama berkas baru dan pemecahan komponen di `web/src/modules/countrylock/`; kelas Tailwind dan ukuran piksel tepat (ikuti mockup); teks bantuan dan toast dalam bahasa Indonesia santai; pembagian `CredentialStore` di mesin; bentuk fixture uji; urutan fokus rinci; cara `useWorkbenchHeight` mengukur spanduk.
