// Tipe jaringan komputer Country Lock (fase 3). Hanya tipe: dipakai proses utama desktop (pembaca PowerShell dan layanan
// keadaan) dan renderer (lewat jembatan), jadi didefinisikan di sini, bukan di desktop.

export type AddressState = 'tentative' | 'duplicate' | 'deprecated' | 'preferred' | 'other';
export type AdapterStatus = 'up' | 'disconnected' | 'disabled' | 'not-present' | 'other';

export interface NetAddress {
  ip: string;
  prefixLength: number;
  state: AddressState;
}

export interface NetAdapter {
  /** MAC bentuk Windows: `AA-BB-CC-DD-EE-FF` (huruf besar). */
  mac: string;
  name: string;
  index: number;
  status: AdapterStatus;
  /** Adapter fisik (`HardwareInterface`). */
  hardware: boolean;
  /** Kabel Ethernet (`MediaType` 802.3). */
  wired: boolean;
  /** Ada rute default (0.0.0.0/0) di adapter ini. */
  carriesDefaultRoute: boolean;
  /**
   * NextHop semua rute default adapter ini (kosong = tak ada, atau tak diketahui bila `carriesDefaultRoute`). NextHop yang
   * tak terbaca berupa string kosong (`UNREADABLE_GATEWAY`), bukan dibuang: dianggap bukan router jump.
   */
  defaultGateways: string[];
  /** Adapter memakai DHCP untuk IPv4. Status yang tak terbaca dianggap `false` (pilihan perancang (k)). */
  dhcp: boolean;
  addresses: NetAddress[];
}

export interface NetworkSnapshot {
  adapters: NetAdapter[];
}

/** Angka jaringan yang diharapkan, diturunkan dari bundel aktif. */
export interface ExpectedNetwork {
  computerIp: string;
  prefixLength: number;
  routerIp: string;
}

export type NetworkVerdictKind =
  | 'no-bundle'
  | 'checking'
  | 'bundle-inconsistent'
  | 'no-adapter'
  | 'choose-adapter'
  | 'cable'
  | 'adapter-off'
  | 'conflict'
  | 'dhcp'
  | 'ok'
  | 'needs-fix'
  | 'unavailable';

export interface AdapterChoice {
  mac: string;
  name: string;
  carriesInternet: boolean;
}

/** Tindakan perbaikan yang dapat dikonfirmasi operator (satu tombol, satu UAC). */
export type NetworkFix = 'add' | 'fix-prefix' | 'disable-dhcp';

/**
 * Yang dikonfirmasi operator di dialog (keputusan 36): perbaikan, adapter, DAN alamat bundel yang dibaca saat dialog
 * dibuka. Proses utama menolak (`stale`, tanpa UAC) bila salah satunya berbeda dari keadaan segar.
 */
export interface NetworkApplyRequest {
  fix: NetworkFix;
  /** MAC bentuk Windows (`AA-BB-CC-DD-EE-FF`, huruf besar) adapter yang dikonfirmasi. */
  adapterMac: string;
  computerIp: string;
  /** Panjang awalan bundel yang dibaca operator (1-32); berubah di bundel = konfirmasi basi (keputusan 37). */
  prefixLength: number;
}

export interface NetworkVerdict {
  kind: NetworkVerdictKind;
  adapterMac: string | null;
  adapterName: string | null;
  /** Tindakan perbaikan yang dapat dijalankan tombol; `null` = tidak ada tombol. */
  fix: NetworkFix | null;
  message: string;
  choices: AdapterChoice[];
}

/** Status lengkap yang dimiliki proses utama dan dikirim ke renderer. */
export interface NetworkStatus {
  verdict: NetworkVerdict;
  /** Alasan inject ditahan (sudah memperhitungkan pintasan), atau `null`. */
  held: string | null;
  bypassed: boolean;
  checkedAt: number | null;
  busy: boolean;
  expected: { computerIp: string; prefixLength: number } | null;
  /** Kalimat konfirmasi sebelum UAC; terisi bila `verdict.fix` tidak `null`. */
  planText: string | null;
}

/**
 * Hasil `network.apply()`: hasil pelaksana ditambah alasan layanan: tak perlu diperbaiki (`not-needed`), sedang
 * sibuk (`busy`, panggilan ulang `NetworkService.apply()` SENDIRI selagi berjalan -- lihat `NetworkStatus.busy`),
 * dan `stale` (yang dikonfirmasi operator tak sama dengan keadaan segar: tidak ada UAC, ulangi dari status baru).
 * `router-applying` (K14, perbaikan final putaran whole-branch, TERPISAH dari `busy` di atas): ditolak `ipc.ts`
 * SEBELUM memanggil `NetworkService.apply()` sama sekali, karena `routerSync*` (langkah 3) sedang menulis ke
 * router -- ganti adapter di tengah itu dapat memutus koneksi REST aplikasi ke router.
 */
export type NetworkApplyOutcome =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'cancelled'
        | 'invalid'
        | 'adapter-changed'
        | 'conflict'
        | 'failed'
        | 'dhcp-not-restored'
        | 'not-needed'
        | 'busy'
        | 'stale'
        | 'router-applying';
    };

export interface NetworkApplyResponse {
  result: NetworkApplyOutcome;
  status: NetworkStatus;
}
