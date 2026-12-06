# Country Lock desktop, fase 3: jaringan komputer

Tanggal: 2026-12-06. Turunan dari `2026-11-28-country-lock-sync-bundel-design.md` §5.4 dan §5.8 (gerbang inject). Dokumen ini hanya mengatur **jaringan komputer**: memeriksa adapter Ethernet QC dan menambahkan IP bundel bila belum ada. Router jump (fase 5-6) tidak dibahas.

## 1. Maksud

Komputer operator, router jump, dan perangkat target harus berada di segmen yang sama tanpa operator mengatur alamat apa pun. Bundel dari server sudah membawa angkanya (`network.computerIp`, `network.prefixLength`; `router.ip`). Yang belum ada: desktop memeriksa adapter Ethernet komputer, menyesuaikannya, dan menahan inject selama belum sesuai.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Desktop menemukan adapter Ethernet QC (berkabel) dan menyimpan pilihannya per komputer.
- G2. Desktop menyatakan keadaan jaringan dengan jelas: sesuai, perlu diperbaiki, kabel tercabut, bentrok, adapter belum dipilih, bundel tidak konsisten, atau tidak dapat diperiksa.
- G3. Perbaikan = **menambahkan** IP bundel ke adapter (atau membetulkan panjang awalannya), dengan **satu** UAC, hanya setelah operator menekan tombol.
- G4. Inject (tunggal, Auto Inject, Multi) ditahan selama jaringan belum sesuai.
- G5. `excludeIp` Multi berasal dari IP komputer di bundel.

**Bukan-tujuan**
- N1. Tidak menghapus atau mengubah alamat lain di adapter, tidak mengubah DNS, gateway, atau rute. **DHCP hanya dimatikan atas persetujuan eksplisit operator lewat dialog konfirmasi (keputusan 34, §5.1 butir 7a), tidak pernah pada adapter pembawa rute internet, dan dikembalikan bila penambahan alamat gagal.**
- N2. Tidak memeriksa keterjangkauan router jump, MNDP, versi RouterOS, atau pindah IP saat setup router baru (fase 5-6).
- N3. Tidak mendukung IPv6, Wi-Fi sebagai adapter QC, atau sistem selain Windows.
- N4. Tidak menjalankan UAC tanpa tindakan operator.

**Anti-tujuan** (gagal walau tampak jalan)
- A1. Memutus internet operator atau alur lama yang bersandar pada alamat statis yang sudah ada di adapter.
- A2. Elevasi yang membuka jalan bagi proses lain: kode atau berkas yang dijalankan dengan hak admin tidak boleh berada di tempat yang dapat ditulis pengguna biasa.

## 3. Keadaan nyata (dasar rancangan)

Dibaca dari komputer pemilik (hanya-baca, 2026-12-06): satu adapter kabel `Ethernet` dengan **enam alamat IPv4 statis sekaligus**, tanpa gateway; internet lewat Wi-Fi (pembawa rute default). Saat kabel dicabut, Windows menandai semua alamatnya `AddressState = 3` (Deprecated), bukan Preferred. Windows PowerShell 5.1 (`ConvertTo-Json` pada satu objek menghasilkan objek, bukan larik). Akibatnya: "mengganti IP" di spek asli tidak aman, jadi keputusan pemilik di §9 memilih **menambah**.

## 4. Pendekatan

Ada tiga pilihan yang menentukan, semuanya sudah diputuskan pemilik 2026-12-06 (§9):

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Perlakuan alamat lain di adapter | Tambah saja; alamat lain tidak disentuh | Ganti semua sampai tinggal satu alamat |
| Kapan UAC muncul | Hanya setelah operator menekan "Perbaiki jaringan" yang menjelaskan perubahannya | UAC langsung saat ketidakcocokan ditemukan |
| Gerbang inject | Inject ditahan sampai sesuai (seperti kunci unduhan bundel) | Hanya peringatan |

Pola kode: logika murni di `countrylock/src/network/` (tanpa I/O), pelaksana PowerShell di proses utama dengan runner yang dapat diganti fake (pola `device/ping.ts`), status + event ke renderer (pola `BundleStatus`).

## 5. Rancangan

### 5.1 Keputusan murni (`countrylock/src/network/`)

Masukan: `NetworkSnapshot` (**semua** adapter, bukan hanya yang fisik: `mac`, `name`, `index`, `status` menurut Windows (Up, Disconnected, Disabled, NotPresent, dan lainnya), `hardware`, `wired`, `carriesDefaultRoute`, alamat IPv4 beserta `prefixLength` dan `state`), pengaturan bundel (`computerIp`, `prefixLength`, `router.ip`), dan pilihan lokal (`adapterMac | null`). Keluaran: `NetworkVerdict`. Hanya adapter fisik berkabel yang menjadi kandidat; adapter lain (Wi-Fi, virtual) hanya dibaca alamatnya untuk butir 7.

Urutan penilaian (yang pertama cocok menang):
1. `no-bundle`: tidak ada bundel aktif. Tidak menahan apa pun.
2. `checking`: bundel aktif tetapi pembacaan jaringan pertama belum selesai (setelah aplikasi dibuka, bundel berganti, atau sesudah `apply`). **Menahan inject** ("Memeriksa jaringan komputer…"); nilai awalnya dimiliki proses utama, jadi renderer yang dimuat ulang tidak membuka celah.
3. `bundle-inconsistent`: `router.ip` tidak berada dalam jaringan `computerIp/prefixLength`. Kesalahan admin di server, bukan sesuatu yang dapat diperbaiki adapter. Menahan inject, pesan menyuruh menghubungi admin.
4. `no-adapter`: tidak ada adapter berkabel. Menahan inject.
5. `choose-adapter`: ada lebih dari satu kandidat dan belum ada pilihan tersimpan yang cocok. Menahan inject.
6. `cable` atau `adapter-off`: adapter terpilih berstatus Disconnected ("Kabel Ethernet tidak tersambung") atau status lain selain Up, misalnya Disabled atau NotPresent ("Adapter dimatikan atau tidak tersedia di Windows"). Menahan inject.
7. `conflict`: alamat bundel di adapter terpilih berkeadaan Duplicate, **atau** alamat bundel yang sama sudah dipegang adapter **lain yang Up** (pesan menyebut nama adapter itu, dan menyarankan memilihnya bila berkabel). Tidak bisa diperbaiki oleh aplikasi, karena menambah alamat sama ke adapter kedua membuat jalur ambigu. Menahan inject.
7a. `dhcp` (**ditambah 2026-12-06, keputusan 34**): adapter terpilih memakai DHCP untuk IPv4 (`dhcp = true`; nilai tidak diketahui dianggap `false`). **IP statis adalah syarat memakai Country Lock**, jadi verdict ini menahan inject walau alamat bundel kebetulan sudah ada (mis. dari lease). Perbaikannya `fix = 'disable-dhcp'`: tombol "Matikan DHCP dan perbaiki" membuka dialog konfirmasi yang menjelaskan akibatnya (alamat otomatis dari DHCP hilang, gateway dan DNS otomatis tidak berlaku, alamat bundel ditambahkan sebagai alamat statis, Windows meminta izin administrator). **Bila adapter itu pembawa internet (rute default yang gateway-nya bukan `router.ip` bundel, keputusan 35), `fix = null`**: tidak ada tombol, pesan menyuruh memilih adapter lain atau mengatur IP statis sendiri, supaya internet operator tidak putus (anti-tujuan A1). Dinilai sesudah `conflict` dan sebelum `ok`/`needs-fix`.
8. `ok`: alamat bundel ada di adapter terpilih, panjang awalan sama, keadaan Preferred, dan adapter tidak memakai DHCP.
9. `needs-fix`: alamat belum ada (`add`), atau ada dengan panjang awalan berbeda (`fix-prefix`, diubah di tempat tanpa menghapus alamat), atau berkeadaan Tentative padahal adapter Up (menunggu; periksa ulang otomatis, bukan perbaikan). Menahan inject.
10. `unavailable`: PowerShell tidak dapat dijalankan atau keluarannya tak terbaca. Menahan inject dengan tombol "Periksa lagi" dan **pintasan "Lanjut tanpa pemeriksaan"** (§5.5, keputusan 33). Gagal-tertutup secara bawaan (lihat §7 dan §9).

**Pemilihan adapter.** Kandidat = adapter fisik berkabel (802.3, `HardwareInterface`). Pilihan tersimpan (MAC) dipakai bila masih ada. Tanpa pilihan: kandidat yang **bukan pembawa rute default** bila tepat satu; bila tidak ada kandidat seperti itu atau lebih dari satu, operator memilih dari semua adapter berkabel (adapter pembawa internet diberi peringatan, aman karena aplikasi hanya menambah alamat). Pilihan disimpan sebagai MAC, bukan nama, supaya mengganti nama adapter tidak memutusnya.

**Segmen.** Dua alamat sesegmen bila prefix jaringan sama dengan panjang awalan bundel.

### 5.2 Pelaksana PowerShell (`desktop/src/main/network/`)

- `readNetwork(run)`: satu skrip baca tetap (`Get-NetAdapter -Physical`, `Get-NetIPAddress -AddressFamily IPv4`, `Get-NetRoute 0.0.0.0/0`), keluaran JSON, dinormalisasi (`@(...)`) karena PowerShell 5.1. Tidak butuh admin.
- `applyIp(run, args)`: **satu** permintaan UAC. `powershell.exe -NoProfile -NonInteractive -Command` menjalankan `System.Diagnostics.ProcessStartInfo` (`Verb = 'runas'`, `UseShellExecute = $true`, `WindowStyle = Hidden`) lewat `Process.Start`, lalu `WaitForExit`, dengan `-EncodedCommand` berisi skrip tetap. `ProcessStartInfo` dipilih, bukan `Start-Process`, karena di PowerShell 5.1 `Start-Process` membungkus galat sehingga penolakan UAC (kode Win32 1223) hanya terbaca lewat teks pesan yang bergantung bahasa Windows. Kode skrip **tidak ditulis ke berkas** (anti-tujuan A2: tidak ada berkas yang dapat ditukar antara penulisan dan eksekusi berhak admin) dan **tidak ada berkas keluaran** yang ditulis proses berhak admin. Hasil = kode keluar proses ber-elevasi, lalu **dibaca ulang** lewat `readNetwork` (yang berwenang).
- Skrip admin: memvalidasi ulang argumen (IPv4 tepat, awalan 1-32, `InterfaceIndex` bilangan bulat, MAC bentuk tetap), memastikan adapter di indeks itu masih bermacam MAC itu (kalau tidak: kode keluar 3), lalu: bila alamat belum ada, `New-NetIPAddress -InterfaceIndex -IPAddress -PrefixLength` **tanpa gateway**; bila alamat sudah ada dengan awalan lain, `Set-NetIPAddress -InterfaceIndex -IPAddress -PrefixLength` **di tempat** (tidak pernah menghapus dulu, supaya kegagalan di tengah jalan tidak meninggalkan operator tanpa alamat). Sesudahnya menunggu sampai 6 detik keadaan keluar dari Tentative; bila Duplicate pada alamat yang **baru ditambah**, alamat itu dibuang (kode keluar 5); pada `fix-prefix` yang menjadi Duplicate, awalan dikembalikan ke nilai semula sebelum keluar (kode keluar 5). Mode ketiga `dhcp-add` (keputusan 34): setelah validasi dan pemeriksaan MAC, `Set-NetIPInterface -InterfaceIndex -AddressFamily IPv4 -Dhcp Disabled`, lalu `New-NetIPAddress` seperti mode `add`. **Bila langkah apa pun sesudah DHCP dimatikan gagal (galat, Duplicate), skrip menyalakan DHCP kembali (`-Dhcp Enabled`) sebelum keluar** (kode keluar 4 atau 5), supaya operator tidak ditinggal tanpa alamat. **Pengetatan dari review (2026-12-06):** (1) tepat sebelum DHCP dimatikan skrip memeriksa lagi bahwa adapter itu tidak punya rute default (`Get-NetRoute`), kalau ada keluar 3 "keadaan berubah", karena potret keadaan dapat berumur sampai 60 detik ditambah lama dialog terbuka (TOCTOU); layanan juga membaca ulang keadaan segar sebelum `dhcp-add`; (2) DHCP hanya dinyalakan kembali bila skrip ini yang mematikannya (status sebelumnya `Enabled`); (3) alamat bundel yang tampak ada tetapi berasal dari lease (`PrefixOrigin` bukan `Manual`) dihapus lalu dibuat ulang sebagai alamat `Manual`, dan keberhasilan baru dinyatakan bila alamat berstatus Preferred **dan** `Manual`; belum Preferred setelah ±6 detik pada mode ini = rollback penuh; (4) rollback satu fungsi: hapus alamat yang baru dibuat skrip, nyalakan DHCP, **periksa** hasilnya; DHCP gagal dinyalakan = kode keluar 6 ("DHCP tidak dapat dinyalakan kembali", operator diminta mematikan lalu menyalakannya manual di Windows). Pembacaan memuat `Get-NetIPInterface -AddressFamily IPv4` (`Dhcp`) per `InterfaceIndex`. Mode `add` idempoten: alamat yang sudah ada dengan awalan sama = sukses (exit 0), supaya menekan "Perbaiki jaringan" ulang setelah perbaikan yang sebenarnya berhasil (tetapi pembacaan ulangnya gagal) tidak tampil "gagal"; alamat ada dengan awalan lain pada mode `add` = exit 4 (pembacaan ulang akan menyatakan `fix-prefix`). Kode keluar: 0 sukses, 2 argumen tak sah, 3 adapter berubah, 4 gagal, 5 bentrok, 9 UAC ditolak (`Win32Exception` 1223, juga yang terbungkus; pesan "canceled by the user" sebagai cadangan), dipetakan "dibatalkan"; kegagalan peluncuran lain = 4 "gagal".
- **Jalur eksekusi dikunci** (hasil review keamanan 2026-12-06, anti-tujuan A2): `powershell.exe` dipanggil lewat jalur absolut (di runner Node dari `SystemRoot`, yang hanya dipakai proses tak-berhak-admin; di sisi PowerShell, termasuk `FileName` pembungkus UAC dan prelude modul, dari API `[Environment]::SystemDirectory`, bukan variabel lingkungan yang dapat diubah lewat `HKCU\Environment`), dan skrip admin (juga skrip baca) mengatur `PSModulePath` ke folder modul sistem lalu memuat NetAdapter dan NetTCPIP dari jalur absolut sebelum cmdlet apa pun. Tanpa itu, autoload modul memeriksa folder Dokumen pengguna dulu, sehingga UAC yang disetujui untuk `powershell.exe` bertanda tangan Microsoft dapat menjalankan modul tiruan dengan hak admin.
- Argumen divalidasi di proses utama **sebelum** menyentuh proses apa pun (pola `ping.ts`), dan nama adapter tidak pernah disisipkan ke teks skrip (adapter dirujuk lewat indeks dan MAC yang sudah tervalidasi).
- Sebelum menambah alamat, `ping` ke IP bundel (`pingOnce` yang ada): bila ada yang menjawab, perangkat lain memegang alamat itu, hasilnya `conflict` tanpa UAC.

### 5.3 Pemicu dan keadaan

Proses utama menyimpan verdict terakhir dan memeriksa: saat bundel aktif berganti (`BundleStatus.activeNumber` berubah), saat renderer meminta (`network.check()`; dipanggil saat halaman dibuka dan jendela fokus), sesudah `apply`, dan berkala tiap 60 detik selama bundel aktif. Pembacaan yang **gagal** pada pemeriksaan berkala tidak mengubah verdict terakhir (agar Multi yang berjalan tidak ditahan karena galat sesaat); hanya pembacaan sukses yang mengubahnya. Pemeriksaan berjalan satu per satu (tidak bertumpuk).

### 5.4 Jembatan v14

`BRIDGE_VERSION` 14, `NETWORK_BRIDGE_VERSION` 14, `UI_MIN_BRIDGE_VERSION` tetap 12. Antarmuka `bridge.network`: `status()`, `check()`, `apply(confirmed)` (`confirmed` = `{ fix: 'add' | 'fix-prefix' | 'disable-dhcp', adapterMac, computerIp }`, yang dikonfirmasi operator di dialog; proses utama menolak dengan hasil `stale` tanpa UAC bila salah satunya tidak sama dengan keadaan segar, supaya dialog yang teksnya sudah basi tidak menjalankan tindakan lain atau pada adapter lain; keputusan 36), `bypass`: lihat di bawah, `setAdapter(mac | null)`, `bypass()`, `onChange(cb)`. DTO `NetworkStatus` (verdict, kandidat adapter, adapter terpilih, alamat bundel, rencana perbaikan dalam bahasa manusia, `checkedAt`). Event `qc:network:changed`. UI memeriksa `NETWORK_BRIDGE_VERSION` seperti `supportsBundle`; jembatan lama = kartu tidak tampil dan tidak ada gerbang.

### 5.5 Gerbang inject

- **Multi** (proses utama): alasan jaringan menjadi sumber ketiga pada penahan yang ada (`engine.activeBlock()` = `holdReason ?? networkReason ?? blockedReason`, `MultiHost.setNetworkHold`), sehingga memulai Multi dan inject baru di batch yang berjalan ditolak, inject yang sudah berjalan selesai, Hentikan tetap berfungsi, dan alasan hilang sendiri begitu verdict menjadi `ok` atau `no-bundle`. Tidak dikirim lewat `setBlocked` dari renderer.
- **Tunggal dan Auto Inject**: renderer menambahkan alasan jaringan ke `blockerOf` (`use-country-lock.ts`) dan `startHeld` (`country-lock-page.tsx`); **tambahan**: proses utama menolak `injectRun` bila verdict menahan (penahan tunggal bundel sekarang hanya di renderer; untuk jaringan, keadaannya hidup di proses utama jadi penegakannya juga di sana).
- Pesan memakai kalimat yang sama di tiga tempat (alasan tombol Inject, panel Multi, notice mesin).
- **Pintasan (keputusan 33).** Hanya untuk verdict `unavailable`: tombol "Lanjut tanpa pemeriksaan" di kartu membuka dialog konfirmasi ("Jaringan komputer tidak dapat diperiksa. Inject bisa gagal bila IP komputer belum sesuai. Lanjut?"); bila disetujui, proses utama menyimpan penanda **hanya di memori** (hilang saat aplikasi ditutup) dan penahan jaringan dilepas selama verdict masih `unavailable`. Penanda tidak berlaku untuk verdict lain: begitu pemeriksaan berhasil dan hasilnya bukan `ok`/`no-bundle`, gerbang berlaku penuh lagi, dan penanda dibuang. Kanal `network.bypass()` (tanpa argumen); DTO membawa `held: string | null` (alasan penahan yang sudah memperhitungkan pintasan) dan `bypassed: boolean`, dan semua penegak (Multi, `injectRun`, renderer) membaca `held`, bukan menghitung sendiri.

### 5.6 Tampilan

Kartu status jaringan (`network-card.tsx`) di `country-lock-page.tsx` setelah `Alert` galat sinkron dan sebelum percabangan Multi/Perangkat, tampil di mode Tunggal maupun Multi, tidak tampil bila tak ada bundel. Isi: verdict, nama adapter dan MAC singkat, IP bundel, tombol **"Perbaiki jaringan"** (dialog konfirmasi: "Akan menambahkan 10.3.1.50/24 ke adapter Ethernet. Alamat lain tidak diubah. Windows akan meminta izin administrator." lalu Jalankan) hanya saat `needs-fix`, **"Pilih adapter"** (`Select`, daftar tetap) saat `choose-adapter`/`no-adapter`, dan **"Periksa lagi"** selalu. Dialog sinkron menambahkan satu baris hasil jaringan di tampilan selesai bila jaringan belum sesuai. `Select`, bukan `LinkField`: adapter bukan relasi model. Teks mengikuti gaya santai proyek.

### 5.7 `excludeIp`

Bundel = sumber. Proses utama mengisi `excludeIp` di `MultiHost.start` dari `clBundles.peek().settings.network.computerIp`. Field "IP dikecualikan" di form Multi, state, validasi, dan `multi-prefs` dihapus. Skema jembatan `multiStart` **tetap menerima `excludeIp` opsional dan mengabaikannya** (UI lama tidak ditolak), sedangkan UI baru tidak mengirimnya.

### 5.8 Pengujian

- Murni: tabel keputusan untuk setiap verdict, termasuk keadaan nyata §3 (enam alamat, kabel tercabut dengan keadaan Deprecated), pemilihan adapter, segmen, bundel tak konsisten.
- Pelaksana: fixture JSON bentuk nyata (objek tunggal vs larik), runner palsu, "argumen tak sah tidak memanggil runner", pemetaan kode keluar, UAC dibatalkan, bentrok sebelum dan sesudah penambahan, tak ada nama adapter di teks skrip.
- Proses utama: gerbang `injectRun`, hold Multi, penerusan event, kegagalan berkala tidak mengubah verdict, satu pemeriksaan pada satu waktu.
- Web: hook `useNetwork` (pola `fresh`), kartu, dialog konfirmasi, penghapusan field excludeIp, blokir tombol dan Auto Inject.
- Checklist `docs/e2e-checklist-desktop.md` bagian M untuk uji di komputer nyata (UAC, adapter asli, perilaku antivirus terhadap `-EncodedCommand`).

## 6. Dampak dan pencatatan

Saat dikerjakan: `2026-11-28-country-lock-sync-bundel-design.md` §5.4 (mengganti → menambah; UAC via tombol; satu paragraf menunjuk dokumen ini), §5.8 (gerbang jaringan dikerjakan di fase 3), dan §9 butir 30-32 (keputusan di bawah); `CLAUDE.md` bagian desktop; `docs/e2e-checklist-desktop.md` (L5 diperbarui, bagian M baru); fragmen changelog desktop dan server (perubahan `web/` dihitung keduanya).

## 7. Risiko

- Antivirus atau EDR dapat menandai `-EncodedCommand` berhak admin. Belum diuji; ukur di komputer nyata (checklist M). Mundur: berkas skrip di lokasi terkunci ACL, hanya bila terbukti perlu.
- Pemeriksaan bentrok lewat `ping` hanya efektif bila perangkat lain menjawab ICMP; Windows DAD (keadaan Duplicate setelah penambahan) adalah jaring kedua.
- Gagal-tertutup: bila PowerShell rusak atau diblokir kebijakan perusahaan, inject tertahan sampai pemeriksaan berhasil (kecuali lewat pintasan, keputusan 33).
- **Pemeriksaan bentrok lewat ping dapat salah** (diterima): bila adapter belum punya alamat sesegmen, ping ke IP bundel keluar lewat rute default (mis. Wi-Fi) dan host lain ber-IP privat sama di jaringan kantor dapat menjawab, sehingga hasilnya `conflict` palsu. "Periksa lagi" mengulang pemeriksaan yang sama; alamat bundel yang benar-benar bentrok tidak bisa dibedakan dari ini tanpa mengikat sumber ping ke adapter (tidak mungkin sebelum alamatnya ada).
- **Proses ber-elevasi dapat tetap berjalan setelah batas waktu** (diterima): batas 180 detik hanya menghentikan PowerShell luar; proses admin yang sudah berjalan dapat menambah alamat setelah hasil `failed` dilaporkan. Pemeriksaan berkala berikutnya membaca keadaan sebenarnya.
- **Renderer yang disusupi dapat memicu permintaan UAC** (diterima): ia dapat memanggil `network.apply()` atau `setAdapter()` tanpa dialog, tetapi dampaknya terbatas pada IP bundel ke adapter kandidat yang divalidasi dan tiap perubahan tetap butuh persetujuan UAC operator.
- **Belum terbukti di komputer nyata:** batas panjang parameter ShellExecute untuk `-EncodedCommand` (terpanjang ±7100 karakter pada `Arguments`, perintah luar ±7600, setelah mode `dhcp-add` dan pengetatan review; di bawah 8191 tetapi **sudah dekat** dan jalur RunAs belum terbukti. Bila Windows nyata menolak, skrip dipangkas atau dimuat dari lokasi terkunci ACL, yang berarti menelaah ulang anti-tujuan A2), perilaku antivirus, dan penolakan UAC sungguhan (yang terbukti baru peta galatnya), serta skrip admin dengan `PSModulePath` terkunci pada proses yang benar-benar naik hak (checklist M).

## 8. Diserahkan ke builder

Batas waktu tiap pemanggilan PowerShell, teks pesan, bentuk persis DTO, nama berkas, pemilihan antara satu atau dua kali ping, dan pembagian tugas pengerjaan.

## 9. Keputusan pemilik (2026-12-06)

Disetujui pemilik produk pada 2026-12-06 (ditanyakan langsung oleh sesi ini):

30. **Menambah, bukan mengganti.** Alamat lain di adapter tidak disentuh; hanya alamat bundel yang ditambah atau dibetulkan awalannya. Dasar: komputer pemilik punya enam alamat statis di satu adapter kabel.
31. **UAC hanya setelah tombol.** Pemeriksaan otomatis; perubahan hanya setelah operator menekan "Perbaiki jaringan".
32. **Inject ditahan sampai jaringan sesuai** (tunggal, Auto Inject, Multi), memakai penahan yang sama dengan kunci unduhan bundel.
33. **Pintasan "Lanjut tanpa pemeriksaan" hanya untuk keadaan `unavailable`** (pemeriksaan tidak dapat dijalankan, mis. PowerShell diblokir kebijakan), dengan dialog konfirmasi, hanya di memori sampai aplikasi ditutup, dan tidak pernah untuk ketidakcocokan yang diketahui (§5.5). Dasar: gerbang tanpa jalan keluar dapat mengunci seluruh operator di komputer yang kebijakannya memblokir PowerShell.
34. **Adapter ber-DHCP: matikan DHCP dengan konfirmasi, sebagai syarat memakai Country Lock** (diminta pemilik 2026-12-06, menggantikan rekomendasi perancang "hanya pesan"). Dialog konfirmasi menjelaskan akibatnya sebelum UAC; tidak pernah pada adapter pembawa internet; DHCP dinyalakan kembali bila penambahan alamat gagal. Mengubah N1 (§2) dan §5.1 butir 7a, 8.
35. **"Pembawa internet" = punya rute default yang gateway-nya BUKAN `router.ip` bundel.** Disetujui pemilik 2026-12-06. Dasar: router Country Lock yang memberi DHCP lengkap dengan gateway akan membuat Ethernet-nya dianggap pembawa internet bila cukup "ada rute default", sehingga mematikan DHCP (keputusan 34) tidak pernah tersedia di kasus yang justru dituju. Berlaku di pemilihan adapter (§5.1), verdict `dhcp` (7a), dan pemeriksaan ulang di dalam skrip admin (§5.2): skrip menerima `routerIp` bundel yang tervalidasi dan hanya menolak bila ada rute default dengan gateway lain.
36. **Konfirmasi terikat ke adapter dan alamat, bukan hanya jenis tindakan.** Disetujui pemilik 2026-12-06 (usulan reviewer). `apply` membawa `{ fix, adapterMac, computerIp }`; proses utama menolak `stale` tanpa UAC bila salah satunya berbeda dari keadaan segar, dan dialog menutup otomatis bila ada yang berubah. Mengubah bentuk `apply(fix)` di §5.4.
37. **Konfirmasi juga terikat ke `prefixLength`.** Disetujui pemilik 2026-12-06 (usulan reviewer). Alasan: dialog menyebut alamat beserta panjang awalannya (mis. /24); bila bundel berganti ke /16 dengan IP sama selagi dialog terbuka, yang terpasang akan berbeda dari yang dibaca operator. `apply` kini membawa `{ fix, adapterMac, computerIp, prefixLength }`, proses utama menolak `stale` bila `prefixLength` berbeda dari bundel segar, dan dialog menutup otomatis bila berubah. Melengkapi butir 36.

**Pilihan perancang yang menunggu konfirmasi pemilik:** (a) gagal-tertutup bila pemeriksaan tak dapat dijalankan (§5.1 butir 10, §7); (b) penegakan tambahan di proses utama untuk inject tunggal (§5.5); (c) `excludeIp` opsional-diabaikan di skema jembatan demi UI lama (§5.7); (d) pemeriksaan berkala tiap 60 detik (§5.3); (e) pilihan adapter tersimpan sebagai MAC (§5.1); (f) keadaan `checking` menahan inject sampai pembacaan pertama selesai (§5.1 butir 2); (g) alamat bundel yang sudah dipegang adapter lain yang Up = `conflict` (§5.1 butir 7); (h) adapter berstatus selain Up/Disconnected = `adapter-off` (§5.1 butir 6); (i) `fix-prefix` diubah di tempat lewat `Set-NetIPAddress`, tanpa hapus-lalu-tambah (§5.2); (j) DHCP tidak dimatikan pada adapter pembawa rute default, dan DHCP dinyalakan kembali bila penambahan alamat gagal (§5.1 butir 7a, §5.2); (k) status DHCP yang tidak terbaca dianggap mati (§5.1 butir 7a).