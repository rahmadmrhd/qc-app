# Country Lock desktop, fase 5b (langkah 3): dialog persetujuan, penerapan bertahap, cadangan

Tanggal: 2026-12-10. Langkah 3 dari 4 (lihat `2026-12-10-country-lock-router-desired-state-design.md` §0 untuk urutan penuh). Langkah PALING BERISIKO di seluruh paket kerja fase 5b/5c: langkah ini yang PERTAMA KALI MENULIS ke router jump sungguhan. Semua langkah sebelumnya (1 skema, 2 baca-selisih) murni membaca/menghitung.

## 1. Maksud

`RouterDiff` dari langkah 2 sudah tahu apa yang hilang/beda/dibuang di router. Langkah ini: (a) menampilkan diff itu ke operator di workbench desktop untuk DITINJAU dan DISETUJUI, (b) menyusun rencana penerapan yang urut sesuai ketergantungan objek RouterOS, (c) mengeksekusinya SATU PER SATU dengan verifikasi tiap langkah, dan (d) menyimpan cadangan lokal keadaan SEBELUM menulis apa pun, supaya ada jejak untuk dipulihkan manual bila sesuatu rusak.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan**
- G1. Dialog di workbench desktop (bukan admin web — lihat §3) yang menampilkan `RouterDiff`: item `missing`/`differs` (akan ditambah/diubah), `extra-discard` (akan dihapus), dan `extra-unknown` (INFORMASI SAJA, tak bisa dicentang, tak pernah disentuh — sesuai K2 langkah 2).
- G2. Fungsi murni `buildApplyPlan(diff): ApplyStep[]` yang mengurutkan aksi sesuai ketergantungan RouterOS: TAMBAH/UBAH urut bridge → IP Address → IP Pool → DHCP Server → DHCP Network → NAT; HAPUS urut KEBALIKANNYA (NAT → DHCP Network → DHCP Server → IP Pool → IP Address → bridge) supaya objek yang masih dirujuk tak dihapus lebih dulu. **"IP Pool" di urutan ini BUKAN `ApplyObjectType` tersendiri** (lihat K4, §8) — pool ikut SATU `ApplyStep` jenis `dhcpServer` sebagai sub-operasi yang dieksekusi SEBELUM PATCH DHCP Server-nya sendiri (persis urutan ketergantungan RouterOS: pool harus ada dulu sebelum `address-pool=` boleh menunjuknya), bukan `ApplyStep` terpisah.
- G3. Eksekusi satu-per-satu: tiap `ApplyStep` dieksekusi lewat REST, lalu diverifikasi dengan pembacaan ulang OBJEK ITU SAJA (ringan, bukan baca ulang seluruh inventaris). Gagal (REST galat ATAU verifikasi tak cocok) = BERHENTI SEKETIKA, tak lanjut ke langkah berikutnya.
- G4. Cadangan lokal: sebelum langkah pertama dieksekusi, inventaris AKTUAL (hasil baca langkah 2) disimpan sebagai berkas JSON bertanggal di `userData` (bukan di router, bukan di server) — referensi manual bila operator perlu memulihkan sendiri lewat WinBox/terminal.
- G5. Diterapkan ULANG setiap kali: tanpa file jurnal transaksi terpisah untuk pulih dari crash — Diff dari langkah 2 SENDIRI adalah sumber kebenaran tentang apa yang masih tersisa (router adalah sumber kebenaran, sesuai §5.7 spek induk); menutup aplikasi di tengah penerapan = buka dialog lagi nanti, diff terhitung ulang, lanjutkan dari situ (setiap `ApplyStep` idempoten: memeriksa keadaan aktual SEBELUM menulis, jadi mengulang langkah yang sudah berhasil tak merusak apa pun).

**Bukan-tujuan**
- N1. Pembalikan otomatis (rollback) bila sesuatu gagal di tengah jalan — cadangan (G4) hanya referensi MANUAL, bukan tombol "Pulihkan". Lihat §4 kenapa ini ditolak.
- N2. Menyentuh objek `extra-unknown` dengan cara apa pun.
- N3. Menu "Jalankan sekarang" tanpa tinjauan diff dulu — SELALU lewat dialog tinjau (G1) dulu.

**Anti-tujuan**
- A1. Operator menekan "Terapkan" tanpa benar-benar melihat daftar perubahan (dialog ringkasan satu baris "12 perubahan, lanjutkan?" tanpa rincian) — mengingat ini menulis konfigurasi jaringan produksi.
- A2. Penerapan berhenti di tengah TANPA pesan jelas item mana yang terakhir berhasil dan mana yang belum — operator harus tahu persis di mana ia berhenti tanpa perlu membaca log mentah.

## 3. Keadaan nyata dan penempatan

- UI ini di **workbench desktop operator** (`web/src/modules/countrylock/components/`, dipakai jendela Electron Country Lock DAN pratinjau web), BUKAN di `countrylock-admin` (panel web server, tempat admin kantor menyunting `routerDesired`/`nat` dari langkah 1) — alasan: hanya desktop operator yang punya jalur jaringan ke router jump fisik (REST client langkah 2 jalan di proses utama Electron, bukan di server).
- Mengikuti pola jembatan yang sudah ada (`countrylock/src/bridge-channels.ts`, `bridge-contract.ts`): kanal baru `bridge.routerSync.{readDiff,backup,apply,onProgress}` dengan argumen divalidasi zod seperti kanal lain.
- Mengikuti pola dialog tiga fase yang SUDAH ADA di web app untuk operasi batch berisiko (`bulk-export-dialog.tsx` pada ekspor QR massal, CLAUDE.md bagian QR Manual Book): Tinjau → Berjalan → Selesai, tak dapat ditutup selama fase Berjalan.

## 4. Pendekatan

| Pilihan | Diambil | Ditolak |
|---|---|---|
| Pemulihan dari gagal-di-tengah | Tanpa jurnal, diff langkah 2 dihitung ulang tiap buka dialog (G5) | Jurnal transaksi persisten: RouterOS REST tak punya transaksi sungguhan, jadi jurnal hanya mencatat NIAT, bukan kebenaran — diff yang dihitung ulang dari router ITU SENDIRI lebih jujur dan lebih sederhana |
| Rollback otomatis saat gagal | Tidak ada (N1); cadangan hanya referensi manual | Rollback otomatis: menulis ulang konfigurasi yang SEBAGIAN sudah berubah bisa memperparah keadaan tanpa pengawasan manusia — untuk alat admin sekali pakai begini, berhenti dan lapor jelas (G3) lebih aman daripada "memperbaiki sendiri" |
| Urutan tambah/hapus | Tambah ikut urutan ketergantungan RouterOS, hapus kebalikannya (G2) | Satu urutan tetap untuk keduanya: bisa menghapus objek yang masih dirujuk objek lain sebelum penggantinya siap |
| Update objek yang `differs` | PATCH field yang beda saja | Hapus lalu buat ulang: DHCP Server yang dihapus sesaat sebelum dibuat ulang berarti klien yang sedang minta IP di jendela itu gagal — PATCH tak punya jendela kosong |

## 5. Rancangan

### 5.1 Rencana penerapan (`countrylock/src/router/apply-plan.ts`, murni)

```ts
export type ApplyOp = 'add' | 'update' | 'remove';
export type ApplyObjectType = 'bridge' | 'address' | 'dhcpServer' | 'dhcpNetwork' | 'nat';

export interface ApplyStep {
  op: ApplyOp;
  type: ApplyObjectType;
  key: string; // sama dengan `DiffItem.key` langkah 2
  payload: Record<string, string>; // field RouterOS APA ADANYA untuk PUT/PATCH; kosong untuk `remove`
  /**
   * HANYA untuk `type: 'dhcpServer'` dan `op` ADA/UBAH (K4, §8): pool yang harus dipastikan ADA dengan rentang ini
   * SEBELUM `payload` (yang `address-pool`-nya sudah menunjuk ke `pool.name` yang SAMA) ditulis. `pool.name`
   * dihitung MURNI oleh `buildApplyPlan` sendiri -- reuse `diffItem.actual.poolName` bila ada (langkah 2,
   * `DhcpServerDiffFields`; pool yang SUDAH ADA di router, PATCH rentangnya saja, nama tak berubah), atau sintesis
   * nama baru dengan konvensi tetap bila `actual.poolName` null (DHCP Server belum ada di router sama sekali) --
   * konvensi persis **[Builder]**, lihat §9.
   */
  pool?: { name: string; ranges: string };
}

/** Urutan TETAP: tambah/ubah mengikuti ketergantungan, hapus kebalikannya (G2). */
export function buildApplyPlan(diff: RouterDiff): ApplyStep[];
```

- Hanya item `missing` (→ `add`), `differs` (→ `update`), dan `extra-discard` (→ `remove`) masuk rencana; `matches` dan `extra-unknown` TIDAK PERNAH masuk (N2, G2).
- NAT per profil (langkah 1, `ClProfile.nat`) DIGABUNG dari SEMUA profil (bukan hanya Merk yang modenya sedang aktif) — NAT bersifat struktural/selalu ada di router nyata (lihat `.rsc` asli: NAT Ubiquiti ada walau mode Mikrotik sedang aktif), hanya relevan secara fungsional saat lalu lintas lewat bridge-nya. Ini menegaskan ulang pilihan K1 langkah 1.
- `remove` pada `type: 'dhcpServer'` (`extra-discard`) TIDAK menyentuh `pool` — pool yang ditinggalkan oleh DHCP Server yang dihapus muncul sebagai `extra-unknown` pada pembacaan BERIKUTNYA (G5: diff dihitung ulang, bukan dihapus otomatis, konsisten N2/A1) dan ditinggalkan untuk operator bersihkan manual bila memang tak dipakai lagi.
- **Catatan 2026-12-11 (K5 langkah 2, ditemukan sebelum ada kode langkah 2/3 ditulis):** `RouterDiff` (langkah 2) sekarang punya bagian `orphanPools: DiffItem<{name, ranges}>[]` (pool di `/ip/pool` yang tak dirujuk `dhcpServers` mana pun, termasuk `pool1`/`dhcp_pool3` §3 langkah 1) — berbeda dari baris di atas (pool yang DULU dirujuk tapi DHCP Server pemakainya baru dihapus), `orphanPools` adalah pool yang SUDAH yatim SAAT DIBACA, bisa `extra-discard` (nama di `DISCARD_NAMES`) atau `extra-unknown`. **[Builder langkah 3]**: putuskan apakah `buildApplyPlan` ikut menghapus `orphanPools` berkind `extra-discard` secara otomatis (butuh `ApplyObjectType` baru, mis. `'pool'`, HANYA untuk `remove`, bukan `add`/`update` — pool yang DIPAKAI DHCP Server tetap lewat `step.pool` di atas, tak berubah) atau sengaja dibiarkan manual untuk paket kerja ini (konsisten baris di atas); bila diputuskan otomatis, `remove` HANYA untuk `extra-discard` (konsisten K2: `extra-unknown` tak pernah dihapus otomatis).
- **Risiko ditemukan review akhir langkah 2 (2026-12-11, Minor #4, DIBIARKAN untuk langkah ini -- lihat alasan): `mapDhcpServers` (`inventory-client.ts`) MELEWATI (skip) entri DHCP Server yang RouterOS kembalikan tanpa salah satu field wajib (pola validasi longgar yang sama dipakai SEMUA 6 pembaca REST langkah 2, lihat Global Constraints rencana langkah 2). Bila RouterOS suatu saat tak menyertakan satu field pada SATU entri DHCP Server (mis. `lease-time` hilang), server itu hilang dari `RouterInventory.dhcpServers`, dan pool yang dipakainya ikut terbaca sebagai `orphanPools` (`extra-discard`/`extra-unknown`) walau SUNGGUH masih dipakai.** **[Builder langkah 3]**: bila memutuskan `buildApplyPlan` otomatis menghapus `orphanPools extra-discard` (butir di atas), PERTIMBANGKAN risiko ini sebelum menjalankan penghapusan di router produksi -- kemungkinan rendah di RouterOS v7 (field DHCP Server jarang hilang), tapi konsekuensinya menghapus pool yang masih dipakai. Tidak diperbaiki di langkah 2 karena mengubah perilaku validasi longgar yang sudah disetujui untuk SEMUA pembaca, bukan cuma DHCP Server -- di luar cakupan langkah 2 yang murni baca+hitung tanpa menulis.

### 5.2 Eksekusi (`desktop/src/main/router/apply-client.ts`, baru)

```ts
export async function applyStep(options: ProbeRouterOptions, step: ApplyStep): Promise<
  { ok: true } | { ok: false; outcome: Outcome; atStep: ApplyStep }
>;

export async function applyPlan(
  options: ProbeRouterOptions,
  plan: ApplyStep[],
  onProgress: (done: ApplyStep[], remaining: ApplyStep[]) => void,
): Promise<{ completed: ApplyStep[]; failedAt: ApplyStep | null; remaining: ApplyStep[] }>;
```

- `applyStep`: REST `PUT`/`PATCH .id`/`DELETE .id` sesuai `op` (jalur sama dengan langkah 2, `inventory-client.ts`'s jalur dasar), lalu `GET` objek itu SAJA untuk verifikasi (bukan baca ulang seluruh inventaris — ringan, G3). **[Builder]**: pemetaan `op`→metode HTTP dan bentuk badan PUT/PATCH persis per jenis objek perlu diverifikasi terhadap dokumentasi REST RouterOS 7.22 resmi (tidak diverifikasi di sini — langkah 2 juga baru GET, belum pernah menulis; risiko terbesar paket kerja ini ada di sini).
- Saat `step.pool` terisi (K4, §8): `applyStep` menulis pool LEBIH DULU (`PUT`/`PATCH .id /ip/pool` memakai `step.pool.name`+`step.pool.ranges`, dibaca-ulang untuk verifikasi seperti objek lain), BARU KEMUDIAN menulis `payload` DHCP Server-nya sendiri — kedua tulisan ini DIANGGAP SATU `ApplyStep` untuk tujuan `onProgress`/`completed`/`failedAt` (G3, A2): pool gagal ditulis = seluruh langkah gagal di titik itu, DHCP Server-nya tidak ikut ditulis.
- `applyPlan`: berjalan berurutan (BUKAN paralel — urutan ketergantungan G2 wajib dihormati), berhenti pada kegagalan pertama (G3), memanggil `onProgress` setelah TIAP langkah (sukses maupun sebelum berhenti) supaya UI selalu tahu posisi pasti (A2).
- Tanpa retry otomatis di sini: kegagalan jaringan sesaat SAMA dengan kegagalan lain — operator melihat pesan jelas dan bisa menekan "Coba lagi" dari dialog (yang akan menghitung ulang diff dulu, G5, bukan melanjutkan dari rencana lama yang mungkin sudah usang).

### 5.3 Cadangan (`desktop/src/main/router/router-backup.ts`, baru)

- SEBELUM `applyPlan` dipanggil: tulis `userData/router-backups/<identitas router>/<ISO timestamp>.json` berisi `RouterInventory` AKTUAL (hasil baca langkah 2, sebelum diubah) + `diff` yang disetujui + metadata (`at`, `operator` dari sesi Bearer). `<identitas router>` = pola yang sama dengan kandidat interface fase 6 (dikunci MAC/serial router, bukan nomor bundel — §5.7 spek induk, "disimpan LOKAL, dikunci ke identitas router").
- Ini BUKAN cadangan konfigurasi PENUH router (firewall, routing, VLAN semua tak tersentuh fitur ini, jadi tak perlu dicadangkan fitur ini) — hanya objek yang BISA disentuh `applyPlan` (bridge/IP/DHCP/NAT). **[Builder, opsional]**: bila REST RouterOS punya cara mudah memicu `/system backup save` biner penuh, pertimbangkan memicunya juga sebagai cadangan tambahan best-effort (gagal memicu = tak menghentikan alur, hanya dicatat); tidak wajib untuk langkah ini.
- Tidak ada fitur baca-balik/pulihkan dari berkas ini di aplikasi (N1) — operator yang baca manual dan menata ulang lewat WinBox/terminal bila diperlukan.

### 5.4 Dialog (`web/src/modules/countrylock/components/router-sync-dialog.tsx`, baru)

Tiga fase (pola `bulk-export-dialog.tsx`, §3):
1. **Tinjau**: daftar `missing`+`differs`+`extra-discard` (akan disentuh, dikelompokkan per jenis objek) dan daftar `extra-unknown` terpisah (ikon info, teks "Ditemukan di router tapi bukan bagian konfigurasi Country Lock — tak akan disentuh; tinjau manual bila tak dikenali"). SATU tombol "Terapkan" (A1 — tak ada jalan pintas tanpa tinjauan).
2. **Berjalan**: daftar langkah dengan status per baris (menunggu/berjalan/selesai/gagal), tak dapat ditutup (sama dengan ekspor massal QR).
3. **Selesai**: ringkasan (N diterapkan, M gagal pada langkah tertentu dengan sisa K belum dikerjakan — A2), tautan lokasi berkas cadangan (G4), tombol "Tutup" (menyegarkan diff langkah 2 di latar).

Kanal jembatan **[Builder: nomor versi berikutnya setelah `BRIDGE_VERSION` terkini]** `bridge.routerSync`: `readDiff()`, `backupAndApply(plan)` (gabung G4+G3 dalam satu panggilan supaya cadangan SELALU terjadi sebelum tulisan pertama, tak bisa diminta terpisah dari renderer), `onProgress(cb)`. `UI_MIN_BRIDGE_VERSION` naik bersamaan (UI ini memakai fitur baru).

## 6. Pengujian

- Murni (`apply-plan.test.ts`): urutan tambah vs hapus terbalik dengan benar; `matches`/`extra-unknown` tak pernah masuk rencana; NAT dari profil tak aktif tetap masuk; (K4) `differs` dengan `actual.poolName` terisi -> `step.pool.name` SAMA dengan `actual.poolName` (bukan nama baru); `missing` (`actual` null) -> `step.pool.name` memakai konvensi sintesis; `remove` pada `dhcpServer` tak pernah membawa `pool`.
- `apply-client.test.ts`: `fetchImpl` palsu — langkah 2 gagal dari 3 → `completed` berisi 1, `failedAt` = langkah ke-2, `remaining` berisi langkah ke-3 (tak dieksekusi); (K4) langkah `dhcpServer` ber-`pool`: urutan panggilan REST pool DULU baru DHCP Server; pool gagal ditulis -> DHCP Server-nya TIDAK ikut ditulis dan seluruh langkah dilaporkan gagal di titik itu.
- `router-backup.test.ts`: berkas tertulis sebelum `applyPlan` dipanggil (urutan, bukan isi — pola `removeTempDir`/folder sementara via `safe-rm.ts` untuk tes yang memeriksa sistem berkas, CLAUDE.md bagian "Tes (server, scripts, desktop...) menghapus folder sementara HANYA lewat `removeTempDir`").

## 7. Dampak pada dokumen lain

Spek induk §5.7: tambahkan rujukan ke dokumen ini sebagai realisasi penerapan PENUH (bukan hanya rotasi port fase 6) begitu diimplementasikan. CLAUDE.md: ringkasan `apply-client.ts`/`router-backup.ts`/`apply-plan.ts` setelah kode nyata ada. Fragmen changelog desktop (dan server bila `apply-plan.ts` ikut diimpor server — diperkirakan TIDAK, karena hanya dipakai proses utama desktop; builder konfirmasi ulang).

## 8. Keputusan

K1. **Tanpa rollback otomatis; cadangan hanya referensi manual.** Disetujui pemilik produk — menulis ulang konfigurasi yang sudah sebagian berubah tanpa pengawasan berisiko memperparah, bukan memperbaiki (N1, alasan penuh §4).

K2. **NAT semua profil selalu digabung ke rencana, tidak bergantung mode yang sedang aktif.** Menegaskan ulang K1 langkah 1 dalam konteks eksekusi (§5.1) — NAT bersifat struktural, bukan runtime.

K3. **Update (`differs`) lewat PATCH field spesifik, bukan hapus-lalu-buat-ulang.** Pilihan perancang 2026-12-10 (dapat diubah) — menghindari jendela kosong pada objek yang mungkin sedang dipakai (DHCP Server khususnya).

K4. **IP Pool BUKAN `ApplyObjectType` tersendiri; ditulis sebagai sub-operasi `ApplyStep.pool` di dalam langkah `dhcpServer`, memakai nama pool asli (`DhcpServerDiffFields.poolName`, langkah 2) saat `update`, dan nama sintesis hanya saat `add`.** Disetujui pemilik produk 2026-12-11 (ditemukan saat brainstorming poin pemetaan nama pool RouterOS pasca-review langkah 1, SEBELUM ada kode langkah 2/3). Alasan: dokumen ini sebelumnya menyebut "IP Pool" di urutan G2 tapi `ApplyObjectType` tak punya variannya, sementara langkah 2 (K3) melipat selisih pool ke diff DHCP Server tanpa membawa nama pool asli — gabungan dua hal ini berarti rencana terapkan BISA menyetujui perubahan rentang pool tapi TAK PUNYA cara menuliskannya: payload DHCP Server tak membawa isi rentang, dan tanpa nama asli, satu-satunya pilihan adalah membuat pool BARU setiap kali, menyisakan objek pool lama di router produksi sebagai yatim. Alternatif yang ditolak: menjadikan `'pool'` `ApplyObjectType` terpisah dengan `DiffItem` sendiri — ditolak karena membuka kembali K3 langkah 2 (pool sebagai kategori diri sendiri) yang sudah disetujui dan tak menambah manfaat (operator tetap melihat perubahan pool sebagai bagian baris DHCP Server di dialog tinjau, bukan baris terpisah).

## 9. Diserahkan ke builder

Verifikasi bentuk persis REST RouterOS 7.22 untuk PUT/PATCH/DELETE tiap jenis objek (§5.2 — INI RISIKO TERBESAR paket kerja, uji dulu di router uji, JANGAN di router produksi); nomor versi jembatan berikutnya; apakah memicu `/system backup save` biner sebagai cadangan tambahan best-effort (§5.3, opsional); salinan persis kanal `routerSync` ke `bridge-contract.ts`/`bridge-channels.ts`/preload/`fake-bridge.ts` (pola yang sama dengan kanal lain, CLAUDE.md bagian "Kanal jembatan baru"); konvensi nama pool yang disintesis saat `add` (K4, §5.1) — mis. `<nama DHCP Server>-pool`, apa pun yang konsisten dan tak bertabrakan dengan nama pool lain di router.
