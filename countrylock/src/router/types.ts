// Tipe klien router hanya-baca (fase 5a). Hanya tipe, tanpa I/O.

import type { ModeMismatch, RouterMode } from './mode-plan';

/** Alasan gagal sebuah probe REST ke router. */
export type RouterProbeOutcome =
  | 'unreachable'
  | 'auth-failed'
  | 'not-v7'
  | 'bad-response'
  | 'unavailable'
  /** Dibatalkan pemanggil (pemeriksaan diganti/dihentikan): bukan keadaan router, tak pernah tampil di UI. */
  | 'cancelled';

/** Alasan selisih router tak dapat dihitung. */
export type RouterDiffOutcome =
  | RouterProbeOutcome
  /** Router terbaca, tetapi daftar berkas atau catatan `qc-files` tidak. */
  | 'files-unreadable';

/** Bahan pembanding berkas `/temp` (lihat `files.ts`). */
export interface RouterFilesFacts {
  /** `source` objek skrip `qc-files`; `null` = belum ada. */
  record: string | null;
  /** Nama menurut REST (mis. `temp/x.bin`); folder tanpa ukuran = `null`. */
  listing: { name: string; size: number | null }[];
}

/** Fakta yang dibaca dari router lewat REST. */
export interface RouterFacts {
  version: string;
  board: string;
  identity: string | null;
  /** Serial number routerboard (keputusan pemilik 2026-12-14): `null` bila router tak melaporkannya (CHR/non-
   *  RouterBoard, `serial-number` kosong) -- dasar `routerKey` di `desktop/src/main/index.ts`, unik per unit
   *  fisik, berbeda dari `identity`/`board` yang bisa sama pada dua unit model sama belum di-rename. */
  serialNumber: string | null;
  deviceMode: Record<string, string> | null;
  /** `readable === false` = daftar skrip gagal dibaca; `readable` dengan `source === null` = objek qc-state tak ada. */
  marker: { readable: boolean; source: string | null };
  /** Catatan berkas terkelola dan daftar berkas router; `null` = salah satunya gagal dibaca. */
  files: RouterFilesFacts | null;
  /** Bridge yang punya DHCP Server tetapi semuanya nonaktif (perangkat tak mendapat IP); kosong bila tak terbaca. */
  idleDhcpBridges?: string[];
}

export type RouterProbe =
  | { ok: true; facts: RouterFacts }
  | {
      ok: false;
      outcome: RouterProbeOutcome;
      /** `bad-address`: `router.ip` di bundel bukan IPv4 sah (tak ada permintaan jaringan yang dikirim). */
      detail?: 'bad-address';
    };

export type MarkerState = 'none' | 'unreadable' | 'out-of-sync' | 'in-sync';

/** Isi objek skrip `qc-state` di router. */
export interface RouterMarker {
  v: 1;
  bundle: number;
  routerHash: string;
  mode: string;
  at: string;
}

export interface MndpDevice {
  key: string;
  identity: string;
  board: string;
  version: string;
  addresses: string[];
  /** Port router yang mengirim tanpa IPv4 (belum beralamat/di luar bridge). */
  port?: string;
}

export interface MndpSearch {
  listening: boolean;
  devices: MndpDevice[];
}

export type RouterVerdictKind =
  | 'no-bundle'
  | 'waiting-network'
  | 'checking'
  | 'searching'
  | 'found-elsewhere'
  | 'rest-off'
  | 'not-found'
  | 'auth-failed'
  | 'not-v7'
  | 'bad-response'
  | 'device-restricted'
  | 'unavailable'
  | 'ok';

/**
 * Hasil upaya rotasi kredensial otomatis (langkah 4, urutan anti-lockout 6 langkah, `desktop/src/main/router/
 * credential-rotation.ts`): dipicu saat probe gagal `auth-failed` menggunakan sandi bundel aktif.
 * - `unchanged`: sandi bundel aktif TERNYATA sudah bekerja saat dicoba ulang (tak ada yang perlu dirotasi).
 * - `unknown-credentials`: sandi bundel aktif gagal DAN tak ada (atau tak ada yang bekerja) sandi lama tersimpan
 *   untuk dicoba -- tak ada percobaan lain, berhenti di sini (anti-lockout: tak menebak-nebak sandi).
 * - `rotation-failed`: sandi lama tersimpan TERBUKTI bekerja, tapi upaya menulis sandi baru ke router (REST
 *   `/user/set`) gagal -- bisa dicoba lagi pada siklus pemeriksaan berikutnya; cache TIDAK diubah.
 * - `unverified`: REST melapor sukses menulis sandi baru, tapi verifikasi SEKETIKA dengan sandi baru itu GAGAL --
 *   keadaan genting (router mungkin kini tak dapat diautentikasi dengan sandi lama MAUPUN baru), butuh
 *   pengecekan manual; cache TIDAK diubah (beda nilai dari `rotation-failed`, walau sama-sama tak mengubah cache).
 * - `rotated`: REST melapor sukses DAN verifikasi dengan sandi baru BERHASIL -- cache diperbarui ke sandi baru.
 *
 * Didefinisikan di sini (bukan di `desktop/`) karena `RouterStatus.rotation` di bawah juga memakainya, dan
 * `countrylock/` tak dapat mengimpor dari `desktop/` (lihat aturan alias `@countrylock/*` di CLAUDE.md).
 */
export type RotationOutcome =
  | 'rotated'
  | 'unchanged'
  | 'unknown-credentials'
  | 'rotation-failed'
  | 'unverified';

export interface RouterStatus {
  verdict: { kind: RouterVerdictKind; message: string };
  router: {
    version: string;
    board: string;
    identity: string | null;
    marker: MarkerState;
    deviceModeKnown: boolean;
    flagged: boolean;
    /** Lihat `RouterFacts.idleDhcpBridges`; `undefined` dari desktop lama. */
    idleDhcpBridges?: string[];
  } | null;
  found: { identity: string; board: string; addresses: string[] }[];
  checkedAt: number | null;
  busy: boolean;
  /** Pemeriksaan ditunda karena inject atau Multi berjalan; tombol "Periksa lagi" tak berlaku. */
  paused: boolean;
  /**
   * Hasil rotasi kredensial otomatis TERAKHIR untuk bundel yang SEDANG aktif (langkah 4); `undefined` = belum
   * pernah dicoba untuk bundel ini, SUDAH BERAKHIR (probe reguler dengan sandi bundel aktif kini sukses lagi --
   * peringatan basi dihapus begitu router terbukti bisa diautentikasi lagi), atau tak relevan (hasil milik
   * bundel lain, mis. baru berganti). Di LUAR `router` (yang `null` saat probe gagal `auth-failed`, persis
   * keadaan yang memicu rotasi) supaya pesan rotasi tetap dapat ditampilkan walau `router` sendiri `null`.
   */
  rotation?: RotationOutcome;
}

/**
 * Keadaan NYATA router jump hasil baca REST (langkah 2, baca-selisih): bridge, IP Address, IP Pool, DHCP
 * Server/Network, dan NAT (hanya `srcnat`/`dstnat`, lihat `diffRouter`). Tipe murni (tanpa I/O); pembacanya
 * `readRouterInventory` ada di `desktop/src/main/router/inventory-client.ts`.
 *
 * `id` (langkah 3, K6/K7, 2026-12-11): `.id` RouterOS tiap entri, dibawa HANYA untuk mengisi
 * `DiffItem.actualId` (`reconcile.ts`) -- TIDAK ikut nilai yang dibandingkan (`diffPlain`/`diffDhcpServers`/
 * `diffNat`/`diffOrphanPools` memproyeksikan nilai TANPA `id` sebelum membandingkan atau melaporkannya sebagai
 * `actual`). `disabled` hanya ada pada bridge, address, dan NAT (RouterOS tidak mendukungnya di menu pool atau
 * DHCP Network). `dynamic` hanya ada pada address (dipakai langkah berikutnya untuk mengabaikan entri dinamis).
 */
export interface RouterInventory {
  bridges: { id: string; name: string; disabled: boolean }[];
  addresses: {
    id: string;
    address: string;
    bridge: string;
    disabled: boolean;
    dynamic: boolean;
  }[];
  pools: { id: string; name: string; ranges: string }[];
  dhcpServers: { id: string; name: string; bridge: string; pool: string; leaseTime: string }[];
  dhcpNetworks: { id: string; network: string; gateway: string }[];
  nat: {
    id: string;
    kind: 'src-nat' | 'dst-nat';
    dstAddress: string;
    outInterface?: string;
    toAddresses: string;
    /** Status `disabled` RouterOS (K7, 2026-12-11): dibaca dan WAJIB dibandingkan untuk NAT (lihat `diffNat`). */
    disabled: boolean;
  }[];
}

/**
 * Satu interface fisik router (hasil `GET /rest/interface`, fase 6 rotasi interface Mode Tunggal). Tipe murni;
 * pembacanya `listInterfaces` ada di `desktop/src/main/router/rest-client.ts`.
 */
export interface RouterInterface {
  name: string;
  running: boolean;
  mac: string;
  type: string;
  /** Nama bridge yang MEMILIKI interface ini SAAT INI, atau `null` bila belum jadi port bridge apa pun. Diisi
   *  task 4 (`interfaces()`) dengan menyilangkan hasil `listInterfaces` (task 2, tak tahu bridge) dengan
   *  `listBridgePorts` (task 2) -- BUKAN field RouterOS langsung. Dipakai dialog kandidat (task 7) untuk
   *  mengecualikan interface yang sudah jadi port bridge LAIN dari daftar yang dapat dicentang (temuan review
   *  plan: mencentang interface semacam itu akan ditolak RouterOS saat `addBridgePort`, hasilnya `unreachable`
   *  yang menyesatkan -- lihat task 7 step 15). */
  bridge: string | null;
  /** Terisi = port punya konfigurasi sendiri (`portConflicts`) dan tak boleh dipakai; teksnya untuk operator. */
  blocked?: string;
}

/** Satu baris `/rest/interface/bridge/port` -- entri keanggotaan interface di sebuah bridge. */
export interface BridgePortEntry {
  id: string;
  bridge: string;
  interface: string;
}

/** Keadaan rotasi interface untuk satu router (sisi renderer, ringkas) -- lihat `RotationStatus` untuk bentuk lengkap. */
export interface InterfaceRotationState {
  candidates: string[];
  computerPort: string | null;
  activePort: string | null;
  drift: 'none' | 'half' | 'diverged';
}

/** Jurnal transaksi rotasi yang sedang berjalan (bertahan di disk, `rotation-store.ts` task 3) -- dipakai
 *  rekonsiliasi (`status`) untuk mendeteksi transaksi yang terputus di tengah jalan (A1 spek). */
export interface RotationJournal {
  from: string;
  to: string;
  bridge: string;
  startedAt: string;
}

/** Hasil satu percobaan rotasi (`switchTo`). TANPA `'blocked-merk-change'` -- itu gerbang UI murni (task 7),
 *  bukan hasil layanan rotasi (task 4). */
export type RotationResult =
  | { ok: true; active: string }
  | { ok: false; outcome: 'busy' | 'unreachable' | 'verify-failed' };

/** Keadaan router dibandingkan sasaran satu mode (Tunggal/Multi), untuk dialog dan peringatan di renderer. */
export interface RouterModeStatus {
  mode: RouterMode;
  bridge: string;
  /** Kosong = router sudah dalam mode ini. */
  mismatches: ModeMismatch[];
  /** Port ethernet yang boleh dipilih (tanpa port komputer). `from` = bridge di luar bundel tempat port itu sekarang. */
  ports: { name: string; running: boolean; active: boolean; from?: string }[];
  /** Port yang akan aktif: usulan awal dialog (Tunggal), atau semuanya (Multi). */
  suggested: string[];
  /** DHCP Server yang akan menyala; `null` = DHCP tak berubah. */
  dhcp: string | null;
  /** Ganti ke mode ini pernah dimulai tetapi terputus. */
  interrupted: boolean;
}

export type RouterModeResult =
  | { ok: true }
  | { ok: false; outcome: 'busy' | 'unreachable' | 'verify-failed' | 'invalid-ports' };

/** Status rotasi lengkap untuk satu router+bridge, dikirim lewat jembatan (task 5) ke renderer. */
export interface RotationStatus {
  activePort: string | null;
  switching: boolean;
  drift: 'none' | 'half' | 'diverged';
  journal: RotationJournal | null;
  /** Kunci router yang dibaca (`sn:<serial>`, cadangan `ib:…`); diisi `ipc.ts` agar router yang ditukar ketahuan. */
  routerKey?: string;
}
