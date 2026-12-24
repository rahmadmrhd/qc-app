# Country Lock desktop: ruang kerja satu halaman dan penampil web perangkat

> **Pembaruan 2026-12-07 (hari yang sama):** §5.1 (tata letak dua kolom), §5.3 (panel penampil di kolom kanan, mode lipat), dan butir 48 **digantikan** oleh `2026-12-07-country-lock-workbench-design.md` (butir 50-59). Bagian penampil `WebContentsView` (§5.2, §5.4, §8) dan butir 46, 47, 49 tetap berlaku.

Tanggal: 2026-12-07. Turunan dari `2026-11-06-qc-desktop-country-lock-design.md` (butir penampil web admin perangkat, pengganti CefSharp lama), `2026-11-19-desktop-multi-device-design.md` (butir 5, dibalik oleh dokumen ini), dan permintaan pemilik 2026-12-07. Dua potongan berurutan: **A** tata letak "ruang kerja" dua kolom (web saja), **B** penampil web perangkat tertanam (desktop + jembatan + web).

## 1. Maksud

Operator Country Lock adalah pengguna teknis yang menjalankan banyak inject berturut-turut dan ingin **semua kontrol, pemantauan, dan proses terlihat dalam satu halaman utuh**, tanpa berpindah halaman atau jendela. Pada layar lebar halaman sekarang hanya memakai ±50% lebar (satu kolom di tengah), hasil inject (draft serial) berada jauh di bawah form, dan untuk melihat hasilnya di perangkat operator harus membuka peramban sistem. Aplikasi QC lama (CefSharp) menampilkan halaman admin perangkat di dalam aplikasi; operator ingin itu kembali.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Pada layar lebar, halaman Country Lock terbagi dua kolom: **kontrol** di kiri, **pemantauan** di kanan; layar sempit tetap satu kolom.
- G2. Kolom kanan memuat hasil dan proses: daftar perangkat Multi, draft Serial Number, dan penampil web perangkat.
- G3. Penampil web perangkat menampilkan halaman admin perangkat (mis. airOS Ubiquiti) di dalam aplikasi, di halaman yang sama, supaya operator melihat sendiri hasil inject.
- G4. Penampil dibuka dari mode tunggal (perangkat di bundel) dan dari tiap baris perangkat Multi.

**Bukan-tujuan**
- N1. Tidak ada otomasi halaman perangkat (tidak mengisi form, tidak menekan tombol, tidak menyuntik sandi, tidak membaca DOM). Operator mengetik sendiri bila halaman meminta login.
- N2. Tidak membuka alamat selain perangkat yang sedang dipantau, dan tidak pernah dari URL yang dikirim renderer.
- N3. Tidak mengubah alur inject, mesin Multi, atau gerbang jaringan/router.
- N4. Tidak menambah halaman atau rute baru; tidak ada tab yang memindahkan operator dari ruang kerja.

**Anti-tujuan** (gagal walau tampak jalan)
- A1. Halaman perangkat (yang tidak tepercaya) memperoleh akses ke Node, jembatan `qcBridge`, kredensial bundel, atau sesi aplikasi.
- A2. Penampil menjadi jalur ke internet atau ke host lain di jaringan (SSRF dari halaman perangkat yang dikompromikan).
- A3. Sertifikat tak valid diterima untuk host selain perangkat yang sedang dilihat.
- A4. Dialog, menu, atau pilihan di halaman tertutup penampil sehingga tak dapat diklik.

## 3. Keadaan nyata (dasar rancangan)

- Jendela utama: `contextIsolation`, `sandbox`, `webviewTag: false`, `will-attach-webview` ditolak, navigasi dikunci ke `app://qc` (`desktop/src/main/window.ts`). Pilihan lama dihapus sengaja (spek Multi-Device butir 5: "Buka web memakai peramban sistem, bukan panel tertanam ... Electron tanpa `webview`").
- "Buka web" sekarang: `multi/host.ts` `openWeb(mac)` menyusun `https://<ip>` dari snapshot mesin (IP divalidasi `isValidHost`) lalu `shell.openExternal`; web hanya mengirim MAC. Mode tunggal tidak punya aksi buka web.
- Halaman (`country-lock-page.tsx`): satu kolom `HeadroomFrame` dengan kartu-kartu bersusun; lebar konten dibatasi `PageContent` (80 rem); di monitor lebar hanya setengahnya terpakai (diamati di layar sungguhan 2026-12-07). Hasil inject sekarang: dialog progres (`InjectProgressDialog`), kolom perangkat Multi (`MultiPanel`), dan draft serial (`DraftSummary`) paling bawah.
- Tampilan asli (Electron `WebContentsView`) selalu digambar **di atas** konten HTML jendela utama: elemen HTML (dialog, menu, daftar pilihan) yang jatuh di bawah areanya tertutup.

## 4. Pendekatan

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Wadah penampil | `WebContentsView` di jendela utama, dibuat dan dikendalikan **proses utama**; renderer hanya melaporkan kotak letaknya | `<webview>`: sengaja dimatikan dan tak disarankan lagi; `<iframe>`: diblokir CSP, `X-Frame-Options`, dan sertifikat tak valid; peramban sistem: sudah ada, tetapi bukan "dalam satu halaman" |
| Sesi penampil | Partisi sendiri `device-web` (tanpa awalan `persist:`, di memori, dibuang saat ditutup), tanpa preload, `sandbox`, `contextIsolation`, tanpa Node | Sesi bawaan: berbagi cookie dengan aplikasi |
| Sertifikat tak valid | Diterima **hanya** untuk host IPv4 yang sedang dilihat, lewat `setCertificateVerifyProc` pada partisi itu | `ignore-certificate-errors` global |
| Tata letak lebar | Dua kolom (kontrol kiri, pemantauan kanan) pada lebar kerja ≥ 1280 px, satu kolom di bawahnya | Tab/halaman terpisah (bertentangan dengan tujuan satu halaman) |
| Z-order dengan dialog | Penampil disembunyikan selama ada dialog atau lapisan terbuka di halaman, diganti kotak keterangan | Menggambar ulang dialog di atas penampil (tidak mungkin) |

## 5. Rancangan

### 5.1 Potongan A: ruang kerja dua kolom (web)

- Pada lebar kerja ≥ 1280 px (`wide:` bukan viewport, mengikuti `lib/layout.ts`), isi halaman memakai seluruh lebar `<main>` (`pageWidth: 'full'` untuk rute ini) dan terbagi grid dua kolom `minmax(0, 5fr) minmax(0, 6fr)`. Di bawah ambang: satu kolom, urutan sama dengan sekarang.
- **Kolom kiri (kontrol)**: kartu Koneksi, lalu kartu Perangkat (mode tunggal) atau form Multi. **Kolom kanan (pemantauan)** disusun vertikal: **penampil web di atas** (potongan B; tinggi tetap ±55% kolom, dengan minimum 320 px), lalu di bawahnya **daftar pemantauan** (daftar perangkat Multi atau kartu Hasil inject, lalu draft Serial Number) yang menggulir sendiri.
- Kolom kanan sticky di bawah `HeadroomBar` dengan tinggi sisa layar, supaya kontrol di kiri dan pemantauan di kanan selalu terlihat bersamaan. **Penampil tidak pernah berada di dalam area yang dapat digulir** (tampilan asli tak dapat dipotong; hanya bisa diubah ukurannya atau disembunyikan), dan letaknya di atas supaya toast (kanan bawah) jatuh di atas daftar pemantauan, bukan di atas penampil. Bila lebar atau tinggi kolom kurang dari 320 × 200 px, penampil disembunyikan dan diganti keterangan.
- Mode tunggal mendapat **kartu "Hasil inject"** di kolom kanan (menggantikan kebutuhan membuka dialog untuk melihat hasil): perangkat (model, serial, negara, alamat), status berhasil/gagal terakhir beserta waktunya, dan pesan galat bila gagal. `useCountryLock` belum menyimpan hasil terakhir (hanya `info`, `log`, dan `progress`; hasil dihitung lokal di akhir handler inject), jadi hook ditambah `lastResult: { outcome: 'success' | 'failed'; at: number; message: string } | null` yang diisi di titik yang sama; dialog progres tetap untuk proses berjalan.
- Tidak ada perubahan perilaku: komponen kartu dipindahkan, bukan ditulis ulang. Kunci lipat (`localStorage` `qc.countrylock.workbench`: `{ viewerOpen }`) hanya untuk penampil.

### 5.2 Potongan B: penampil web perangkat

**Proses utama** (`desktop/src/main/device-web/`):
- `createDeviceWebHost({ window, resolveTarget })`: memegang **paling banyak satu** `WebContentsView` (partisi `device-web`, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, tanpa preload) yang ditambahkan ke `window.contentView` bila dibuka dan dibuang saat ditutup, mode berganti, bundel aktif berganti, atau aplikasi keluar.
- Target dari renderer hanya `{ kind: 'single', brandId } | { kind: 'multi', mac }`. `resolveTarget` menyusun URL di proses utama: `single` = IP dan jenis merk dari profil `brandId` pada **bundel aktif** (proses utama tak tahu pilihan Merk di renderer; `brandId` yang tak ada di bundel ditolak), `multi` = IP dari snapshot mesin (pola `openWeb`); host divalidasi lebih ketat daripada `isValidHost` (yang menerima nama DNS dan alamat loopback): harus IPv4 sah (`isIpv4`) **dan privat saja**: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, atau link-local 169.254.0.0/16 (keputusan 49, menggantikan aturan awal "bukan 0, 127, atau ≥ 224"), sehingga penampil tak pernah membuka alamat publik, loopback, atau nama DNS dan tak pernah menerima sertifikat tak valid untuk host di internet; URL = fungsi murni `deviceWebUrl(template, driver, ip)` di `countrylock/`: memakai **templat "Alamat web" profil** (`ClProfile.web`, memuat `{ip}`, diatur admin; mis. `http://{ip}/webfig/#Wireless.WiFi_Interfaces.1` untuk Mikrotik) dengan `{ip}` diganti IP tervalidasi. Hasil harus URL `http`/`https` tanpa userinfo dan dengan `hostname` persis sama dengan IP itu (templat yang mengarah ke host lain ditolak); port khusus di templat diizinkan. Templat kosong jatuh ke aturan lama per `driver` (Ubiquiti `https://{ip}/`, Mikrotik `http://{ip}/`).
- **Penguncian** pada partisi dan isi: `setWindowOpenHandler` menolak semua; `will-navigate`/`will-redirect` hanya ke host yang sama (skema http atau https, sehingga pengalihan http→https perangkat tetap jalan); `webRequest.onBeforeRequest` membatalkan permintaan ke host lain (halaman perangkat tak dapat menjangkau internet atau host lain); `setPermissionRequestHandler` dan pemeriksa izin menolak semua; `will-download` dibatalkan; peristiwa `login` (HTTP auth) dibatalkan; `setCertificateVerifyProc` mengembalikan sukses hanya bila `hostname` sama persis dengan host yang sedang dilihat dan selain itu verifikasi bawaan Chromium.
- Letak: renderer mengirim `getBoundingClientRect()` apa adanya (bilangan bulat dalam piksel CSS); **proses utama yang mengonversi ke DIP** dengan mengalikan `webContents.getZoomFactor()` jendela utama (zoom jendela Ctrl+/− mengubah piksel CSS menjadi DIP sebesar 1,2^level), lalu menjepit ke area konten jendela dengan lebar dan tinggi minimal 1. `setVisible(false)` menyembunyikan (`view.setVisible`) tanpa membuang halaman. Pada partisi penampil dipasang `setProxy({ mode: 'direct' })` supaya pengaturan proksi Windows atau kantor tak mengalihkan IP privat perangkat. Halaman perangkat memakai zoom-nya sendiri; pintasan zoom dan F11 (`window-shortcuts.ts`) tetap berlaku saat fokus di penampil lewat `before-input-event` pada isi penampil yang memanggil pengendali yang sama.
- **Siklus hidup**: proses utama menutup tampilan pada navigasi bingkai utama jendela utama (muat ulang UI, pindah rute), `render-process-gone`, `destroyed`, mode berganti, bundel berganti, dan keluar; renderer membukanya lagi bila diperlukan. Pada Multi, perangkat yang hilang dari snapshot saat halamannya terbuka **tidak** menutup tampilan (perangkat mungkin sedang restart sesudah inject); IP perangkat yang berubah menutupnya. **Fokus**: setiap kali tampilan disembunyikan atau ditutup, proses utama memanggil `window.webContents.focus()` supaya papan ketik dan pemindai kembali ke halaman utama.
- **Jangkauan**: PC menjangkau perangkat langsung di L3 (ping `ping.exe`, SSH inject, dan baca info semuanya langsung dari PC ke IP perangkat; Ubiquiti tunggal lewat alias NAT `.50` di router), jadi penampil tidak butuh proksi atau terowongan SSH. Skema dan port mengikuti templat "Alamat web" profil, jadi port khusus didukung bila admin mengaturnya di templat.
- **Keselamatan inject**: tampilan yang terbuka disembunyikan selama inject tunggal berjalan atau selama baris Multi itu sedang menginject (perangkat restart dan pengaturannya berubah di tengah proses).
- Kejadian: status (`idle | loading | loaded | failed`, host, galat singkat tanpa isi halaman) dikirim ke renderer; kegagalan memuat (`did-fail-load`) menampilkan keterangan "Perangkat tidak menjawab" dengan tombol Coba lagi, bukan halaman galat Chromium.

**Jembatan v16** (`DEVICE_WEB_BRIDGE_VERSION` 16, `UI_MIN_BRIDGE_VERSION` tetap 12): `bridge.deviceWeb` dengan `open(target)`, `reload()`, `close()`, `setBounds(rect)`, `setVisible(visible)`, `status()`, `onChange(cb)`. Argumen divalidasi zod (rect integer berbatas, `mac` bentuk MAC); renderer tidak pernah mengirim URL. Event `qc:deviceweb:changed`. Jembatan lama = tombol dan panel tidak tampil (Buka web ke peramban tetap).

### 5.3 Antarmuka penampil (web)

- Panel "Penampil perangkat" di kolom kanan, bisa dilipat. Bilah atas: alamat (hanya-baca, teks), "Muat ulang", "Buka di peramban" (jalur lama `multi.openWeb`), "Tutup". Badan = ruang kosong yang diukur dan dilaporkan ke proses utama. `ResizeObserver` saja tidak cukup (tidak terpicu oleh perubahan posisi akibat `HeadroomBar` yang menyembunyikan diri, animasi sidebar, atau lipat), jadi selama panel terbuka dan terlihat ada **perulangan `requestAnimationFrame` yang membandingkan `getBoundingClientRect()` dengan yang terakhir dikirim dan hanya mengirim bila berubah**; tertinggal 1-2 bingkai saat animasi diterima.
- Pembuka: mode tunggal = terbuka sendiri (tombol "Lihat perangkat" dihapus, keputusan pemilik 2026-12-24; sesudah Tutup, "Muat ulang" membukanya lagi); Multi = tombol "Lihat" di tiap baris (menambah di samping tombol yang diubah labelnya menjadi "Buka di peramban"). **Terbuka otomatis (keputusan pemilik produk 2026-12-23, menggantikan "tidak membuka otomatis"):** mode tunggal membuka penampil begitu ping hijau; di kedua mode, ping merah lalu hijau membuka ulang halaman (tampilan baru, bukan sekadar muat ulang); begitu juga perangkat Multi yang IP-nya berganti. Pembukaan otomatis tidak memindahkan fokus keyboard ke halaman perangkat (`focusOnNavigation: false`). Selama inject pembukaan ditunda sampai selesai. Halaman yang gagal dimuat selagi ping hijau dicoba lagi tiap 3 detik. Lipatan panel pilihan operator tidak diubah, dan perangkat Multi yang ditutup operator tidak terbuka lagi sendiri (`use-auto-device-web.ts`).
- **Z-order (A4)**: hook `useOverlayOpen` mengamati `document.body` lewat `MutationObserver` dengan dua sinyal digabung: (1) sinyal struktural Radix (`body[data-scroll-locked]`, atribut `inert`/`aria-hidden` pada saudara portal) yang menutup semua modal tanpa mendaftar peran satu per satu, dan (2) peran pada lapisan non-modal (`[role="listbox"]`, `[role="menu"]`, `[data-radix-popper-content-wrapper]`). Selama ada, panel memanggil `setVisible(false)` dan menampilkan kotak "Penampil disembunyikan selama dialog terbuka"; kembali otomatis saat semua lapisan hilang. **Tumpang tindih satu bingkai (±16-50 ms) sebelum sinyal IPC sampai diterima.** Toast tidak menyembunyikan penampil (penampil di atas, toast di kanan bawah jatuh di atas daftar pemantauan). `InjectProgressDialog` yang terbuka selama inject juga menyembunyikan penampil, dan memang sejalan dengan aturan keselamatan inject di 5.2.
- Selama penampil terbuka, `Esc` tidak diteruskan ke halaman perangkat dari renderer; fokus keyboard tetap milik tampilan yang diklik terakhir.

### 5.4 Keamanan (ringkasan; uji di bagian 6)

Halaman perangkat tidak dipercaya dan terisolasi penuh dari aplikasi (partisi, tanpa preload, tanpa jembatan, tanpa Node). Satu-satunya hal yang menyeberang adalah kotak letak dan status singkat yang disusun proses utama. Sandi bundel tidak pernah disuntikkan ke halaman. Sertifikat tak valid hanya untuk host yang sedang dilihat; semua permintaan ke host lain dibatalkan; izin, unduhan, dan jendela baru ditolak. Risiko diterima: operator mengetik sandi perangkat di halaman yang sertifikatnya tak diverifikasi (perangkat di segmen terisolasi; sama dengan aplikasi lama).

## 6. Pengujian

- Murni: `deviceWebUrl` (skema per merk, IP tak sah), `clampBounds`, kunci lipat, fungsi tata letak lebar/sempit.
- Proses utama (vitest, `WebContentsView` dan `session` palsu): satu tampilan sekaligus; target tak dikenal ditolak; navigasi ke host lain dibatalkan; pengalihan http→https host sama diizinkan; `onBeforeRequest` membatalkan host lain; verifikasi sertifikat: host sama = sukses, host lain = verifikasi bawaan; izin, unduhan, `window.open`, `login` ditolak; tampilan dibuang saat ditutup, mode berganti, bundel berganti, keluar; argumen jembatan di luar batas ditolak.
- Web: panel (buka, tutup, sembunyi saat dialog, keterangan gagal), tombol "Lihat" di baris Multi dan mode tunggal, jembatan lama tak menampilkan panel, tata letak dua kolom di lebar ≥ 1280 dan satu kolom di bawahnya (penjaga `layout.test.ts`).
- Perangkat nyata (checklist O baru): halaman admin perangkat sungguhan terbuka (Ubiquiti https dengan sertifikat swa-tanda-tangan, Mikrotik http), dialog di atas penampil, ubah ukuran jendela, DPI tinggi, perangkat mati (keterangan gagal), Multi dengan beberapa perangkat berpindah-pindah.

## 7. Dampak pada dokumen lain

Spek induk §9 butir 46-48 (keputusan di bawah). Spek Multi-Device butir 5 ditandai **dibalik 2026-12-07 oleh pemilik**. CLAUDE.md: butir "Ruang kerja dan penampil web perangkat". Fragmen changelog desktop dan server (perubahan `web/` dihitung keduanya). Rencana implementasi menyusul setelah rancangan disetujui, dipecah menjadi potongan A lalu B.

## 8. Risiko dan hal yang harus dibuktikan di perangkat nyata

- **[Spike] Z-order dan fokus**: `WebContentsView` di atas HTML tidak pernah teruji di build ini; deteksi lapisan (`useOverlayOpen`) bisa melewatkan lapisan yang tak berperan ARIA. Uji dengan semua jenis lapisan yang ada di halaman.
- **[Spike] Bounds di DPI tinggi dan zoom** (zoom jendela lewat Ctrl+/-): pembulatan piksel CSS ke piksel perangkat.
- **[Spike] Halaman admin sungguhan**: airOS memuat sumber dari host yang sama; perangkat yang memuat CDN akan tampil rusak (dibatalkan oleh pengunci).
- Pintasan zoom (Ctrl+/-/0) dan F11 saat fokus di penampil diteruskan ke jendela utama lewat `before-input-event` pada isi penampil (`handleWindowShortcut`); Esc dan tombol lain sengaja tidak diteruskan dan sampai ke halaman perangkat.
- **Egress yang tak dapat diblokir `webRequest`** (diterima): `preconnect` dan `dns-prefetch` membuka koneksi TCP/DNS ke host lain sebelum ada permintaan yang dapat dibatalkan `onBeforeRequest`, jadi halaman perangkat yang berniat jahat masih dapat memicu sambungan (tanpa isi) keluar. Dimitigasi sebagian: proksi `direct`, WebRTC `disable_non_proxied_udp`, dan sesi baru tanpa data tersimpan per tampilan; sisanya diterima karena perangkat berada di segmen jaringan lokal terisolasi.
- Sesi penampil: partisi non-persisten BARU tiap tampilan (`device-web-<n>`); tampilan lama dibuang tuntas (penyimpanan, cache HTTP, cache autentikasi, koneksi) sebelum yang baru dibuat, supaya perangkat berbeda di IP yang sama tak berbagi cookie, cache, atau service worker. Partisi sendiri tak dapat dihapus dari proses (kebocoran memori kecil per tampilan, diterima; diukur di checklist O19 setelah sekitar 200 pembukaan, dan bila mengganggu diganti kolam partisi kecil yang dipakai ulang setelah dibersihkan). Pembuangan tampilan dibatasi 2 detik agar pembersihan yang macet tak menahan pembukaan berikutnya; kotak letak yang tiba selama pergantian disimpan proses utama dan diterapkan ke tampilan baru.
- Operator mengetik sandi di halaman tanpa verifikasi sertifikat (diterima, lihat 5.4).

## 9. Keputusan

46. **Penampil halaman admin perangkat tertanam kembali, dibangun sebagai `WebContentsView`** (membalik spek Multi-Device butir 5). Disetujui pemilik produk 2026-12-07. Alasan pemilik: pengguna teknis ingin kontrol, pemantauan, dan proses dalam satu halaman tanpa berpindah jendela; aplikasi QC lama punya penampil serupa.
47. **Penampil sebagai panel samping di halaman yang sama** (kolom kanan "ruang kerja"), bukan dialog atau jendela. Disetujui pemilik produk 2026-12-07.
48. **Ruang kerja dua kolom pada layar lebar** (kontrol kiri, pemantauan kanan; satu kolom di bawah 1280 px). Usulan perancang dari kajian UI/UX 2026-12-07 atas aplikasi nyata; pemilik meminta tampilan satu halaman utuh dan menyetujui merancangnya.

Pilihan perancang yang dapat diubah pemilik: (a) ambang 1280 px dan perbandingan kolom 5:6; (b) alamat penampil dari templat "Alamat web" profil (jatuh ke `https` Ubiquiti dan `http` Mikrotik bila kosong); (c) penampil tidak terbuka otomatis setelah inject; (d) tanpa suntik sandi ke halaman perangkat; (e) satu penampil sekaligus; (f) penampil di atas kolom kanan dengan tinggi tetap, di luar area gulir; (g) penampil ditutup bila UI dimuat ulang, dan disembunyikan selama inject berjalan di perangkat itu; (h) tumpang tindih satu bingkai dengan dialog diterima; (i) konversi zoom di proses utama.

49. **Penampil hanya membuka alamat IPv4 privat** (10/8, 172.16/12, 192.168/16, 169.254/16); IP publik ditolak. Disetujui pemilik produk 2026-12-07 atas usulan tinjauan keamanan akhir. Alasan: admin bundel yang keliru atau jahat tidak boleh membuat penampil menerima sertifikat tak valid milik host di internet; perangkat radio di bangku QC selalu privat. Perangkat ber-IP publik tetap dapat dibuka lewat "Buka di peramban". Mengubah aturan IP di 5.2 dan batasan global rencana.

## 10. Diserahkan ke builder

Nama berkas dan fungsi di dalam folder yang disebut; kelas Tailwind dan susunan grid yang mewujudkan 5.1; cara mendeteksi lapisan terbuka selama semua lapisan yang ada tercakup; angka batas waktu pemuatan; bentuk teks keterangan selama casual Indonesia; fixture uji.
