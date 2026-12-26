# Country Lock desktop, fase 5b (langkah 4): penanda penuh, rotasi kredensial, gerbang inject

Tanggal: 2026-12-10. Langkah 4 dari 4, langkah TERAKHIR paket kerja fase 5b/5c (lihat `2026-12-10-country-lock-router-desired-state-design.md` §0). Menutup lingkaran: fase 1-4 membangun inject perangkat, fase 5a menambah pembacaan kesehatan router hanya-baca, langkah 1-3 (fase 5b/5c) menambah sinkron konfigurasi penuh — langkah ini membuat INJECT bergantung pada semua itu, dan menambah rotasi sandi router sebagai pemeliharaan latar.

## 1. Maksud

Tiga bagian independen tapi saling terkait, disatukan satu langkah sesuai kesepakatan paket kerja:
- **Penanda penuh**: `qc-state` di router (sudah bisa DIBACA sejak fase 5a, `marker.ts`) akhirnya DITULIS, persis setelah penerapan penuh (langkah 3) sukses — supaya penanda itu jujur mencerminkan keadaan nyata, bukan klaim kosong.
- **Rotasi kredensial**: sandi admin router (`router.password` di bundel) adalah rahasia berumur panjang yang beredar di banyak laptop operator; langkah ini membuat desktop otomatis menerapkan sandi BARU dari bundel ke router fisik begitu admin menggantinya di server, dengan cara yang tak bisa mengunci diri sendiri.
- **Gerbang inject**: inject device TIDAK BOLEH jalan lewat router yang diketahui belum sinkron dengan konfigurasi terbaru.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Setelah `applyPlan` (langkah 3) selesai TANPA sisa (`remaining: []`), tulis objek skrip `qc-state` di router: `{v:1, bundle, routerHash, mode, at}` — `routerHash` memakai fungsi `computeHashes`/`routerHash` yang SUDAH ADA di `bundle-service.ts` (lihat K3: sudah mencakup `router.password` di-hash SEKALI DULU jadi `credentials` sebelum masuk hash luar, pola yang ada sejak sebelum langkah ini, BUKAN pola baru — langkah 1 hanya memperluasnya untuk turut mencakup `routerDesired`+`nat`), `mode` dibaca ULANG dari keanggotaan bridge-port AKTUAL saat itu (bukan disimpan sebagai niat — konsisten dengan "router sumber kebenaran" yang sudah dipakai di langkah 1-3 dan §5.7 spek induk).
- G2. Rotasi sandi OTOMATIS, DI LATAR, tanpa dialog operator (beda dari langkah 3 yang WAJIB ditinjau manual — sandi adalah satu field mekanis, bukan perubahan topologi luas): bila sandi di bundel aktif berbeda dari sandi yang terakhir berhasil dipakai, desktop mencoba menerapkannya ke router memakai sandi LAMA yang masih tersimpan lokal, lalu memverifikasi dengan mencoba sandi BARU.
- G3. Urutan rotasi anti-kunci-diri (lihat §5.2): sandi LAMA yang masih terbukti bekerja TIDAK PERNAH dibuang dari penyimpanan lokal sebelum sandi BARU terbukti bekerja.
- G4. Inject device (tunggal maupun Multi) diblokir bila penanda `qc-state` (dibaca lewat siklus probe yang sudah ada, MURAH, tanpa baca inventaris berat langkah 2) menunjukkan `out-of-sync`/`none`/`unreadable` — pesan jelas + jalan pintas membuka dialog sinkron langkah 3.
- G5. Kegagalan rotasi (G2) tampil jelas di kartu status router yang sudah ada (bukan disembunyikan diam-diam) — supaya operator tahu ada yang perlu perhatian SEBELUM sandi lama berhenti bekerja karena sebab lain (reset pabrik, ganti manual).

**Bukan-tujuan**
- N1. Menulis penanda untuk perubahan SEBAGIAN (langkah 3 berhenti di tengah) — penanda hanya ditulis saat `remaining: []` (G1); separuh jadi = penanda TETAP seperti sebelumnya (`out-of-sync` atau apa pun keadaannya).
- N2. Dialog/persetujuan operator untuk rotasi sandi (G2) — otomatis di latar.
- N3. Mengubah mekanisme pre-inject yang SUDAH ADA/direncanakan di §5.7 spek induk (pemeriksaan port+MAC) — gerbang baru (G4) MENAMBAH satu pemeriksaan lagi, bukan mengganti yang sudah ada.

**Anti-tujuan**
- A1. Rotasi sandi gagal separuh jalan dan MENGUNCI operator dari router (tak ada sandi yang valid lagi) — risiko paling serius di seluruh langkah 4.
- A2. Gerbang inject (G4) memblokir karena item `extra-unknown` (konfigurasi tak dikenal yang bukan bagian Country Lock) — itu bukan drift yang relevan, HANYA drift AKTIF (`missing`/`differs`/`extra-discard`) yang boleh memblokir.

## 3. Keadaan nyata

- `countrylock/src/router/marker.ts`: `MARKER_SCRIPT_NAME = 'qc-state'`, `parseMarker`/`markerState` SUDAH ADA (baca saja). `RouterMarker.routerHash` dibandingkan dengan "hash bundel aktif" (`markerState(marker, bundleRouterHash)`) — fungsi ini TAK BERUBAH; langkah ini menyediakan NILAI `bundleRouterHash` yang benar (mencakup `routerDesired`+`nat` baru) dan akhirnya MENULIS objek skrip itu di router (belum ada penulisnya sampai langkah ini).
- `desktop/src/main/router/service.ts`: siklus probe 60 detik sudah membaca `marker` tiap kali (lewat `probeRouter`) dan punya hook `bundleChanged()` yang membatalkan+memeriksa ulang saat bundel aktif berganti — TITIK YANG SAMA dipakai untuk memicu cek rotasi sandi (§5.2), tanpa menambah permintaan REST baru di siklus ini.
- "Login Bearer desktop" (CLAUDE.md) sudah punya pola persis untuk rahasia tak-boleh-bocor: `safeStorage` (`auth/token-store.ts`), token TIDAK PERNAH sampai ke renderer/log/galat. Pola yang SAMA dipakai untuk menyimpan sandi router lokal (§5.2) — bukan pola baru.
- `inject-plan.ts`/`use-country-lock.ts`: sudah ada pola "pemblokir inject" (`injectBlocker` untuk draft penuh/belum termuat/rusak, CLAUDE.md bagian "Catat Serial Number bersama") — gerbang baru (G4) MENGIKUTI pola yang sama (fungsi murni `hasActionableDrift`/alasan blokir + tombol pintas), bukan mekanisme baru dari nol.

## 4. Pendekatan

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Kapan menulis penanda | HANYA setelah `applyPlan` sukses TOTAL (G1, N1) | Menulis penanda "sebagian" dengan field tambahan (mis. daftar yang belum selesai): menambah kerumitan penguraian penanda untuk manfaat kecil — diff langkah 2 SENDIRI sudah bisa menunjukkan status sebagian tiap saat, tak perlu diduplikasi ke penanda |
| `routerHash` mencakup sandi? | SUDAH, lewat `credentials` yang di-hash sekali dulu (K3 — bukan pilihan langkah ini, hanya ditegaskan ulang karena sempat salah dicatat di draf awal dokumen ini) | Mengecualikan sandi dari hash: akan BERBEDA dari `routerHash` yang sudah dipakai bundel sejak sebelum paket kerja ini (`computeHashes`, `bundle-service.ts`) — mengubahnya berarti memecah kompatibilitas penanda dengan bundel lama tanpa alasan kuat |
| Trigger cek rotasi | Numpang di siklus probe 60 detik yang sudah ada + saat `bundleChanged()` (G2) | Polling terpisah: menambah permintaan REST baru tanpa manfaat — sandi hanya berubah saat admin mengganti bundel, yang SUDAH memicu `bundleChanged()` |
| Gerbang inject baca apa | Penanda (`markerState`, murah, dari siklus yang sudah berjalan) | Diff penuh langkah 2 (7 permintaan REST) tiap mau inject: memperlambat kerja operator yang inject banyak perangkat berurutan — alasan K1 langkah 2 berlaku lagi di sini |

## 5. Rancangan

### 5.1 Penanda penuh (`desktop/src/main/router/apply-client.ts`, diperluas dari langkah 3)

```ts
export async function writeMarker(
  options: ProbeRouterOptions,
  marker: { bundle: number; routerHash: string; mode: string },
  now: () => string, // ISO UTC, disuntik untuk tes
): Promise<{ ok: true } | { ok: false; outcome: Outcome }>;
```

- Dipanggil TEPAT setelah `applyPlan` mengembalikan `remaining: []` (desktop, bukan di dalam `applyPlan` sendiri — supaya `apply-plan.ts`/`apply-client.ts` tetap murni fokus pada objek konfigurasi, penanda urusan terpisah).
- `mode` dibaca lewat satu `GET /interface/bridge/port` ringan (satu objek, bukan 7 seperti langkah 2) lalu dicocokkan ke nama bridge yang mana di `ClProfile.modes.*.interfaceBridge` cocok dengan bridge pemegang port AKTIF saat itu — **[Builder]**: bila tak ada satu pun bridge aktif yang cocok (mis. router baru selesai disinkronkan tapi belum ada port dipindah ke bridge Country Lock sama sekali), tulis `mode: ''` (string kosong) sebagai "belum ditentukan", JANGAN gagal menulis penanda karenanya — penanda struktural (G1) tak boleh gagal hanya karena rotasi port (fase 6, belum ada) belum pernah dijalankan.
- Perluasan `routerHash` (fungsi `computeHashes` di `server/src/modules/countrylock/bundle-service.ts`, BUKAN `canonicalHashInput` langsung — `credentials` dihitung dulu dari `JSON.stringify({ip,username,password,interfaceBridge})` lalu di-hash, hasilnya yang masuk `canonicalHashInput(routerFiles, credentials)`) untuk turut menghitung `routerDesired`+`nat` langkah 1 SUDAH dikerjakan sebagai bagian langkah 1 (lihat Task 3 rencana implementasi langkah 1), bukan menunggu langkah ini — penanda di langkah 4 ini TINGGAL MEMAKAI `routerHash` yang sudah benar.

### 5.2 Rotasi kredensial (`desktop/src/main/router/credential-rotation.ts`, baru)

Keadaan lokal (`router-credential-store.ts`, baru, pola PERSIS `auth/token-store.ts`: `safeStorage`, tanpa enkripsi = HANYA MEMORI (bukan "fitur nonaktif" seperti ditulis sebelumnya di baris ini — diperbaiki 2026-12-13, kesalahan kata spek, kode sudah benar sejak awal mengikuti pola `token-store.ts` yang sebenarnya), TAK PERNAH sampai ke renderer/log/galat): `{ [routerIdentity]: { password: string; at: string } }` — "sandi terakhir TERBUKTI bekerja", dikunci identitas router.

**Catatan (2026-12-13, disetujui pemilik produk lewat gerbang persetujuan plan sebelum eksekusi, didokumentasikan di sini karena review akhir menemukan spek belum diperbarui): identitas router di atas dikunci `bundle.routerIp`, BUKAN "MAC/serial dari `RouterFacts`" seperti tertulis semula.** Alasan: `routerHash` (yang mencakup sandi) berubah JUSTRU saat sandi berganti — mengunci cache dengan sesuatu yang berasal dari hash yang sama akan membuat kunci cache itu sendiri jadi tak terjangkau tepat pada saat dibutuhkan. `routerIp` stabil terlepas dari sandi. Risiko diterima: dua router fisik berbeda yang kebetulan berbagi IP yang sama (jaringan berbeda, waktu berbeda) berbagi satu entri cache; dinilai dapat diterima, tak diubah.

Urutan (G2, G3; A1 adalah risiko yang dijaga urutan ini):

1. Probe dengan sandi BUNDEL AKTIF. Sukses → sandi di cache diperbarui ke sandi ini bila beda (router SUDAH sinkron, tak ada yang perlu dilakukan) → SELESAI, tak ada rotasi.
2. Gagal `auth-failed` DAN cache punya sandi lama untuk identitas router ini → coba probe dengan sandi CACHE. Gagal juga → BERHENTI, lapor "kredensial tak dikenal" (G5) — JANGAN mencoba menebak sandi lain apa pun.
3. Probe dengan sandi cache sukses → kirim SATU panggilan REST `/user/set` (autentikasi pakai sandi CACHE yang masih terbukti bekerja) mengganti sandi jadi sandi BUNDEL AKTIF.
4. Panggilan REST (langkah 3) gagal → BERHENTI, cache TAK DIUBAH (sandi lama masih tersimpan, masih bisa dipakai lain kali) — lapor "rotasi gagal, akan dicoba lagi" (G5).
5. Panggilan REST (langkah 3) sukses → VERIFIKASI SEKETIKA dengan probe memakai sandi BUNDEL AKTIF. Gagal verifikasi → **[Builder, kondisi paling genting]**: router MUNGKIN sudah berganti sandi (REST bilang sukses) tapi verifikasi gagal karena sebab lain (jaringan, timing) — JANGAN membuang sandi cache lama (masih satu-satunya yang terbukti bekerja secara historis); lapor "rotasi tak terverifikasi, perlu pengecekan manual" (G5) dengan jelas, BUKAN "gagal" biasa (beda tingkat urgensi: di sini sandi LAMA sendiri belum tentu masih berlaku, karena REST sempat bilang sukses).
6. Verifikasi (langkah 5) sukses → cache diperbarui ke sandi BUNDEL AKTIF sebagai sandi "terbukti bekerja" yang baru. SELESAI.

Dipicu: saat `bundleChanged()` (sudah ada di `router-service.ts`) DAN numpang pada setiap probe reguler yang kebetulan gagal `auth-failed` (langkah 1 di atas SAMA dengan probe reguler yang sudah terjadi tiap 60 detik — tidak ada permintaan REST tambahan untuk DETEKSI; permintaan tambahan HANYA terjadi saat rotasi benar-benar dijalankan, yang jarang).

**Catatan (2026-12-13, putaran perbaikan review akhir whole-branch; menggantikan paragraf "Dipicu" di atas pada bagian yang bertentangan):** implementasi awal (sebelum putaran ini) ternyata mengulang langkah 1 sebagai probe TERSENDIRI di dalam `attemptCredentialRotation`, bukan menumpang hasil probe reguler yang SUDAH gagal — bertentangan dengan kalimat "tidak ada permintaan REST tambahan untuk DETEKSI" di atas. Diperbaiki: `attemptCredentialRotation` kini menerima hasil probe reguler yang sudah gagal dari pemanggil (`service.ts`), tak mencoba sendiri dari nol untuk langkah 1. Tiga keputusan TAMBAHAN disetujui pemilik produk (2026-12-13) menyusul temuan review akhir:
- **Backoff percobaan rotasi**: rotasi tak dicoba lagi < 5 menit (nilai eksak = keputusan controller, pemilik hanya menyetujui "tambahkan backoff") sejak percobaan terakhir GAGAL (`unknown-credentials`/`rotation-failed`/`unverified`), dikunci `routerIp` sama dengan cache di atas, direset seketika oleh bundel berganti atau probe reguler sukses, dan dilewati SEKALI oleh pemanggilan manual "Periksa lagi" (niat operator eksplisit). Alasan: percobaan tanpa henti setiap 60 detik berisiko memicu blokir brute-force router terhadap IP operator sendiri (dekat anti-goal A1). Backoff TIDAK berlaku untuk probe reguler itu sendiri (tetap tiap 60 detik tanpa syarat) — rate residual SETELAH perbaikan ini: probe reguler tetap gagal login ~1x/60 detik selama kredensial salah (di luar scope, tak disentuh), ditambah paling banyak 1 percobaan rotasi tambahan per 5 menit — berkurang drastis dari ~3 percobaan/60 detik semula (sebelum penghapusan re-probe langkah 1 di atas), tapi TIDAK dihilangkan sepenuhnya; risiko residual ini diterima pemilik, bukan ditutup.
- **`lastRotation` sticky**: bila hasil TERSIMPAN saat ini `'unverified'` (kasus paling genting, langkah 5 di atas — sandi router MUNGKIN sudah berubah tapi aplikasi tak tahu), hasil rotasi BARU yang kurang serius (`'unknown-credentials'` atau `'rotation-failed'`) TIDAK menimpanya; hanya hasil definitif (`'rotated'`, `'unchanged'`, atau probe reguler sukses) yang membersihkannya. `'unknown-credentials'` dan `'rotation-failed'` tetap saling timpa bebas seperti sebelumnya (tanpa urutan baru di antara keduanya — pemilik hanya menyetujui satu aturan ini, bukan sistem tingkat/tier). Alasan: pesan `'unverified'` yang tertimpa pesan kurang serius dapat menyembunyikan peringatan yang justru lebih penting dari operator.
- **Perubahan USERNAME bundel tidak ditangani** (hanya sandi dikunci di cache): hasilnya aman (`'unknown-credentials'`, karena kombinasi username+sandi baru tak pernah cocok dengan kandidat yang dicoba), tapi sebelumnya tak terdokumentasi di sini. Dicatat: ini perilaku YANG DISENGAJA (tak pernah menebak lebih dari dua kandidat sandi yang sudah ditentukan urutan di atas), bukan bug.

### 5.3 Gerbang inject (`countrylock/src/inject-plan.ts`, diperluas)

```ts
/** true bila penanda menunjukkan drift AKTIF yang relevan (bukan unreachable/belum diperiksa — itu urusan verdict lain). */
export function blocksInjectForSync(marker: MarkerState): boolean {
  return marker === 'out-of-sync' || marker === 'none' || marker === 'unreadable';
}
```

- Dipasang di titik yang SAMA dengan pemblokir draft yang sudah ada (`injectBlocker` di `use-country-lock.ts`) — alasan blokir baru ditambah ke daftar alasan yang sudah ada, BUKAN mekanisme paralel.
- `markerState` SENDIRI (fungsi murni, sudah ada) tidak diubah — hanya DIPAKAI di titik baru ini. `blocksInjectForSync` sengaja bukan nama "bersih" seperti `RouterDiff.clean` langkah 2 (A2) — `extra-unknown` TAK PERNAH memengaruhi `MarkerState` sama sekali (penanda hanya tahu `routerHash` cocok atau tidak, konsep `extra-unknown` murni ada di `RouterDiff` langkah 2, tak pernah masuk hash) sehingga pemisahan ini otomatis benar tanpa perlu logika tambahan.
- Pesan blokir: "Router belum sinkron dengan konfigurasi terbaru" tanpa tombol sendiri. Sinkron hanya dibuka dari info Router di bilah status, yang berwarna peringatan dan bertuliskan "belum sinkron" (keputusan pemilik produk 2026-12-23, menggantikan tombol "Buka sinkron router" di samping Inject: satu tempat saja untuk sinkron router).
- **[Builder]**: pastikan gerbang ini berlaku UNTUK KEDUA Mode Tunggal dan Multi (G4 tak menyebut salah satu) dan ditempatkan SETELAH pemeriksaan pre-inject lain yang sudah ada/direncanakan (N3) — bukan menggantikannya.

**Catatan (2026-12-13, disetujui pemilik produk; temuan Critical review akhir whole-branch, menutup jalan buntu yang tak terlihat spek semula):** tanpa jalan keluar, gerbang di atas dapat mengunci Inject PERMANEN setelah rotasi §5.2 sukses, atau pada router mana pun yang konfigurasinya sudah cocok dengan bundel sejak sebelum langkah ini ada (termasuk router yang disiapkan manual, atau yang penandanya ditulis versi aplikasi lama) — karena tombol Terapkan di dialog langkah 3 nonaktif saat `RouterDiff` kosong, sehingga penanda tak pernah dapat ditulis ulang lewat jalur manual itu. **Keputusan: otomatis, diam-diam.** Pengecekan latar (`service.ts`, siklus 60 detik) menulis ulang penanda SENDIRI (langsung lewat `writeMarker`, TANPA cadangan dan TANPA melalui dialog/`routerSyncBackupAndApply`) begitu menemukan: probe reguler sukses DAN `MarkerState` saat ini memblokir (`none`/`out-of-sync`/`unreadable`, SEMUA TIGA, bukan hanya `out-of-sync`) DAN `RouterDiff` segar yang dibaca ulang `clean === true` (definisi "bersih" MEMASUKKAN `extra-unknown` sebagai TIDAK bersih — lebih ketat daripada sekadar "tombol Terapkan nonaktif") DAN bundel tak berganti di tengah pengecekan DAN tak ada apply manual yang sedang berjalan. Berlaku sesuai §5.8 butir 4 ("Setiap sinkron yang akan MENGUBAH router memerlukan persetujuan operator... Tanpa perubahan, tak ada dialog") — tak ada konfigurasi FUNGSIONAL yang berubah di jalur ini, hanya metadata penanda disamakan dengan kenyataan yang sudah diverifikasi. Dibatasi backoff yang sama dengan §5.2 (5 menit, kunci `routerIp`) agar tak membaca inventaris 6-GET tiap 60 detik tanpa henti selama diff tetap kotor.

**Ditutup 2026-12-26:** aplikasi kini mengirim berkas router ke `/temp`, mencatatnya di `qc-files`, dan mensyaratkan berkas cocok sebelum penanda ditulis maupun dianggap cocok (spek induk §5.8 butir 6). Paragraf berikut tinggal sejarah.

**Celah yang DISENGAJA tetap dibiarkan (bukan ditutup di langkah ini):** `routerHash` yang dibandingkan `MarkerState` mencakup hash BERKAS router (`/temp/*`) dan konfigurasi (`routerDesired`/`nat`), tapi baik jalur manual (§5.8) maupun jalur otomatis di atas HANYA memverifikasi KONFIGURASI (`RouterDiff`) — isi berkas `/temp` tak pernah diverifikasi ulang byte-demi-byte lewat REST/SFTP sebelum penanda ditulis (dikoreksi 2026-12-26: aplikasi belum punya langkah salin berkas sama sekali; versi awal catatan ini keliru menyebut SFTP sudah berjalan. Berkas `/temp` disiapkan manual oleh admin). Ini celah yang SUDAH ADA sejak langkah 3 (bukan regresi baru langkah ini); dicatat di sini karena review akhir memintanya ditulis eksplisit, bukan terkubur di komentar kode.

## 6. Pengujian

- Murni: `blocksInjectForSync` (tabel kasus 4 `MarkerState`), penghitungan `mode` dari keanggotaan bridge-port (kasus tak ada yang cocok → `''`).
- `credential-rotation.test.ts`: tabel kasus 6 langkah §5.2 — SETIAP langkah gagal diuji TERPISAH, termasuk kasus genting langkah 5 (REST sukses, verifikasi gagal → cache TAK berubah, bukan "gagal" biasa).
- `router-credential-store.test.ts`: pola sama `token-store.test.ts` yang sudah ada (tanpa `safeStorage` = HANYA MEMORI, bukan fitur nonaktif dan bukan galat -- lihat perbaikan kata di §5.2, 2026-12-13).

## 7. Dampak pada dokumen lain

CLAUDE.md: bagian "Login Bearer desktop" dan bagian Country Lock bundel ditambah rujukan setelah kode nyata ada (rotasi kredensial, penanda penuh, gerbang inject). Spek induk §5.7: catatan bahwa penulisan penanda PERTAMA KALI terjadi di langkah ini (sebelumnya hanya dibaca). Fragmen changelog desktop.

## 8. Keputusan

K1. **Penanda hanya ditulis setelah penerapan TOTAL sukses, tak ada penanda "sebagian".** Disetujui pemilik produk (bagian paket kerja) — konsisten G1/N1.

K2. **Rotasi sandi otomatis di latar, tanpa dialog persetujuan** (beda dari langkah 3 yang wajib ditinjau manual). Disetujui pemilik produk — sandi adalah satu field mekanis bernilai tunggal, risikonya (A1) dijaga lewat URUTAN (§5.2), bukan lewat tinjauan manusia setiap kali.

K3. **KOREKSI 2026-12-10 (setelah membaca `bundle-service.ts` nyata saat menyusun rencana implementasi langkah 1): `routerHash` SUDAH mencakup `router.password` sejak sebelum paket kerja fase 5b/5c ini** (`computeHashes`: sandi di-hash SEKALI DULU menjadi `credentials` bersama `ip`/`username`/`interfaceBridge`, baru hasilnya masuk hash luar `routerHash` — tak pernah dalam bentuk asli). Keputusan "TIDAK mencakup sandi" yang tercatat semula di sini SALAH (dibuat tanpa membaca kode nyata) dan DIBATALKAN. Langkah 1 hanya memperluas `credentials` yang sudah ada untuk turut mencakup `routerDesired`+`nat`, mengikuti pola yang sudah berjalan — bukan membuat aturan baru.

K4. **Gerbang inject membaca penanda (murah), bukan diff penuh (mahal).** Disetujui pemilik produk — konsisten dengan K1 langkah 2 (baca berat hanya atas permintaan).

## 9. Diserahkan ke builder

Perluasan `canonicalHashInput` (§5.1, verifikasi definisi sekarang sebelum mengubah); bentuk persis REST `/user/set` RouterOS 7.22 (uji di router uji, bukan produksi — sama dengan peringatan langkah 3); penentuan `mode` dari bridge-port aktif saat tak ada yang cocok (§5.1); penempatan `blocksInjectForSync` relatif terhadap pemeriksaan pre-inject lain yang sudah ada (§5.3).

## 10. Setelah langkah ini

Paket kerja fase 5b/5c (langkah 1-4) SELESAI secara desain. Berikutnya: fase 6 (`2026-12-10-country-lock-router-fase-6-design.md`, sudah ditulis 2026-12-10 sebelum urutan fase ini diluruskan pemilik — rotasi interface Mode Tunggal, `ether1`/`ether2`/dst, "toggle bridge port"). Catatan di `2026-11-28-country-lock-sync-bundel-design.md` §5.7 yang menyebut fase 6 "mendahului fase 5b" sudah diperbarui: fase 6 berjalan SETELAH langkah 1-4.
