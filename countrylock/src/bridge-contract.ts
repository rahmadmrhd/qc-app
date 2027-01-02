// Kontrak jembatan renderer <-> proses utama (spek §6): tipe `QcBridge`, DTO, dan skema zod yang
// dipakai proses utama untuk memvalidasi SETIAP argumen IPC. Renderer tidak tepercaya: semua
// string dibatasi panjangnya, host harus sah, dan karakter kontrol ditolak.

import { z } from 'zod';
import type { AuthErrorCode as SharedAuthErrorCode } from '../../shared/contract';
import { BRAND_ID_MAX } from '../../shared/countrylock-bundle';
import type { DesktopCatalogDto } from '../../shared/desktop-catalog';
import {
  type BRIDGE_CHANNELS,
  DRAFT_MAX_BYTES,
  DRAFT_MAX_ROWS,
  MULTI_ACK_MAX,
  TERMINAL_WRITE_MAX,
} from './bridge-channels';
import type { BundleDto, BundleStatus } from './bundle-types';
import type { CredentialSource, RowState, ScanEntry, ScanOutcome } from './credentials/pool';
import type { DeviceInfo } from './device-info';
import type { DeviceWebStatus, DeviceWebTarget, Rect } from './device-web/types';
import { isValidHost } from './host';
import type { PingKind } from './inject-plan';
import type { MultiStartConfig } from './multi/engine';
import { isIpv4, normalizeMac } from './multi/lease';
import type { MultiSnapshot } from './multi/snapshot';
import type { InjectedEvent } from './multi/types';
import type { NetworkApplyRequest, NetworkApplyResponse, NetworkStatus } from './network/types';
import { SEEN_MAX } from './ocr/candidates';
import type { AddResult, PendingEntry } from './pending';
import type { ApplyObjectType, ApplyPlanResult, ApplyStep } from './router/apply-plan';
import { POOL_NAME_MAX } from './router/apply-plan';
import type { RouterFilePlan, RouterFileSyncProgress, RouterFileSyncResult } from './router/files';
import type { RouterMode } from './router/mode-plan';
import { type PortConfigKind, SAFE_INTERFACE_NAME } from './router/port-usage';
import type { RouterDiff } from './router/reconcile';
import type {
  RouterSetupInspection,
  RouterSetupResult,
  SetupDeviceMode,
} from './router/setup-plan';
import type {
  RotationResult,
  RotationStatus,
  RouterDiffOutcome,
  RouterInterface,
  RouterInventory,
  RouterModeResult,
  RouterModeStatus,
  RouterStatus,
} from './router/types';
import type { Brand } from './script-template';

export {
  ACCESS_REQUEST_BRIDGE_VERSION,
  APP_BRIDGE_VERSION,
  APP_DOWNLOAD_BRIDGE_VERSION,
  APP_UPDATE_EVENT,
  AUTH_CHANGE_EVENT,
  AUTH_ERROR_BRIDGE_VERSION,
  BRIDGE_CHANNELS,
  BRIDGE_VERSION,
  BUNDLE_APPLY_BRIDGE_VERSION,
  BUNDLE_BRIDGE_VERSION,
  BUNDLE_CHANGE_EVENT,
  CATALOG_BRIDGE_VERSION,
  CATALOG_CHANGE_EVENT,
  CATALOG_FILES_PATH,
  CREDENTIALS_BRIDGE_VERSION,
  CREDENTIALS_CHANGE_EVENT,
  DEVICE_WEB_BRIDGE_VERSION,
  DEVICE_WEB_CHANGE_EVENT,
  DRAFT_BRIDGE_VERSION,
  DRAFT_MAX_BYTES,
  DRAFT_MAX_ROWS,
  INJECT_ACTIVE_EVENT,
  INJECT_PROGRESS_EVENT,
  MIN_BRIDGE_VERSION,
  MULTI_ACK_MAX,
  MULTI_BRIDGE_VERSION,
  MULTI_CHANGE_EVENT,
  NETWORK_BRIDGE_VERSION,
  NETWORK_CHANGE_EVENT,
  NOTIFICATIONS_BRIDGE_VERSION,
  NOTIFICATIONS_CHANGE_EVENT,
  OCR_BRIDGE_VERSION,
  OCR_LINK_BRIDGE_VERSION,
  PENDING_TARGET_BRIDGE_VERSION,
  PENDING_UPLOAD_BRIDGE_VERSION,
  ROUTER_BRIDGE_VERSION,
  ROUTER_CHANGE_EVENT,
  ROUTER_ROTATION_BRIDGE_VERSION,
  ROUTER_SYNC_BRIDGE_VERSION,
  ROUTER_SYNC_PROGRESS_EVENT,
  TERMINAL_WRITE_MAX,
  UI_UPDATE_READY_EVENT,
} from './bridge-channels';
export type {
  BundleActiveDownload,
  BundleDto,
  BundlePhase,
  BundleProgress,
  BundleStatus,
  BundleSyncError,
} from './bundle-types';
export type { DeviceWebState, DeviceWebStatus, DeviceWebTarget, Rect } from './device-web/types';
export type { MultiDeviceDto, MultiSnapshot } from './multi/snapshot';
export type { InjectedEvent, MultiTarget } from './multi/types';
export type {
  NetworkApplyOutcome,
  NetworkApplyRequest,
  NetworkApplyResponse,
  NetworkFix,
  NetworkStatus,
} from './network/types';
/** Terapkan selisih router jump, langkah 3 (jembatan v18): hasil `buildApplyPlan` (`@countrylock/router`, murni).
 *  `ApplyFailure`/`ApplyFailureReason`/`ApplyPlanResult` (perbaikan final: alasan kegagalan `applyPlan` ikut
 *  sampai ke dialog, bukan dibuang di `IpcDeps.routerSync.applyPlan`). */
export type {
  ApplyFailure,
  ApplyFailureReason,
  ApplyObjectType,
  ApplyPlanResult,
  ApplyStep,
} from './router/apply-plan';
export type { RouterFilePlan, RouterFileSyncProgress, RouterFileSyncResult } from './router/files';
export type { ModeMismatch, RouterMode } from './router/mode-plan';
export type { RouterDiff } from './router/reconcile';
export type {
  RouterSetupFailure,
  RouterSetupInspection,
  RouterSetupResult,
} from './router/setup-plan';
export type {
  MarkerState,
  MndpDevice,
  RotationOutcome,
  RotationResult,
  RotationStatus,
  RouterDiffOutcome,
  RouterFacts,
  RouterInterface,
  RouterInventory,
  RouterModeResult,
  RouterModeStatus,
  RouterProbeOutcome,
  RouterStatus,
  RouterVerdictKind,
} from './router/types';

// --- Tipe kontrak -------------------------------------------------------------------------

export interface PingResult {
  ok: boolean;
  kind: PingKind;
}

export interface DeviceRequest {
  brand: Brand;
  host: string;
  /**
   * Kredensial opsional (jembatan v17): bersama-sama atau tidak sama sekali. Tanpa keduanya proses utama mencoba kredensial
   * bawaan profil Merk lalu antrean kredensial tambahan (`credentials`).
   */
  username?: string;
  password?: string;
  /** Sesi percobaan (jembatan v32): UUID agar pasangan ditolak tidak diulang dalam satu sesi perangkat. */
  attemptSession?: string;
}

/** `readRouterInfo`: kredensial router tetap wajib (tak memakai antrean). */
export interface RouterDeviceRequest {
  brand: Brand;
  host: string;
  username: string;
  password: string;
}

/** Bahan baris draft yang ikut disimpan proses utama bersama hasil inject (jembatan v31). */
export interface InjectRecord {
  itemId: string;
  itemLabel: string;
  serialCount: 1 | 2;
  buId: string;
  buLabel: string;
  locationId: string;
  locationLabel: string;
  /** Label firmware yang tampil. */
  firmware: string;
  /** Port router jump; '' = tidak diketahui. */
  interface: string;
}

/** Hasil satu inject Tunggal yang belum di-ack. Ditulis saat serial diketahui, lalu diganti oleh hasil akhirnya. */
export interface SingleInjectEvent extends InjectRecord {
  /** Id inject. */
  eventId: string;
  brandId: string;
  outcome: 'success' | 'failed' | 'cancelled';
  /** Waktu proses utama (ISO UTC). */
  at: string;
  serial: string;
  model: string;
  /** Hanya dari bacaan SESUDAH skrip; '' = belum terbukti. */
  country: string;
  address: string;
  message: string;
  /** Skrip terbukti selesai (tahap verifikasi tercapai atau inject sukses). Tanpa ini hasil gagal tidak pernah naik menjadi berhasil. */
  scriptDone?: boolean;
}

/** Inject Tunggal yang sedang berjalan di proses utama. */
export interface ActiveInject extends InjectRecord {
  id: string;
  brandId: string;
  address: string;
  serial: string;
  model: string;
  firmwareCode: string;
}

export interface InjectRequest {
  id: string;
  /** Driver (cara inject). */
  brand: Brand;
  /** Identitas Merk (Data Item) di bundel; memilih profil bila ada lebih dari satu berdriver sama. Tanpa ini: profil pertama. */
  brandId?: string;
  firmwareCode: string;
  /** `username`/`password` opsional (jembatan v17): bersama-sama atau tidak sama sekali, lihat `DeviceRequest`. */
  target: { ip: string; username?: string; password?: string };
  /**
   * Model/serial/negara perangkat SUDAH DIKETAHUI dari bacaan SEBELUM skrip dijalankan (renderer: `info` yang
   * sudah dibaca/ditampilkan sebelum tombol Inject ditekan; butir 70, klarifikasi butir 64). Tahap `verifying`
   * (mode tunggal saja) memakai ini LANGSUNG, tanpa menunggu bacaan baru pasca-skrip — skrip inject rutin diakhiri
   * reboot perangkat, sehingga bacaan baru nyaris selalu time-out. Field kosong ('') diperlakukan sama dengan
   * tak ada (tak pernah terbaca).
   */
  knownInfo?: { model: string; serial: string; country: string };
  /** Jembatan v31; tak dikirim ke jembatan lama (skema mereka menolaknya). */
  record?: InjectRecord;
  /** Sesi percobaan (jembatan v32). */
  attemptSession?: string;
}

export interface InjectResult {
  ok: boolean;
  stage: 'completed' | 'failed' | 'cancelled';
  message: string;
  /**
   * Model/serial/negara dari bacaan SESUDAH skrip saja (mode tunggal). `ok` ditentukan hanya oleh skrip (keputusan
   * pemilik 2026-12-27): kosong = perangkat belum terbaca ulang (mis. sedang reboot), pemanggil menandai baris
   * "perlu dicek ulang" dan memakai SN dari `InjectProgressDto.info` tahap `verifying`.
   */
  info?: { model: string; serial: string; country: string };
  /** Ditahan pemeriksaan router sebelum skrip dikirim: perangkat belum tersentuh, jadi boleh dicoba lagi. */
  held?: true;
}

export interface InjectProgressDto {
  stage: 'connecting' | 'sending' | 'running' | 'verifying' | 'completed' | 'failed' | 'cancelled';
  message: string;
  /** Terisi mulai tahap `verifying`, dari `knownInfo` pra-skrip (butir 70; mode tunggal saja), TANPA menunggu bacaan baru. */
  info?: { model: string; serial: string; country: string };
}

export type DeviceInfoResult =
  | {
      ok: true;
      info: DeviceInfo;
      /** Kredensial yang diterima perangkat, tanpa sandi: `id` 0 = bawaan Merk, selain itu entri antrean. */
      credential?: { id: number; username: string };
    }
  | { ok: false; error: 'PERMISSION_DENIED' | 'UNAVAILABLE'; hint?: 'similar-exhausted' };

export type RouterInfoResult =
  | { ok: true; serial: string; model: string }
  | { ok: false; error: 'PERMISSION_DENIED' | 'UNAVAILABLE' };

/**
 * Kode galat login yang boleh dikirim server ke desktop (loopback atau `qc://auth`; jembatan v11). Daftar tetap: teks
 * yang tampil ke pengguna selalu dari peta pesan lokal (web), tak pernah dari URL.
 */
export type AuthErrorCode = SharedAuthErrorCode;
/** `satisfies Record` memaksa daftar ini lengkap: kode baru di `shared/contract.ts` membuat typecheck gagal di sini. */
const AUTH_ERROR_CODE_SET = { LOGIN_FAILED: true, NOT_WHITELISTED: true } satisfies Record<
  AuthErrorCode,
  true
>;
export const AUTH_ERROR_CODES = Object.keys(AUTH_ERROR_CODE_SET) as [
  AuthErrorCode,
  ...AuthErrorCode[],
];
export const AuthErrorCodeSchema = z.enum(AUTH_ERROR_CODES);

/**
 * Status login desktop untuk renderer: TIDAK pernah memuat token. `error` (jembatan v11) hanya terisi selama belum
 * masuk, sejak server menolak login terakhir sampai percobaan login berikutnya, login sukses, atau keluar; tanpanya
 * UI memakai pesan umum.
 */
export interface AuthStatus {
  signedIn: boolean;
  email: string | null;
  serverUrl: string;
  error?: AuthErrorCode;
  /** Jembatan v25 (`ACCESS_REQUEST_BRIDGE_VERSION`): login terakhir ditolak dan akses dapat diminta untuk email ini. */
  accessRequest?: { email: string };
}

/** Hasil `auth.requestAccess`: `expired` = bukti login habis, masuk lagi. */
export type AccessRequestResult = 'sent' | 'cooldown' | 'expired' | 'failed';

/** Pemberitahuan bundel UI baru siap diterapkan (tanpa isi bundel). */
export interface UiUpdateInfo {
  uiVersion: string;
}

/** Status sinkronisasi katalog Tipe offline (tanpa token atau detail server). */
export interface CatalogStatus {
  /** `disabled` = build tanpa token katalog (Country Lock tetap jalan, Tipe dipilih manual). */
  state: 'disabled' | 'idle' | 'syncing' | 'ok' | 'error';
  itemCount: number;
  /** Kapan katalog tersimpan terakhir disinkronkan (ISO), atau `null` bila belum pernah. */
  syncedAt: string | null;
  /** Galat sinkron terakhir: server tak terjangkau, atau ditolak (token salah / rute dinonaktifkan). */
  error: 'UNAVAILABLE' | 'REJECTED' | null;
}

/** Katalog tersimpan; gambar dimuat lewat `CATALOG_FILES_PATH + id` (origin `app://qc`). */
export interface CatalogSnapshot {
  catalog: DesktopCatalogDto;
  syncedAt: string;
}

/**
 * Konfigurasi mode Multi dari renderer: kredensial dasar TIDAK ikut (proses utama membacanya dari profil Merk di bundel
 * aktif: `brandId` memilih Merknya, tanpa itu profil Ubiquiti pertama; Merk bercara Mikrotik hanya untuk Tipe yang boleh paralel), jadi sandi tak pernah lewat renderer.
 * `parallel` juga tak ikut: proses utama mencari Tipe `target.itemId` di katalognya sendiri. `excludeIp` juga tak ikut:
 * proses utama mengisinya dari IP komputer di bundel (skema jembatan masih menerima dan mengabaikannya demi UI lama).
 */
export type MultiStartDto = Omit<MultiStartConfig, 'base' | 'parallel' | 'excludeIp'>;

export interface MultiCredentialDto {
  username: string;
  password: string;
}

/** Antrean kredensial tambahan (jembatan v17): hanya jumlah entri yang masih berlaku; sandi tak pernah keluar dari proses utama. */
export interface CredentialStatusDto {
  count: number;
}

/**
 * Satu entri antrean kredensial untuk daftar/kelola (Task 15, jembatan v17). Memuat `password` ASLI apa adanya
 * (keputusan pemilik produk 2026-12-07, membalik rancangan awal "sandi tak pernah keluar dari proses utama"): kolam
 * ini hanya menyimpan kredensial router/perangkat Country Lock untuk operator tepercaya, bukan rahasia akun; dialog
 * "Ubah" di renderer memakai nilai ini untuk mengisi form, bukan memulainya kosong.
 */
export interface CredentialListDto {
  id: number;
  username: string;
  password: string;
  /** Perangkat yang pernah berhasil masuk dengan pasangan ini; tiada dari desktop lama. */
  devices?: { serial: string; mac?: string }[];
  source?: CredentialSource;
  state?: RowState;
  serial?: string;
  altIndex?: number;
  altTotal?: number;
  original?: string;
  /** Password yang sudah ditolak perangkat untuk baris ini. */
  rejected?: string[];
}

/**
 * Hasil "Perbarui sekarang" dari layar penahan. `message` selalu pesan terkontrol berbahasa Indonesia: isi galat mentah
 * tak pernah sampai ke renderer.
 */
export interface UpdateNowResult {
  status: 'restarting' | 'up-to-date' | 'busy' | 'unavailable' | 'failed';
  message: string;
}

/** Hasil "Periksa pembaruan": belum mengunduh apa pun. `notes` = teks polos catatan rilis. */
export type UpdateCheckResult =
  | { status: 'available'; version: string; notes: string }
  | { status: 'up-to-date' | 'busy' | 'unavailable' | 'failed'; message: string };

/** Keadaan unduhan pembaruan (v30). `total` 0 = ukuran tak diketahui; `error` = unduhan terakhir gagal. */
export type AppUpdateState =
  | { status: 'idle'; error?: string }
  | { status: 'downloading'; version: string; transferred: number; total: number }
  | { status: 'ready'; version: string };

export interface UpdateDownloadResult {
  status: 'ready' | 'up-to-date' | 'busy' | 'unavailable' | 'failed';
  message: string;
}

/** Yang akan hilang bila aplikasi dimulai ulang: isian belum tersimpan atau penulisan berjalan, dan dialog terbuka. */
export interface UnsavedReport {
  /** Formulir kotor. */
  unsaved: boolean;
  /** Penulisan berjalan (selesai sendiri). */
  writing: boolean;
  dialog: boolean;
  autoInject: boolean;
}

export interface OcrLinkIdentityDto {
  computerId: string;
  name: string;
  epoch: string;
  session: string;
}

export interface QcBridge {
  version: number;
  /**
   * Jembatan v12 (`BUNDLE_BRIDGE_VERSION`): bundel Country Lock aktif dari server (pengaturan, firmware); menggantikan
   * `package`. Isi skrip dan sandi router TIDAK dikirim ke renderer (`BundleDto`).
   */
  bundle: {
    /** Bundel aktif (setelah pergantian bila aman), atau `null` bila belum ada/rusak. Tak pernah melempar karena itu. */
    get(): Promise<BundleDto | null>;
    /** Jembatan v20: memakai bundel yang diunduh selama inject/batch; selama masih sibuk mengembalikan bundel lama. */
    apply(): Promise<BundleDto | null>;
    /**
     * Menyinkronkan dari server; mengembalikan status akhir. `force` = tombol manual (melewati jarak minimum 30 dtk);
     * tanpa `force` = pemicu otomatis (mis. halaman dibuka).
     */
    sync(options?: { force?: boolean }): Promise<BundleStatus>;
    status(): Promise<BundleStatus>;
    onChange(listener: (status: BundleStatus) => void): () => void;
  };
  /**
   * Jembatan v14 (`NETWORK_BRIDGE_VERSION`): jaringan komputer. Status dimiliki proses utama; `apply` hanya dipanggil
   * dari tombol (satu UAC) dan membawa fix, adapter, alamat, dan awalan yang dikonfirmasi operator; yang ditambahkan selalu IP bundel di adapter terpilih. `bypass`
   * hanya berlaku saat verdict `unavailable`.
   */
  network: {
    status(): Promise<NetworkStatus>;
    check(): Promise<NetworkStatus>;
    /**
     * Yang dikonfirmasi operator (fix, adapter, alamat bundel); proses utama menolak (`stale`, tanpa UAC) bila salah satunya
     * tak sama dengan keadaan segar.
     */
    apply(request: NetworkApplyRequest): Promise<NetworkApplyResponse>;
    setAdapter(mac: string | null): Promise<NetworkStatus>;
    bypass(): Promise<NetworkStatus>;
    onChange(listener: (status: NetworkStatus) => void): () => void;
  };
  /**
   * Jembatan v15 (`ROUTER_BRIDGE_VERSION`): keadaan router jump, hanya-baca. Status dimiliki proses utama; sandi router
   * tidak pernah melewati jembatan (hanya `RouterStatus`).
   */
  router: {
    status(): Promise<RouterStatus>;
    /**
     * S-1/I-2 (re-review putaran 2, 2026-12-13): `manual: true` menyatakan niat operator EKSPLISIT (tombol
     * "Periksa lagi", `router-card.tsx` lewat `UseRouter.check()`) -- SATU-SATUNYA jalur yang boleh melewati
     * jendela backoff rotasi/silent-write (`ipc.ts` meneruskan `bypassBackoff` ke layanan HANYA bila ini
     * `true`). Pemanggilan dari pemasangan halaman dan fokus jendela (`use-router.ts`, internal, TIDAK lewat
     * `UseRouter.check()`) dan dari I1 (`router-sync-dialog.tsx` setelah apply manual sukses) TIDAK menyertakan
     * ini (argumen hilang/`undefined` = sama dengan `false`). Argumen opsional, aditif, dan kompatibel mundur
     * (bawaan falsy) -- TANPA menaikkan `BRIDGE_VERSION`.
     */
    check(opts?: { manual?: boolean }): Promise<RouterStatus>;
    onChange(listener: (status: RouterStatus) => void): () => void;
  };
  /**
   * Jembatan v18 (`ROUTER_SYNC_BRIDGE_VERSION`): terapkan selisih router jump, langkah 3. `readDiff` membaca ulang
   * router dan menghitung selisih TANPA menyusun rencana -- renderer memanggil `buildApplyPlan` (murni, dari
   * `@countrylock/router`) sendiri atas `diff`/`actual` yang dikembalikan, untuk pratinjau sebelum operator
   * menyetujui. `backupAndApply` mencadangkan keadaan aktual + selisih dari `readDiff` TERAKHIR (bukan dari
   * `steps`) ke berkas lokal, lalu menjalankan `steps` satu per satu lewat REST, berhenti pada kegagalan pertama;
   * ditolak bila belum ada `readDiff` sebelumnya di sesi dialog ini. Sandi router tidak pernah melewati jembatan
   * ini (proses utama membacanya dari bundel aktif, sama seperti `router.status`/`router.check`). AMANDEMEN v18
   * (perbaikan final, tanpa menaikkan versi jembatan -- v18 belum pernah rilis): `failedAt` kini didampingi
   * `failure?` (`ApplyPlanResult`) yang membawa alasan gagalnya langkah itu (`outcome`/`reason`/`routerDetail`),
   * supaya dialog Selesai dapat membedakan "berubah sejak ditinjau", penolakan router, dan kegagalan jaringan.
   */
  routerSync: {
    readDiff(): Promise<
      | {
          ok: true;
          diff: RouterDiff;
          actual: RouterInventory;
          blockedBySelfConnection: Array<{ type: ApplyObjectType; key: string }>;
          /** Berkas `/temp` yang perlu dikirim atau dihapus (jembatan v22). */
          files?: RouterFilePlan;
        }
      | { ok: false; outcome: RouterDiffOutcome }
    >;
    /**
     * `files` = rencana berkas yang disetujui operator, persis dari `readDiff` (jembatan v22). Berkas dikirim SEBELUM
     * `steps`; bila gagal, `steps` tidak dijalankan. Tanpa `files`, berkas tak dikirim dan penanda tak ditulis selama
     * berkasnya masih berbeda.
     */
    backupAndApply(
      steps: ApplyStep[],
      files?: RouterFilePlan,
    ): Promise<
      ApplyPlanResult & {
        /** Hasil kiriman berkas; tak ada = tak ada berkas yang perlu dikirim. */
        files?: RouterFileSyncResult;
        /** Jalur lokal berkas cadangan JSON (Task 5) yang ditulis SEBELUM `steps` dijalankan. */
        backupPath: string;
      }
    >;
    onProgress(listener: (done: ApplyStep[], remaining: ApplyStep[]) => void): () => void;
    /** Jembatan v22. */
    onFileProgress(listener: (progress: RouterFileSyncProgress) => void): () => void;
  };
  /**
   * Jembatan v19 (`ROUTER_ROTATION_BRIDGE_VERSION`): pindah port aktif Mode Tunggal ke router jump tanpa
   * colok-cabut kabel. Renderer TIDAK PERNAH mengirim kredensial router lewat jembatan ini (proses utama
   * membacanya dari bundel/kredensial store sendiri, sama seperti `router`/`routerSync`). `interfaces()` TANPA
   * argumen (daftar interface router tak bergantung Merk); `candidates`/`setCandidates`/`switchTo`/`status`
   * SEMUA menerima `brandId` (id Merk yang sedang dipilih di form perangkat tunggal) sebagai argumen PERTAMA
   * -- proses utama meresolusi `bridgeName` (bridge Mode Tunggal) dari `brandId` itu lewat bundel aktif.
   */
  routerRotation: {
    /** Daftar interface fisik router beserta keanggotaan bridge-nya (`bridge: null` = belum jadi port apa pun). */
    interfaces(): Promise<RouterInterface[]>;
    /** Kandidat interface tersimpan (lokal) + port komputer terdeteksi untuk bundel Merk `brandId` ini. */
    candidates(brandId: string): Promise<{ computerPort: string | null; selected: string[] }>;
    setCandidates(brandId: string, selected: string[]): Promise<void>;
    switchTo(brandId: string, target: string): Promise<RotationResult>;
    /**
     * Jembatan v21 (`ROUTER_BRAND_MOVE_BRIDGE_VERSION`): memindahkan `port` dari bridge Mode Tunggal Merk
     * `fromBrandId` ke bridge Merk `toBrandId`. Kedua nama bridge diresolusi proses utama dari bundel. `routerKey` =
     * `RotationStatus.routerKey` router yang dilihat operator; router lain di alamat itu tidak ditulis (`unreachable`).
     */
    moveTo(
      fromBrandId: string,
      toBrandId: string,
      port: string,
      routerKey: string,
    ): Promise<RotationResult>;
    /** `null` = tak ada bundel/`brandId` aktif (BUKAN status drift palsu). */
    status(brandId: string): Promise<RotationStatus | null>;
  };
  /**
   * Jembatan v23 (`ROUTER_MODE_BRIDGE_VERSION`): membawa router ke mode Tunggal atau Multi untuk satu Merk. Sasarannya
   * dihitung proses utama dari bundel; renderer hanya memilih port.
   */
  routerMode: {
    /** `null` = router, port komputer, atau Merk tak terbaca. */
    status(brandId: string, mode: RouterMode): Promise<RouterModeStatus | null>;
    apply(brandId: string, mode: RouterMode, ports: string[]): Promise<RouterModeResult>;
  };
  /**
   * Jembatan v23: menyiapkan router jump dari keadaan pabrik (v24: juga router tanpa konfigurasi). `password` = sandi label (boleh kosong), dipakai sekali per
   * panggilan; `serial` = nomor seri yang sudah dikonfirmasi operator dari `inspect`.
   */
  routerSetup: {
    inspect(password: string): Promise<RouterSetupInspection>;
    enableAdvanced(password: string, serial: string): Promise<RouterSetupResult>;
    run(password: string, serial: string): Promise<RouterSetupResult>;
    /** Router yang sudah memakai sandi bundel (kartu Router); `null` = tak terbaca. */
    deviceMode(): Promise<SetupDeviceMode | null>;
    requestAdvanced(): Promise<RouterSetupResult>;
  };
  /**
   * Jembatan v16 (`DEVICE_WEB_BRIDGE_VERSION`): penampil halaman web perangkat di dalam jendela. Renderer hanya menyebut
   * sasaran (merk atau MAC) dan kotak letak; URL, IP, dan halamannya sendiri tidak pernah melewati jembatan. Status
   * hanya `DeviceWebStatus` (tanpa isi halaman).
   */
  deviceWeb: {
    open(target: DeviceWebTarget): Promise<DeviceWebStatus>;
    reload(): Promise<DeviceWebStatus>;
    close(): Promise<DeviceWebStatus>;
    /** Kotak penampil dalam piksel CSS (bilangan bulat) relatif ke area konten jendela. */
    setBounds(rect: Rect): Promise<void>;
    setVisible(visible: boolean): Promise<void>;
    status(): Promise<DeviceWebStatus>;
    onChange(listener: (status: DeviceWebStatus) => void): () => void;
    /** Membuka alamat penampil yang sedang terbuka di peramban sistem (v28). Tanpa argumen: alamat milik proses utama. */
    openExternal?(): Promise<void>;
  };
  device: {
    ping(host: string): Promise<PingResult>;
    readInfo(req: DeviceRequest): Promise<DeviceInfoResult>;
    readRouterInfo(req: RouterDeviceRequest): Promise<RouterInfoResult>;
  };
  /**
   * Jembatan v17 (`CREDENTIALS_BRIDGE_VERSION`): antrean kredensial tambahan yang dipakai bersama mode Tunggal dan Multi di
   * proses utama. `status`/`onChange` hanya jumlah. `list`/`update` (Task 15) memuat dan menerima sandi ASLI apa adanya
   * (keputusan pemilik produk 2026-12-07: kolam ini bukan rahasia akun, operator boleh melihat dan menyunting sandi
   * router/perangkat yang tersimpan — membalik rancangan awal "sandi tak pernah keluar dari proses utama"). Pada
   * jembatan < v17 field ini tidak ada (pemakai memeriksa `version`/`CREDENTIALS_BRIDGE_VERSION`).
   */
  credentials: {
    add(cred: MultiCredentialDto): Promise<void>;
    /** Jembatan v32 (`OCR_BRIDGE_VERSION`). */
    addScan?(entry: ScanEntry): Promise<ScanOutcome>;
    status(): Promise<CredentialStatusDto>;
    onChange(cb: (s: CredentialStatusDto) => void): () => void;
    list(): Promise<CredentialListDto[]>;
    update(id: number, cred: { username: string; password: string }): Promise<boolean>;
    remove(id: number): Promise<boolean>;
    /** Jembatan v26: menguji login perangkat; hanya yang berhasil masuk antrean dan diingat. */
    tryDevice(req: CredentialTryDto): Promise<DeviceInfoResult>;
  };
  /**
   * Jembatan v29 (`TERMINAL_BRIDGE_VERSION`): satu sesi terminal SSH pada satu waktu. Renderer membuat `id` sendiri
   * (agar data pertama tak hilang atau tertukar) dan hanya menyebut sasaran; alamat dan sandi milik proses utama.
   */
  terminal?: {
    open(request: TerminalOpenRequest): Promise<void>;
    write(id: string, data: string): Promise<void>;
    resize(id: string, cols: number, rows: number): Promise<void>;
    close(id: string): Promise<void>;
    onData(listener: (event: TerminalDataDto) => void): () => void;
    onStatus(listener: (status: TerminalStatusDto) => void): () => void;
  };
  /** Jembatan v33 (`OCR_LINK_BRIDGE_VERSION`): identitas komputer dan epoch sambungan OCR ponsel. */
  ocrLink?: {
    identity(): Promise<OcrLinkIdentityDto>;
    rotate(): Promise<void>;
  };
  /** Jembatan v26: port tanpa alamat IP dimasukkan ke bridge komputer, sesudah dikonfirmasi operator. */
  routerPort: {
    inspect(): Promise<RouterPortInspectDto>;
    add(request: RouterPortAddDto['request']): Promise<RouterPortAddDto['result']>;
  };
  inject: {
    run(req: InjectRequest): Promise<InjectResult>;
    cancel(id: string): Promise<void>;
    onProgress(cb: (e: { id: string } & InjectProgressDto) => void): () => void;
    /** Jembatan v31 (`SINGLE_EVENT_BRIDGE_VERSION`); tiada di jembatan lama. */
    active?(): Promise<ActiveInject | null>;
    onActive?(cb: (active: ActiveInject | null) => void): () => void;
    pending?(): Promise<SingleInjectEvent[]>;
    ack?(eventIds: string[]): Promise<void>;
  };
  auth: {
    status(): Promise<AuthStatus>;
    /** Jembatan v25; hanya dipanggil bila `AuthStatus.accessRequest` ada. */
    requestAccess(): Promise<AccessRequestResult>;
    /** Membuka peramban sistem untuk login; hasilnya datang lewat `onChange`. */
    login(): Promise<void>;
    logout(): Promise<void>;
    onChange(cb: (s: AuthStatus) => void): () => void;
  };
  ui: {
    /** Bundel UI baru siap; diterapkan pada peluncuran berikutnya atau lewat `reload()`. */
    onUpdateReady(cb: (info: UiUpdateInfo) => void): () => void;
    /**
     * Menerapkan bundel siap lalu memuat ulang jendela. `false` = ditunda (inject atau penerapan router berjalan);
     * desktop lama mengembalikan `undefined`.
     */
    reload(): Promise<boolean | undefined>;
  };
  /** Jembatan v10 (`APP_BRIDGE_VERSION`): pembaruan aplikasi untuk layar penahan; pemakai memeriksa versinya. */
  app: {
    /** Versi aplikasi desktop terpasang (semver). */
    version(): Promise<string>;
    /** Memeriksa, mengunduh, memasang, dan memulai ulang TANPA dialog; hasilnya selalu pesan terkontrol. */
    /** `expectedVersion` (v27): batal bila rilis sudah berganti dari versi yang dikonfirmasi. */
    update(expectedVersion?: string): Promise<UpdateNowResult>;
    /** Membuka halaman daftar unduhan di peramban sistem (alamat dari pengaturan, bukan dari renderer). */
    openDownloads(): Promise<void>;
    /** Jembatan v27 (`UPDATE_CHECK_BRIDGE_VERSION`): cek versi saja; pasang tetap lewat `update()`. */
    check(): Promise<UpdateCheckResult>;
    /** Jembatan v30 (`APP_DOWNLOAD_BRIDGE_VERSION`), semua: unduh saja; selesai = `ready`. */
    download?(expectedVersion?: string): Promise<UpdateDownloadResult>;
    /** Pasang yang sudah terunduh lalu mulai ulang. */
    install?(): Promise<UpdateNowResult>;
    state?(): Promise<AppUpdateState>;
    onState?(cb: (state: AppUpdateState) => void): () => void;
    reportUnsaved?(report: UnsavedReport): Promise<void>;
    /** Aplikasi sedang menghentikan kegiatan sebelum menutup (pilihan "Hentikan"). */
    onStopping?(cb: (stopping: boolean) => void): () => void;
  };
  /** Jembatan v5 (`CATALOG_BRIDGE_VERSION`): katalog Tipe offline; pemakai memeriksa versinya. */
  catalog: {
    /** Katalog tersimpan (cache lokal), atau `null` bila belum pernah tersinkron. Tanpa jaringan. */
    get(): Promise<CatalogSnapshot | null>;
    /** Menyinkronkan dari server sekarang; mengembalikan status akhir. */
    refresh(): Promise<CatalogStatus>;
    status(): Promise<CatalogStatus>;
    onChange(cb: (status: CatalogStatus) => void): () => void;
  };
  /** Jembatan v4 (`NOTIFICATIONS_BRIDGE_VERSION`); tak ada di aplikasi desktop lama, jadi pemakai memeriksa versinya. */
  notifications: {
    /** Ada notifikasi baru (tanpa muatan): muat ulang lonceng. Mengembalikan fungsi berhenti mendengarkan. */
    onChange(cb: () => void): () => void;
  };
  pending: {
    list(): Promise<PendingEntry[]>;
    add(entry: PendingEntry): Promise<AddResult>;
    remove(serial: string): Promise<void>;
  };
  /**
   * Jembatan v8 (`DRAFT_BRIDGE_VERSION`): snapshot draft Catat Serial Number di SQLite proses utama. Isinya objek bebas
   * dari sisi proses utama (hanya disimpan; renderer menyaring bentuknya saat membaca), dibatasi baris dan ukurannya.
   * `load` melempar galat bila berkas draft rusak: renderer tidak boleh menimpanya dengan snapshot kosong.
   */
  draft: {
    load(): Promise<unknown[]>;
    save(rows: readonly unknown[]): Promise<void>;
  };
  /**
   * Jembatan v9 (`MULTI_BRIDGE_VERSION`): mode Multi-Device. Mesinnya hidup di proses utama; renderer hanya
   * mengirim perintah dan menampilkan snapshot (tanpa sandi). `mac` selalu `AA:BB:CC:DD:EE:FF`. Pada jembatan < v9 field
   * ini tidak ada (pemakai memeriksa `version`/`MULTI_BRIDGE_VERSION`).
   */
  multi: {
    start(cfg: MultiStartDto): Promise<void>;
    stop(): Promise<void>;
    scan(): Promise<void>;
    setConcurrency(n: number): Promise<void>;
    setAutoInject(on: boolean): Promise<void>;
    injectDevice(mac: string): Promise<void>;
    cancelDevice(mac: string): Promise<void>;
    injectAll(): Promise<void>;
    stopQueue(): Promise<void>;
    cancelAll(): Promise<void>;
    addCredential(cred: MultiCredentialDto): Promise<void>;
    /** Alasan inject ditahan (draft penuh/rusak/belum termuat), atau `null` untuk melepas. */
    setBlocked(reason: string | null): Promise<void>;
    /** Serial yang sudah ada di draft (sumber kebenaran = tabel draft di renderer). */
    setRegistered(serials: readonly string[]): Promise<void>;
    snapshot(): Promise<MultiSnapshot>;
    /** Peristiwa inject sukses yang belum di-ack; dikirim ulang sampai `ackInjected`. */
    pendingEvents(): Promise<InjectedEvent[]>;
    ackInjected(eventIds: readonly string[]): Promise<void>;
    /** Membuka `https://<ip>` perangkat (hanya MAC yang ada di snapshot) di peramban sistem. */
    openWeb(mac: string): Promise<void>;
    onChange(cb: (s: MultiSnapshot) => void): () => void;
  };
}

// --- Skema validasi -----------------------------------------------------------------------

/** Ada karakter kontrol (C0, DEL, C1)? Dipakai pada nilai yang berakhir di UI, log, atau perintah. */
export function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

const plain = (max: number, min = 1) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine((v) => !hasControlChars(v), 'Karakter kontrol tidak diperbolehkan');

export const BrandSchema = z.enum(['mikrotik', 'ubiquiti']);
export const HostSchema = z
  .string()
  .min(1)
  .max(253)
  .refine(isValidHost, 'Host harus alamat IPv4 atau nama host yang sah');

/** Id inject dibuat renderer; dibatasi agar aman dipakai sebagai kunci peta dan di log. */
export const InjectIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Id hanya boleh huruf, angka, "_" dan "-"');

const UsernameSchema = plain(128);
// Kata sandi boleh kosong (Mikrotik `admin` bawaan tanpa sandi), tetapi dibatasi panjangnya.
const PasswordSchema = plain(256, 0);

/** `readRouterInfo`: kredensial router wajib (tak memakai antrean kredensial tambahan). */
export const RouterDeviceRequestSchema = z.strictObject({
  brand: BrandSchema,
  host: HostSchema,
  username: UsernameSchema,
  password: PasswordSchema,
});

export const CredentialTrySchema = z.strictObject({
  brand: BrandSchema,
  host: HostSchema,
  username: UsernameSchema,
  password: PasswordSchema,
  /** Interface router aktif (mode Tunggal), untuk mengingat sandi per interface. */
  port: z.string().regex(SAFE_INTERFACE_NAME).optional(),
});
export type CredentialTryDto = z.infer<typeof CredentialTrySchema>;

const RouterNameSchema = z.string().regex(SAFE_INTERFACE_NAME);
export const RouterPortAddSchema = z.strictObject({
  serial: plain(64, 0),
  port: RouterNameSchema,
  toBridge: RouterNameSchema,
  fromBridge: RouterNameSchema.nullable(),
});

export type RouterPortReason =
  | 'no-bundle'
  | 'no-adapter'
  | 'not-found'
  | 'many'
  | 'auth-failed'
  | 'mactelnet-failed'
  | 'not-router'
  | 'port-configured'
  | 'busy'
  | 'changed'
  | 'write-failed'
  | 'unverified';

export type RouterPortInspectDto =
  | { ok: true; serial: string; port: string; toBridge: string; fromBridge: string | null }
  | { ok: false; reason: RouterPortReason; port?: string; conflicts?: PortConfigKind[] };

export interface RouterPortAddDto {
  request: z.infer<typeof RouterPortAddSchema>;
  result: { ok: true } | { ok: false; reason: RouterPortReason };
}

/** Username dan password dikirim bersamaan atau tidak sama sekali (jembatan v17). */
const credentialsTogether = (value: { username?: string; password?: string }): boolean =>
  (value.username === undefined) === (value.password === undefined);
const CREDENTIALS_TOGETHER_MESSAGE = 'Username dan password harus dikirim bersamaan';

export const DeviceRequestSchema = z
  .strictObject({
    brand: BrandSchema,
    host: HostSchema,
    username: UsernameSchema.optional(),
    password: PasswordSchema.optional(),
    port: z.string().regex(SAFE_INTERFACE_NAME).optional(),
    attemptSession: z.uuid().optional(),
  })
  .refine(credentialsTogether, CREDENTIALS_TOGETHER_MESSAGE);

/** Field info perangkat (`model`/`serial`/`country`): boleh kosong (belum pernah terbaca). */
const InfoFieldSchema = plain(128, 0);

export const KnownDeviceInfoSchema = z.strictObject({
  model: InfoFieldSchema,
  serial: InfoFieldSchema,
  country: InfoFieldSchema,
});

export const InjectRecordSchema = z.strictObject({
  itemId: plain(100, 0),
  itemLabel: plain(200, 0),
  serialCount: z.union([z.literal(1), z.literal(2)]),
  buId: plain(100, 0),
  buLabel: plain(200, 0),
  locationId: plain(100, 0),
  locationLabel: plain(200, 0),
  firmware: plain(100, 0),
  interface: plain(100, 0),
});

export const InjectRequestSchema = z.strictObject({
  id: InjectIdSchema,
  brand: BrandSchema,
  brandId: plain(100).optional(),
  firmwareCode: plain(100),
  target: z
    .strictObject({
      ip: HostSchema,
      username: UsernameSchema.optional(),
      password: PasswordSchema.optional(),
    })
    .refine(credentialsTogether, CREDENTIALS_TOGETHER_MESSAGE),
  // `knownInfo` (butir 70): data perangkat SUDAH DIKETAHUI dari bacaan sebelum skrip — lihat `InjectRequest`.
  knownInfo: KnownDeviceInfoSchema.optional(),
  record: InjectRecordSchema.optional(),
  attemptSession: z.uuid().optional(),
});

const IsoTimestamp = z.iso.datetime({ offset: true });

export const PendingEntrySchema = z.strictObject({
  serial: plain(64).refine((v) => v.trim().length > 0, 'Serial tidak boleh kosong'),
  brand: z.enum(['mikrotik', 'ubiquiti', 'none']),
  tipe: plain(128, 0),
  // BU dan lokasi tujuan unggah (jembatan v6, `PENDING_TARGET_BRIDGE_VERSION`): id dari katalog offline + label tampilan.
  buId: plain(100).optional(),
  buLabel: plain(200, 0).optional(),
  locationId: plain(100).optional(),
  locationLabel: plain(200, 0).optional(),
  // Bahan unggah (jembatan v7): id Tipe katalog (= item Serial Number) dan kunci idempoten per baris.
  itemId: plain(100).optional(),
  clientId: z
    .string()
    .regex(/^[A-Za-z0-9-]{8,100}$/, 'clientId tidak valid')
    .optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal harus YYYY-MM-DD'),
  timestamp: IsoTimestamp,
  reinjectedAt: IsoTimestamp.optional(),
});

/** Snapshot draft: daftar objek, dibatasi jumlah baris dan ukuran JSON (renderer tidak tepercaya). */
export const DraftRowsSchema = z
  .array(z.record(z.string(), z.unknown()))
  .max(DRAFT_MAX_ROWS)
  .refine((rows) => JSON.stringify(rows).length <= DRAFT_MAX_BYTES, 'Draft terlalu besar');

export const SerialArgSchema = plain(64).refine(
  (v) => v.trim().length > 0,
  'Serial tidak boleh kosong',
);

// --- Skema mode Multi (jembatan v9) -------------------------------------------------------

const ConcurrencySchema = z.number().int().min(1).max(32);

/** MAC dari renderer: panjang dibatasi SEBELUM normalisasi; hasil parse sudah `AA:BB:CC:DD:EE:FF`. */
export const MacArgSchema = z
  .string()
  .max(32)
  .transform((value, ctx) => {
    const mac = normalizeMac(value);
    if (mac === null) {
      ctx.addIssue({ code: 'custom', message: 'MAC tidak valid' });
      return z.NEVER;
    }
    return mac;
  });

/** Perbaikan jaringan yang dikonfirmasi operator (satu-satunya hal yang boleh dijalankan `network.apply`). */
const NetworkFixSchema = z.enum(['add', 'fix-prefix', 'disable-dhcp']);

/** MAC adapter bentuk Windows (`AA-BB-CC-DD-EE-FF`, huruf besar); disimpan apa adanya di pengaturan. */
const WindowsMacSchema = z.string().regex(/^[0-9A-F]{2}(-[0-9A-F]{2}){5}$/);

/** Konfirmasi perbaikan (keputusan 36 dan 37): objek ketat, tepat empat bidang. */
const NetworkApplyRequestSchema = z.strictObject({
  fix: NetworkFixSchema,
  adapterMac: WindowsMacSchema,
  computerIp: z
    .string()
    .max(15)
    .refine((v) => isIpv4(v), 'IP komputer harus alamat IPv4'),
  prefixLength: z.number().int().min(1).max(32),
});

/** IPv4 ketat atau kosong (kosong = tak ada IP yang dikecualikan); nama host tidak diterima. */
const ExcludeIpSchema = z
  .string()
  .max(15)
  .refine((v) => v === '' || isIpv4(v), 'Exclude IP harus alamat IPv4 atau kosong');

export const MultiStartSchema = z.strictObject({
  firmwareCode: plain(100),
  brandId: plain(100).optional(),
  concurrency: ConcurrencySchema,
  // Diterima dan diabaikan (UI lama masih mengirimnya); proses utama mengisinya dari IP komputer di bundel.
  excludeIp: ExcludeIpSchema.optional(),
  autoInject: z.boolean(),
  target: z.strictObject({
    itemId: plain(100),
    itemLabel: plain(200, 0),
    buId: plain(100),
    buLabel: plain(200, 0),
    locationId: plain(100),
    locationLabel: plain(200, 0),
  }),
});

// Kredensial manual (satu-satunya skema multi yang memuat sandi). Keduanya wajib terisi.
export const MultiCredentialSchema = z.strictObject({
  username: UsernameSchema,
  password: plain(256, 1),
});

/** Kredensial untuk antrean bersama (jembatan v17): skema yang sama dengan `multi.addCredential`. */
export const CredentialAddSchema = MultiCredentialSchema;

/** Hasil scan OCR untuk antrean bersama (jembatan v32): ketat dan terpisah dari `CredentialAddSchema`. */
export const CredentialAddScanSchema = z.strictObject({
  username: UsernameSchema,
  password: plain(256, 1),
  seen: z.array(plain(256, 1)).max(SEEN_MAX),
  charset: z.enum(['upper', 'mixed']),
  source: z.enum(['ocr-computer', 'ocr-phone']),
});

/** ID entri antrean kredensial tambahan (Task 15); id 0 = bawaan profil Merk, bukan entri antrean, jadi minimal 1. */
export const CredentialIdSchema = z.number().int().min(1);

/** Ubah entri antrean kredensial (Task 15): batas sama dengan `MultiCredentialSchema`. */
export const CredentialUpdateSchema = z.strictObject({
  id: CredentialIdSchema,
  username: UsernameSchema,
  password: plain(256, 1),
});

/** Sasaran penampil: merk tunggal atau MAC Multi. Objek ketat; renderer tak pernah mengirim URL atau IP. */
export const DeviceWebTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('single'), brandId: plain(100) }),
  z.strictObject({ kind: z.literal('multi'), mac: MacArgSchema }),
]);

/** Sasaran terminal: router jump, perangkat mode Tunggal (merk), atau perangkat Multi (MAC). */
export const TerminalTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('router') }),
  ...DeviceWebTargetSchema.options,
]);
export type TerminalTarget = z.input<typeof TerminalTargetSchema>;

const TerminalSizeSchema = z.number().int().min(1).max(1000);
export const TerminalOpenSchema = z.strictObject({
  id: InjectIdSchema,
  target: TerminalTargetSchema,
  cols: TerminalSizeSchema,
  rows: TerminalSizeSchema,
});
export type TerminalOpenRequest = z.input<typeof TerminalOpenSchema>;

export type TerminalReason =
  /** Ditutup operator, diganti sesi lain, atau ditutup aplikasi. */
  | 'closed'
  /** Perangkat menutup sesi (mis. `exit` atau reboot). */
  | 'ended'
  | 'auth-failed'
  | 'unreachable'
  | 'login-prompt'
  /** Perangkat sedang di-inject. */
  | 'blocked'
  /** Tak ada bundel, profil, atau perangkat untuk sasaran itu. */
  | 'unavailable';

export interface TerminalStatusDto {
  id: string;
  state: 'connecting' | 'connected' | 'closed';
  reason?: TerminalReason;
}

export interface TerminalDataDto {
  id: string;
  data: Uint8Array;
}

const RectSize = z.number().int().min(0).max(20000);
// Posisi boleh negatif: pada tata letak satu kolom badan penampil ikut tergulir dan dapat berada di atas tepi jendela.
// Proses utama menjepitnya ke area konten.
const RectPosition = z.number().int().min(-20000).max(20000);
/** Kotak penampil dalam piksel CSS: x dan y bilangan bulat -20000..20000, lebar dan tinggi 0..20000. */
export const DeviceWebRectSchema = z.strictObject({
  x: RectPosition,
  y: RectPosition,
  width: RectSize,
  height: RectSize,
});

// --- Skema terapkan selisih router jump, langkah 3 (jembatan v18) -------------------------

/** Maks. field RouterOS per `payload`/`expectedActual` dalam satu `ApplyStep` (lihat `apply-plan.ts`: paling banyak
 *  sekitar lima field apa adanya per jenis objek; batas ini jauh di atasnya, hanya menjaga agar renderer tak mengirim
 *  objek sembarang berukuran besar). */
const ROUTER_OS_FIELDS_MAX = 20;
/** Maks. `ApplyStep` per rencana penerapan (router jump yang ditangani fitur ini hanya 6 jenis objek, biasanya puluhan
 *  entri; batas ini jauh di atas kebutuhan nyata). */
const ROUTER_SYNC_PLAN_MAX = 500;
/** Catatan berkas dibatasi 60.000 karakter (sekitar 750 berkas), masing-masing dapat meninggalkan `.qc-part`. */
const ROUTER_FILE_PLAN_MAX = 2000;

/** Field RouterOS apa adanya (nama field -> nilai mentah) untuk `ApplyStep.payload`/`expectedActual`/`pool.ranges`
 *  sub-struktur: dibatasi panjang dan jumlah entrinya, tanpa karakter kontrol pada nama maupun nilai. Nilai boleh
 *  kosong (mis. `ranges` yang belum terhitung, lihat `buildApplyPlan`). */
const RouterOsFieldsSchema = z
  .record(plain(64), plain(512, 0))
  .refine((obj) => Object.keys(obj).length <= ROUTER_OS_FIELDS_MAX, 'Terlalu banyak field');

/**
 * `.id` RouterOS opak (format `*<heksadesimal>`, sama dengan `ID_PATTERN` di `apply-client.ts` -- tidak diimpor dari
 * sana karena modul itu proses utama/Electron-free TAPI milik `desktop/`, sedangkan skema ini di `countrylock/`
 * dipakai juga oleh renderer/preload; duplikasi pola kecil ini sengaja, bukan kebetulan menyimpang). Id yang tak
 * cocok tetap aman walau lolos di sini: `applyStep` proses utama menolaknya sendiri sebelum menulis apa pun
 * (gagal tertutup, K7) -- skema ini hanya penyaring awal di tepi renderer.
 */
const ApplyActualIdSchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^\*[0-9A-Za-z]+$/, 'Id RouterOS tidak valid');

const ApplyPoolSchema = z.strictObject({
  // `POOL_NAME_MAX` (`./router/apply-plan`) adalah SATU-SATUNYA sumber batas ini -- `resolvePoolName` (K15)
  // memangkas nama sintesisnya sendiri ke angka yang sama, jadi kedua sisi tak diam-diam menyimpang.
  name: plain(POOL_NAME_MAX),
  ranges: plain(512, 0),
  expectedActual: z.strictObject({ ranges: plain(512, 0) }).optional(),
});

export const ApplyOpSchema = z.enum(['add', 'update', 'remove']);
export const ApplyObjectTypeSchema = z.enum([
  'bridge',
  'address',
  'dhcpServer',
  'dhcpNetwork',
  'nat',
  'pool',
]);

/**
 * `ApplyStep` (`@countrylock/router`, Task 3): renderer membangunnya sendiri lewat `buildApplyPlan` (murni) atas
 * `diff`/`actual` hasil `routerSync.readDiff`, menampilkannya untuk ditinjau operator, lalu mengirim persis `steps`
 * yang disetujui ke `routerSync.backupAndApply` -- tetap divalidasi di sini karena renderer tidak tepercaya dan
 * langkah ini menulis ke router jump nyata.
 */
export const ApplyStepSchema = z.strictObject({
  op: ApplyOpSchema,
  type: ApplyObjectTypeSchema,
  key: plain(256),
  actualId: ApplyActualIdSchema.optional(),
  payload: RouterOsFieldsSchema,
  expectedActual: RouterOsFieldsSchema.optional(),
  pool: ApplyPoolSchema.optional(),
});

export const RouterSyncPlanSchema = z.array(ApplyStepSchema).max(ROUTER_SYNC_PLAN_MAX);

const RouterFileSizeSchema = z.number().int().nonnegative();
/** Rencana berkas yang ditinjau; proses utama tetap mencocokkannya dengan hitungannya sendiri. */
export const RouterFilePlanSchema = z.strictObject({
  send: z
    .array(
      z.strictObject({
        path: plain(256),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        size: RouterFileSizeSchema,
        replaces: RouterFileSizeSchema.nullable(),
      }),
    )
    .max(ROUTER_FILE_PLAN_MAX),
  remove: z.array(plain(256)).max(ROUTER_FILE_PLAN_MAX),
  clean: z.boolean(),
});

// Rotasi interface Mode Tunggal (jembatan v19).
const InterfaceNameSchema = z.string().regex(SAFE_INTERFACE_NAME);
const BrandIdSchema = z.string().min(1).max(BRAND_ID_MAX);
const RouterModeSchema = z.enum(['single', 'multi']);
const RouterPasswordSchema = z.string().max(128);
const RouterSerialSchema = z.string().min(1).max(100);

const AppVersionArg = z
  .string()
  .max(64)
  .regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);

/**
 * Skema argumen per kanal (tuple: argumen berlebih ditolak). Dipegang di sini agar proses utama
 * tak perlu mengimpor zod sendiri dan agar kontrak serta validasinya satu tempat.
 */
export const BRIDGE_ARGS = {
  devicePing: z.tuple([HostSchema]),
  deviceReadInfo: z.tuple([DeviceRequestSchema]),
  deviceReadRouterInfo: z.tuple([RouterDeviceRequestSchema]),
  injectRun: z.tuple([InjectRequestSchema]),
  injectCancel: z.tuple([InjectIdSchema]),
  injectActive: z.tuple([]),
  injectPending: z.tuple([]),
  injectAck: z.tuple([z.array(InjectIdSchema).max(100)]),
  pendingList: z.tuple([]),
  pendingAdd: z.tuple([PendingEntrySchema]),
  pendingRemove: z.tuple([SerialArgSchema]),
  draftLoad: z.tuple([]),
  draftSave: z.tuple([DraftRowsSchema]),
  authStatus: z.tuple([]),
  authLogin: z.tuple([]),
  authLogout: z.tuple([]),
  authRequestAccess: z.tuple([]),
  uiReload: z.tuple([]),
  catalogGet: z.tuple([]),
  catalogRefresh: z.tuple([]),
  catalogStatus: z.tuple([]),
  bundleGet: z.tuple([]),
  bundleApply: z.tuple([]),
  bundleSync: z.tuple([z.strictObject({ force: z.boolean() })]),
  bundleStatus: z.tuple([]),
  networkStatus: z.tuple([]),
  networkCheck: z.tuple([]),
  networkApply: z.tuple([NetworkApplyRequestSchema]),
  networkSetAdapter: z.tuple([z.union([z.null(), WindowsMacSchema])]),
  networkBypass: z.tuple([]),
  routerStatus: z.tuple([]),
  // S-1/I-2 (re-review putaran 2): `manual` opsional dan aditif -- argumen hilang/`undefined` berarti TANPA
  // niat manual (lihat dokumentasi `QcBridge.router.check` di atas). Objek ketat: tak ada field lain diterima.
  routerCheck: z.tuple([z.strictObject({ manual: z.boolean() }).optional()]),
  routerSyncReadDiff: z.tuple([]),
  routerSyncBackupAndApply: z.union([
    z.tuple([RouterSyncPlanSchema]),
    z.tuple([RouterSyncPlanSchema, RouterFilePlanSchema]),
  ]),
  routerRotationInterfaces: z.tuple([]), // tanpa brandId -- daftar interface tak bergantung Merk
  routerRotationCandidates: z.tuple([BrandIdSchema]),
  // 64 adalah pilihan implementer: router jump wajar punya puluhan port fisik maksimal, bukan ratusan.
  routerRotationSetCandidates: z.tuple([BrandIdSchema, z.array(InterfaceNameSchema).max(64)]),
  routerRotationSwitchTo: z.tuple([BrandIdSchema, InterfaceNameSchema]),
  routerRotationMoveTo: z.tuple([
    BrandIdSchema,
    BrandIdSchema,
    InterfaceNameSchema,
    z.string().min(1).max(300),
  ]),
  routerRotationStatus: z.tuple([BrandIdSchema]),
  routerModeStatus: z.tuple([BrandIdSchema, RouterModeSchema]),
  routerModeApply: z.tuple([
    BrandIdSchema,
    RouterModeSchema,
    // Kosong = mode Multi, yang memakai semua port.
    z.array(InterfaceNameSchema).max(64),
  ]),
  routerSetupInspect: z.tuple([RouterPasswordSchema]),
  routerSetupEnableAdvanced: z.tuple([RouterPasswordSchema, RouterSerialSchema]),
  routerSetupRun: z.tuple([RouterPasswordSchema, RouterSerialSchema]),
  routerSetupDeviceMode: z.tuple([]),
  routerSetupRequestAdvanced: z.tuple([]),
  terminalOpen: z.tuple([TerminalOpenSchema]),
  // Bukan `plain()`: ketikan terminal memuat karakter kontrol (Enter, Esc, Ctrl+C).
  terminalWrite: z.tuple([InjectIdSchema, z.string().min(1).max(TERMINAL_WRITE_MAX)]),
  terminalResize: z.tuple([InjectIdSchema, TerminalSizeSchema, TerminalSizeSchema]),
  terminalClose: z.tuple([InjectIdSchema]),
  deviceWebOpen: z.tuple([DeviceWebTargetSchema]),
  deviceWebReload: z.tuple([]),
  deviceWebClose: z.tuple([]),
  deviceWebSetBounds: z.tuple([DeviceWebRectSchema]),
  deviceWebSetVisible: z.tuple([z.boolean()]),
  deviceWebStatus: z.tuple([]),
  deviceWebOpenExternal: z.tuple([]),
  credentialAdd: z.tuple([CredentialAddSchema]),
  credentialAddScan: z.tuple([CredentialAddScanSchema]),
  credentialStatus: z.tuple([]),
  credentialList: z.tuple([]),
  credentialUpdate: z.tuple([CredentialUpdateSchema]),
  credentialRemove: z.tuple([CredentialIdSchema]),
  credentialTry: z.tuple([CredentialTrySchema]),
  ocrLinkIdentity: z.tuple([]),
  ocrLinkRotate: z.tuple([]),
  routerPortInspect: z.tuple([]),
  routerPortAdd: z.tuple([RouterPortAddSchema]),
  multiStart: z.tuple([MultiStartSchema]),
  multiStop: z.tuple([]),
  multiScan: z.tuple([]),
  multiSetConcurrency: z.tuple([ConcurrencySchema]),
  multiSetAutoInject: z.tuple([z.boolean()]),
  multiInjectDevice: z.tuple([MacArgSchema]),
  multiCancelDevice: z.tuple([MacArgSchema]),
  multiInjectAll: z.tuple([]),
  multiStopQueue: z.tuple([]),
  multiCancelAll: z.tuple([]),
  multiAddCredential: z.tuple([MultiCredentialSchema]),
  multiSetBlocked: z.tuple([z.union([z.null(), plain(200)])]),
  multiSetRegistered: z.tuple([z.array(SerialArgSchema).max(DRAFT_MAX_ROWS)]),
  multiSnapshot: z.tuple([]),
  multiPendingEvents: z.tuple([]),
  multiAckInjected: z.tuple([z.array(InjectIdSchema).max(MULTI_ACK_MAX)]),
  multiOpenWeb: z.tuple([MacArgSchema]),
  appVersion: z.tuple([]),
  appUpdate: z.union([z.tuple([]), z.tuple([AppVersionArg])]),
  appCheck: z.tuple([]),
  appDownload: z.union([z.tuple([]), z.tuple([AppVersionArg])]),
  appInstall: z.tuple([]),
  appState: z.tuple([]),
  appReportUnsaved: z.tuple([
    z
      .object({
        unsaved: z.boolean(),
        writing: z.boolean(),
        dialog: z.boolean(),
        autoInject: z.boolean(),
      })
      .strict(),
  ]),
  appOpenDownloads: z.tuple([]),
} as const satisfies Record<keyof typeof BRIDGE_CHANNELS, z.ZodType>;

// --- Teks progres aman untuk renderer ------------------------------------------------------

const ESC = 0x1b;

function isCsiParam(code: number): boolean {
  return code >= 0x30 && code <= 0x3f;
}
function isIntermediate(code: number): boolean {
  return code >= 0x20 && code <= 0x2f;
}

/**
 * Membuang urutan escape terminal (CSI, OSC, escape dua karakter) dan karakter kontrol dari teks
 * yang berasal dari shell perangkat; CR/LF/TAB menjadi satu spasi. Dipanggil SEBELUM menyamarkan
 * sandi: urutan ANSI yang disisipkan di tengah sandi tak boleh membuat penyamaran terlewat.
 */
export function stripTerminalControl(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === ESC) {
      const next = text.charCodeAt(i + 1);
      if (next === 0x5b /* [ */) {
        i += 2;
        while (i < text.length && isCsiParam(text.charCodeAt(i))) i += 1;
        while (i < text.length && isIntermediate(text.charCodeAt(i))) i += 1;
        if (i < text.length && text.charCodeAt(i) >= 0x40 && text.charCodeAt(i) <= 0x7e) i += 1;
      } else if (next === 0x5d /* ] */) {
        i += 2;
        while (i < text.length) {
          const c = text.charCodeAt(i);
          if (c === 0x07) {
            i += 1;
            break;
          }
          if (c === ESC && text.charCodeAt(i + 1) === 0x5c) {
            i += 2;
            break;
          }
          i += 1;
        }
      } else {
        i += 1;
        while (i < text.length && isIntermediate(text.charCodeAt(i))) i += 1;
        if (i < text.length) i += 1;
      }
      continue;
    }
    if (code === 0x0d && text.charCodeAt(i + 1) === 0x0a) {
      i += 1;
      continue;
    }
    if (code === 0x0a || code === 0x0d || code === 0x09) {
      out += ' ';
    } else if (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f)) {
      out += text[i];
    }
    i += 1;
  }
  return out;
}
