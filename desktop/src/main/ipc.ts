// Pendaftaran IPC proses utama (spek §6). Renderer TIDAK tepercaya: setiap argumen divalidasi zod
// sebelum menyentuh layanan, tidak ada kanal yang menerima jalur berkas, dan galat ke renderer tidak pernah memuat
// kata sandi (token dan sandi router tetap di proses utama; renderer hanya menerima `BundleDto` tanpa sandi router).
//
// Mode inject: `InjectRequest` selalu mode tunggal; mode Multi (jembatan v9) lewat kanal `multi*` ke `multi/host.ts`.

import type { ActiveInject } from '@countrylock/bridge-contract';
import {
  type AccessRequestResult,
  type ApplyObjectType,
  type ApplyPlanResult,
  type ApplyStep,
  type AppUpdateState,
  type AuthStatus,
  BRIDGE_ARGS,
  BRIDGE_CHANNELS,
  type BundleDto,
  type BundleStatus,
  type CatalogSnapshot,
  type CatalogStatus,
  type CredentialListDto,
  type CredentialStatusDto,
  type DeviceInfoResult,
  type DeviceWebStatus,
  type InjectProgressDto,
  type InjectRequest,
  type InjectResult,
  type NetworkApplyResponse,
  type NetworkStatus,
  type OcrLinkIdentityDto,
  type PingResult,
  type RotationResult,
  type RotationStatus,
  type RouterDiff,
  type RouterDiffOutcome,
  RouterFilePlanSchema,
  type RouterInfoResult,
  type RouterInterface,
  type RouterInventory,
  type RouterMode,
  type RouterModeResult,
  type RouterModeStatus,
  type RouterSetupInspection,
  type RouterSetupResult,
  type RouterStatus,
  RouterSyncPlanSchema,
  type UnsavedReport,
  type UpdateCheckResult,
  type UpdateDownloadResult,
  type UpdateNowResult,
} from '@countrylock/bridge-contract';
import { isCredentialFailure } from '@countrylock/credential-failure';
import {
  ALTERNATIVE_ATTEMPTS_MAX,
  type AttemptMemory,
  createAttemptMemory,
  pairKey,
} from '@countrylock/credentials/attempt-memory';
import type { AlternativeCandidate, ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import type { ConnectTarget, PingKind } from '@countrylock/inject-plan';
import type { AddResult, PendingEntry } from '@countrylock/pending';
// `buildApplyPlan` (Task 3): murni, tanpa I/O -- dipanggil di sini HANYA untuk menghitung `blockedBySelfConnection`
// (`routerSyncReadDiff`) dan untuk menolak langkah yang tak cocok dengan rencana yang SEHARUSNYA (`routerSyncBackupAndApply`,
// lihat komentar di sana); eksekusi REST nyatanya tetap `deps.routerSync.applyPlan` (Task 4, disuntik seperti I/O lain).
import {
  type BundleRouterFile,
  buildApplyPlan,
  type ModeGoal,
  type RouterFilePlan,
  type RouterFileSyncResult,
  type SetupGoal,
} from '@countrylock/router';
import type { Brand } from '@countrylock/script-template';
import {
  BUNDLE_ERROR_MESSAGES,
  BundleError,
  type BundleSession,
  toBundleDto,
} from './bundle/bundle-session';
import type { BundleSync } from './bundle/bundle-sync';
import type { CredentialAttempt } from './credentials/pool';
import { deviceMac, type RememberedCredentials } from './device/remembered-credentials';
import type { DeviceWebHost } from './device-web/host';
import { createInjectJournal } from './inject-journal';
import { createInjectRunner, findProfile, REASON_MESSAGES } from './inject-runner';
import { IpcError, parseArgs, sanitizeProgress } from './ipc-support';
import { MULTI_CHANNEL_KEYS, type MultiHost } from './multi/host';
import type { NetworkService } from './network/service';
// `resolveActiveMode` (langkah 4, G1): murni, dipakai SEBELUM `deps.routerSync.writeMarker` untuk menentukan
// field `mode` dari bridge aktif yang dibaca `deps.routerSync.readBridgePortBridges` -- bukan I/O, jadi diimpor
// langsung (beda dari `applyPlan`/`writeBackup` yang disuntik lewat `routerSync` karena menyentuh router/disk nyata).
import { resolveActiveMode } from './router/apply-client';
import type { InjectPreflightRequest } from './router/inject-preflight';
import type { ModeService } from './router/mode-service';
import type { PortSetup } from './router/port-setup';
import type { Outcome, ProbeRouterOptions } from './router/rest-client';
// `RotationService` (task 4): layanan rotasi interface Mode Tunggal, disuntik di sini SEPERTI `routerSync` (I/O
// router nyata) -- `options`/`routerKey`/`bridgeName` semuanya parameter PER PANGGILAN (Catatan butir 2 task 6),
// diresolusi `currentRouterOptions`/`currentBundleOptions` di bawah, bukan dependensi konstruksi `rotationService`.
import type { RotationService } from './router/rotation-service';
import type { RouterBackupInput } from './router/router-backup';
// `routerSyncOptionsFromBundle` (perbaikan final putaran whole-branch, C1): fungsi murni TUNGGAL yang menyusun
// opsi REST router dari bundel aktif -- dipakai di sini (jalur manual) DAN oleh `RouterServiceDeps.routerSyncOptionsOf`
// (`index.ts`, jalur silent-write) agar keduanya tak pernah menyimpang diam-diam. Lihat dokumentasinya di `router-sync.ts`.
import { type RouterSyncOptions, routerSyncOptionsFromBundle } from './router/router-sync';
import type { RouterService } from './router/service';
import type { SetupService } from './router/setup-service';
import type { HostKey, HostKeyOptions } from './ssh/host-key';
import type { InjectOptions, InjectOutcome } from './ssh/inject-session';
import type { TerminalHost } from './ssh/terminal-host';
import type { DraftStore } from './store/draft-store';
import type { SingleEventStore } from './store/multi-event-store';
import type { PendingStore } from './store/pending-store';

/** Sebagian kecil `IpcMainInvokeEvent` yang dipakai; memudahkan tes tanpa memuat `electron`. */
export interface IpcEventLike {
  senderFrame?: { url: string } | null;
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike, ...args: unknown[]) => unknown): void;
}

export interface IpcDeps {
  ipcMain: IpcMainLike;
  /** Bundel aktif yang dibagi dengan runner Multi dan host Multi (satu muatan untuk semuanya). */
  bundles: BundleSession;
  /** Sinkron bundel dari server (token hanya di proses utama). */
  bundleSync: Pick<BundleSync, 'refresh' | 'status'>;
  ping(host: string, timeoutMs: number): Promise<{ ok: boolean; kind: PingKind }>;
  readDeviceInfo(brand: Brand, conn: ConnectTarget): Promise<DeviceInfoResult>;
  readRouterInfo(conn: ConnectTarget): Promise<RouterInfoResult>;
  fetchHostKey(opts: HostKeyOptions): Promise<HostKey>;
  runInject(opts: InjectOptions): Promise<InjectOutcome>;
  pending: PendingStore;
  /** Hasil inject Tunggal yang belum dicatat renderer (jembatan v31). */
  injectEvents: Pick<SingleEventStore, 'add' | 'list' | 'ack'>;
  /** Keadaan inject Tunggal yang sedang berjalan ke renderer (`INJECT_ACTIVE_EVENT`). */
  emitInjectActive(active: ActiveInject | null): void;
  /** Draft Catat Serial Number (jembatan v8): snapshot tunggal; galatnya sampai ke renderer apa adanya. */
  draft: DraftStore;
  /** Host mode Multi-Device (jembatan v9); argumen kanal `multi*` sudah divalidasi di sini sebelum sampai ke host. */
  multi: MultiHost;
  /**
   * Kolam kredensial tambahan bersama Multi (jembatan v17). `add` meneruskan ke engine Multi (sehingga perangkat yang
   * menolak dicoba ulang dan jumlahnya terpancar); `candidates`/`touch` dipakai jalur Tunggal tanpa kredensial dari
   * renderer. `list`/`update`/`remove` (Task 15) MEMUAT sandi ASLI apa adanya ke/dari renderer (keputusan pemilik
   * produk 2026-12-07: kolam ini bukan rahasia akun, operator boleh melihat dan menyunting sandi router/perangkat
   * tersimpan) — `ipc.ts` hanya meneruskan, keputusan "held" (dipegang, ditolak ubah/hapus) PER-ID (butir 71) ada
   * di sisi deps nyata (`desktop/src/main/credentials/pool.ts`). `holdSingleAttempt`/`releaseSingleAttempt`
   * (butir 71) ditandai di sekeliling SETIAP percobaan kredensial jalur Tunggal (satu per waktu, berurutan) di
   * `runInjectRequest` di bawah.
   */
  /** Kredensial terbukti dari sesi mana pun (terenkripsi di disk); tanpa ini tak ada yang diingat. */
  remembered?: RememberedCredentials;
  /** MAC dari tabel ARP komputer, untuk mengingat sandi per perangkat. */
  computerArp?(ip: string): Promise<string | null>;
  credentials: {
    add(cred: { username: string; password: string }): void;
    addScan(entry: ScanEntry): ScanOutcome;
    count(): number;
    candidates(base: { username: string; password: string } | null): CredentialAttempt[];
    touch(id: number): void;
    report(
      id: number,
      password: string,
      result: 'trying' | 'rejected' | 'success' | 'released',
      serial?: string,
      username?: string,
    ): boolean;
    nextAlternative(tried: ReadonlySet<string>): AlternativeCandidate | null;
    list(): Promise<CredentialListDto[]>;
    update(id: number, cred: { username: string; password: string }): Promise<boolean>;
    remove(id: number): Promise<boolean>;
    /** Semua pasangan milik satu entri (utama, asli, alternatif, ditolak); untuk membersihkan ingatan penolakan. */
    pairs(id: number): Array<{ username: string; password: string }>;
    holdSingleAttempt(id: number): void;
    releaseSingleAttempt(): void;
  };
  /**
   * Layanan jaringan komputer (jembatan v14). `heldReason()` juga menjadi gerbang `injectRun`: keadaannya hidup di proses
   * utama, jadi penegakannya di sini, bukan hanya di renderer.
   */
  network: Pick<
    NetworkService,
    'status' | 'check' | 'apply' | 'setAdapter' | 'bypass' | 'heldReason'
  >;
  /** Layanan router jump, hanya-baca (jembatan v15). Hanya `RouterStatus` (tanpa sandi) yang sampai ke renderer. */
  router: Pick<RouterService, 'status' | 'check'>;
  /**
   * Terapkan selisih router jump, langkah 3 (jembatan v18). `readAndDiff` (Task 2), `applyPlan` (Task 4), dan
   * `writeBackup` (Task 5) disuntik di sini SEPERTI `fetchHostKey`/`runInject` di atas (REST router dan berkas lokal
   * nyata, agar tes dapat memalsukannya tanpa router/filesystem sungguhan) -- bukan diimpor dan dipanggil langsung,
   * walau modul sumbernya sendiri bebas Electron. `userDataDir` (`app.getPath('userData')`) dan `emitProgress`
   * (`webContents.send(ROUTER_SYNC_PROGRESS_EVENT, ...)`) mengikuti pola `emitProgress` inject tunggal di bawah --
   * hanya `index.ts` yang menyentuh Electron untuk keduanya.
   */
  routerSync: {
    readAndDiff(
      options: RouterSyncOptions,
    ): Promise<
      | { ok: true; diff: RouterDiff; files: RouterFilePlan; inventory: RouterInventory }
      | { ok: false; outcome: RouterDiffOutcome }
    >;
    /** Mengirim berkas `/temp` yang disetujui operator (`file-sync.ts`); tak pernah melempar. */
    syncFiles(options: {
      host: string;
      username: string;
      password: string;
      files: BundleRouterFile[];
      approved: RouterFilePlan;
    }): Promise<RouterFileSyncResult>;
    applyPlan(
      options: ProbeRouterOptions,
      plan: ApplyStep[],
      onProgress: (done: ApplyStep[], remaining: ApplyStep[]) => void,
    ): Promise<ApplyPlanResult>;
    writeBackup(input: RouterBackupInput): Promise<{ path: string }>;
    /**
     * Langkah 4 (G1), mode-detection: satu `GET /interface/bridge/port` ringan untuk tahu bridge mana yang
     * sedang memegang port AKTIF -- dipakai menentukan `mode` penanda SEBELUM `writeMarker` dipanggil. Kegagalan
     * (transport atau status tak terduga) TIDAK menggagalkan penulisan penanda: pemanggil (handler
     * `routerSyncBackupAndApply`) memperlakukannya sebagai "mode belum dapat ditentukan" (`mode: ''`), bukan
     * kegagalan -- penanda struktural (G1) tak boleh gagal hanya karena mode belum dapat ditentukan.
     */
    readBridgePortBridges(
      options: ProbeRouterOptions,
    ): Promise<{ ok: true; bridges: string[] } | { ok: false; outcome: Outcome }>;
    /**
     * Penanda `qc-state` (langkah 4, G1): dipanggil TEPAT setelah `applyPlan` di handler `routerSyncBackupAndApply`
     * sukses TOTAL (`failedAt: null` DAN tanpa langkah yang diblokir self-connection -- N1). Kegagalan `writeMarker`
     * TAK PERNAH menggagalkan respons apply itu sendiri ke renderer: apply sendiri sudah sukses, penanda hanyalah
     * pencatatan tambahan di router -- ditangkap dan dicatat saja (lihat handler), tak pernah `throw`.
     */
    writeMarker(
      options: ProbeRouterOptions,
      marker: { bundle: number; routerHash: string; mode: string },
      now: () => string,
    ): Promise<{ ok: true } | { ok: false; outcome: Outcome }>;
    userDataDir: string;
    emitProgress(done: ApplyStep[], remaining: ApplyStep[]): void;
  };
  /**
   * Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan): pindah port aktif ke router jump tanpa
   * colok-cabut kabel. Layanan ITU SENDIRI tak tahu Merk/bundel -- `options`/`routerKey`/`bridgeName` selalu
   * diteruskan proses utama sebagai argumen PER PANGGILAN (Catatan butir 2 task 6), diresolusi fresh lewat
   * `currentRouterOptions`/`currentBundleOptions` di bawah (kredensial router dapat berotasi kapan saja).
   */
  rotationService: RotationService;
  /** Mode router Tunggal/Multi (jembatan v23). */
  modeService: Pick<ModeService, 'status' | 'apply'>;
  /** Opsi REST, identitas router, dan sasaran mode dari bundel aktif; `null` = tak ada atau router tak terbaca. */
  currentModeOptions(
    brandId: string,
    mode: RouterMode,
  ): Promise<{ options: ProbeRouterOptions; routerKey: string; goal: ModeGoal } | null>;
  /** Setup router dari pabrik (jembatan v23). */
  setupService: SetupService;
  /** Sasaran setup dari bundel aktif, atau alasan tak dapat dihitung. */
  currentSetupGoal(): SetupGoal | 'no-bundle' | 'unsupported-bundle';
  /** Port tanpa alamat IP -> bridge komputer (jembatan v26). */
  portSetup: PortSetup;
  /**
   * Alasan inject tidak boleh jalan menurut keadaan router saat ini, atau `null`. `ip` = `null` saat Mulai Multi
   * (belum ada perangkat). Inject Multi per perangkat diperiksa `multi/host.ts` lewat fungsi yang sama.
   */
  injectPreflight(request: InjectPreflightRequest): Promise<string | null>;
  /**
   * Opsi REST router dari bundel Country Lock AKTIF, TANPA Merk (dipakai HANYA `routerRotationInterfaces`,
   * daftar interface fisik tak bergantung profil Merk). `null` = tak ada bundel aktif ATAU router tak
   * terjangkau (identitas gagal diresolusi) -- lihat `resolveRouterKey`/`resolveOptions` di `index.ts`.
   */
  currentRouterOptions(): Promise<ProbeRouterOptions | null>;
  /**
   * Opsi REST router + `routerKey` (identitas router, Catatan Implementer butir 3 -- BUKAN IP) + `bridgeName`
   * (bridge Mode Tunggal PROFIL `brandId` ini) dari bundel Country Lock AKTIF. `null` = tak ada bundel aktif,
   * `brandId` tak cocok profil mana pun, ATAU router tak terjangkau.
   */
  currentBundleOptions(
    brandId: string,
  ): Promise<{ options: ProbeRouterOptions; routerKey: string; bridgeName: string } | null>;
  /**
   * Penampil web perangkat (jembatan v16). Renderer hanya mengirim sasaran dan kotak letak; URL ditentukan host dari bundel
   * dan snapshot Multi, dan hanya `DeviceWebStatus` (tanpa URL penuh atau isi halaman) yang kembali ke renderer.
   */
  deviceWeb: Pick<
    DeviceWebHost,
    'open' | 'reload' | 'openExternal' | 'close' | 'setBounds' | 'setVisible' | 'status'
  >;
  /** Identitas dan epoch sambungan OCR ponsel (jembatan v33). */
  ocrLink: {
    identity(): OcrLinkIdentityDto;
    rotate(): void;
  };
  /** Terminal SSH (jembatan v29): alamat, sandi, dan blokir inject diputuskan host di proses utama. */
  terminal: Pick<TerminalHost, 'open' | 'write' | 'resize' | 'close'>;
  /** Login desktop (token hanya di proses utama; renderer hanya menerima `AuthStatus`). */
  auth: {
    status(): AuthStatus;
    start(): Promise<void>;
    logout(): void;
    requestAccess(): Promise<AccessRequestResult>;
  };
  /**
   * Katalog Tipe offline (potret tersimpan + sinkron). Hanya data katalog dan status yang sampai ke renderer: tanpa token,
   * alamat server, atau jalur berkas.
   */
  catalog: {
    snapshot(): CatalogSnapshot | null;
    status(): CatalogStatus;
    refresh(): Promise<CatalogStatus>;
  };
  /** Menerapkan bundel UI siap dan memuat ulang jendela (proses utama yang memutuskan boleh/tidaknya). */
  ui: { reload(): Promise<boolean | undefined> };
  /**
   * Pembaruan aplikasi untuk layar penahan (jembatan v10). `update()` mengembalikan hasil terkontrol (tanpa dialog);
   * `openDownloads()` membuka halaman unduhan di peramban sistem dengan alamat dari pengaturan (bukan dari renderer).
   */
  app: {
    version(): string;
    update(expectedVersion?: string): Promise<UpdateNowResult>;
    openDownloads(): Promise<void>;
    check(): Promise<UpdateCheckResult>;
    download(expectedVersion?: string): Promise<UpdateDownloadResult>;
    install(): UpdateNowResult;
    state(): AppUpdateState;
    reportUnsaved(report: UnsavedReport): void;
  };
  /** Kirim progres ke renderer (`webContents.send(INJECT_PROGRESS_EVENT, ...)`). */
  emitProgress(event: { id: string } & InjectProgressDto): void;
  /**
   * Dipanggil saat inject terakhir yang berjalan selesai (berhasil, gagal, atau dibatalkan);
   * proses utama memakainya untuk melepas pemuatan halaman yang ditunda selama inject.
   */
  onInjectIdle?(): void;
  /**
   * Dipanggil segera setelah inject tunggal ditandai berjalan (sebelum bundel/host key diproses dan sebelum progres
   * pertama); proses utama memakainya untuk langsung menyembunyikan penampil perangkat itu.
   */
  onInjectStart?(): void;
  /**
   * Dipanggil TEPAT SEKALI setiap kali klaim `acquireRouterWrite()` dilepas lewat `releaseRouterWrite()` --
   * SATU titik dipakai KEDUA jalur yang mengklaim `routerApplyInFlight` (manual `routerSyncBackupAndApply` di
   * bawah, DAN silent-write C1 di `router/service.ts` lewat `RouterServiceDeps.releaseRouterWrite` yang membungkus
   * method yang SAMA, lihat `IpcHandle.releaseRouterWrite` dan definisi `releaseRouterWrite()` di closure
   * `registerIpc`). Penting #1 (re-review putaran 2, diperbaiki putaran 3): SEBELUMNYA hanya `finally` handler
   * manual yang memanggil ini SETELAH `releaseRouterWrite()`, sehingga jalur silent (yang melepas flag lewat
   * `releaseRouterWrite()` yang sama tapi tak lewat handler itu) melepas flag TANPA memicu sinyal idle --
   * navigasi yang tiba selama jendela sempit itu tertahan sampai ada apply manual lain. Kini dipanggil DI DALAM
   * `releaseRouterWrite()` sendiri sehingga kedua jalur otomatis memicunya. Tanpa ini, `qc://` deep-link atau
   * handoff yang tiba SELAMA apply berjalan (ditahan gerbang K13 di `reload-gate`) tak pernah dilepas lagi setelah
   * apply selesai, karena `onInjectIdle` hanya menyala saat inject (bukan apply) berhenti -- proses utama memasang
   * body yang SAMA dengan `onInjectIdle` di sini.
   */
  onRouterApplyIdle?(): void;
  /** Task 14 memasang pemeriksaan asal pengirim (hanya `app://qc`); bila ada dan false, ditolak. */
  isTrustedSender?(event: IpcEventLike): boolean;
}

const PING_TIMEOUT_MS = 1000;

/**
 * Galat penyimpanan draft: hanya pesan buatan sendiri (berkas draft rusak) yang diteruskan ke renderer agar pengguna tahu
 * kenapa inject diblokir; selebihnya pesan generik (tanpa isi galat SQLite).
 */
function draftSafe<T>(action: () => T, fallback: string): T {
  try {
    return action();
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    throw new IpcError(
      /^(Draft tersimpan rusak|Berkas draft rusak)/.test(message) ? message : fallback,
    );
  }
}

export interface IpcHandle {
  /** Ada inject yang berjalan (tunggal ATAU Multi): pengelola bundel UI dan penjaga muat ulang memakainya. */
  isInjecting(): boolean;
  /** Hanya inject mode tunggal. */
  isSingleInjecting(): boolean;
  /** Multi sedang meng-inject atau mengantre. */
  isMultiBusy(): boolean;
  /**
   * Penerapan router jump (langkah 3, `routerSyncBackupAndApply`) sedang menulis ke router -- K13/K14 (perbaikan
   * final putaran whole-branch). TERPISAH dari `isInjecting()` (TIDAK diubah oleh perbaikan ini, lihat K12/K13 di
   * `docs/superpowers/specs/2026-12-10-country-lock-router-terapkan-design.md` §8): dibaca titik "sibuk" lain di
   * `index.ts` yang punya konsekuensi menyela nyata bila dipicu persis saat apply sedang menulis (restart
   * auto-updater, `ui.reload`, promosi bundel Country Lock), DIAUDIT SATU PER SATU -- bukan `||` membabi buta ke
   * semua pemakai `isInjecting()` (sebagian, mis. status tampilan murni, tak punya konsekuensi yang sama).
   */
  isRouterApplying(): boolean;
  /** Adapter jaringan sedang diubah, termasuk jendela sebelum layanan menandai dirinya sibuk. */
  isNetworkApplying(): boolean;
  /** Membatalkan semua inject tunggal yang berjalan (pilihan "Hentikan" saat menutup jendela). */
  cancelInjects(): void;
  /** Selama `true`, `injectRun` menolak dengan `held` (perangkat belum tersentuh). */
  refuseInjects(on: boolean): void;
  /**
   * I-1 (re-review putaran 2): klaim `routerApplyInFlight` -- SATU-SATUNYA penjaga mutual exclusion untuk
   * SEMUA operasi tulis router (manual, `routerSyncBackupAndApply` di bawah, DAN silent-write C1 di
   * `router/service.ts`, lewat `RouterServiceDeps.acquireRouterWrite`/`releaseRouterWrite` yang disuntik
   * `index.ts` membungkus method INI, bukan salinan state terpisah). `true` = berhasil mengklaim (flag
   * disetel ke `true` SAAT INI, sebelum fungsi kembali -- tiada window di mana flag belum ter-set tapi
   * pemanggil sudah lanjut menulis); `false` = sudah dipegang jalur lain, batalkan, JANGAN menulis.
   */
  acquireRouterWrite(): boolean;
  /** Lepas klaim `acquireRouterWrite()` -- WAJIB dipanggil di `finally`, apa pun hasilnya (sukses/gagal/melempar). */
  releaseRouterWrite(): void;
  /**
   * Gerbang sibuk gabungan untuk rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan): `routerSyncBusy()`
   * (closure lokal `registerIpc`, SUDAH ADA -- inject/Multi/apply router lain/apply jaringan lain) diperiksa DULU,
   * klaim `acquireRouterWrite()` baru dicoba BELAKANGAN. Urutan ini WAJIB: klaim-dulu-lepas-bila-sibuk akan
   * memicu `onRouterApplyIdle` secara KELIRU pada setiap percobaan yang ditolak (lihat `releaseRouterWrite`).
   * `true` = berhasil mengklaim (pemanggil WAJIB `releaseRouterWrite()` di `finally`); `false` = ditolak, TANPA
   * klaim apa pun diambil.
   */
  canWriteRouter(): boolean;
}

export function registerIpc(deps: IpcDeps): IpcHandle {
  const running = new Map<string, AbortController>();
  const ATTEMPT_SESSIONS_MAX = 32;
  const attemptSessions = new Map<string, AttemptMemory>();

  /** Memori percobaan per `attemptSession` (maks. 32 sesi terakhir, LRU); tanpa sesi = memori sementara kosong. */
  function getAttemptMemory(sessionId: string | undefined): AttemptMemory {
    if (sessionId === undefined) return createAttemptMemory();
    const existing = attemptSessions.get(sessionId);
    if (existing) {
      attemptSessions.delete(sessionId);
      attemptSessions.set(sessionId, existing);
      return existing;
    }
    const created = createAttemptMemory();
    attemptSessions.set(sessionId, created);
    while (attemptSessions.size > ATTEMPT_SESSIONS_MAX) {
      const oldest = attemptSessions.keys().next().value;
      if (oldest === undefined) break;
      attemptSessions.delete(oldest);
    }
    return created;
  }

  /**
   * Ada inject yang berjalan (tunggal ATAU Multi) -- definisi SAMA dengan `IpcHandle.isInjecting()` di bawah
   * (dihitung di sini juga karena objek yang dikembalikan `registerIpc` belum ada saat handler didaftarkan).
   * Dipakai `routerSync*` (langkah 3): menulis konfigurasi router (bridge/DHCP Server/NAT) sementara sesi inject
   * memakai jaringan router yang sama dapat memutus koneksi atau mengubah lease DHCP di tengah proses, dan K1
   * (tanpa rollback otomatis) membuat kegagalan apply di tengah jalan memperparah itu selama inject masih berjalan.
   */
  const isInjectBusy = (): boolean => running.size > 0 || deps.multi.isInjecting();

  /**
   * Penerapan router jump (langkah 3) sedang menulis ke router (antara lulus pemeriksaan sibuk di
   * `routerSyncBackupAndApply` dan selesainya `writeBackup`+`applyPlan`, dibuang lewat `finally` apa pun
   * hasilnya) -- K12. Dibaca `injectRun` dan `multiStart` agar inject baru tak mulai PERSIS saat router yang
   * sama masih ditulis (arah sebaliknya dari `isInjectBusy`/`routerSyncBusy` di bawah).
   */
  let routerApplyInFlight = false;
  /** Sedang menghentikan kegiatan sebelum jendela ditutup. */
  let refusing = false;

  /**
   * I-1 (re-review putaran 2): bungkus `routerApplyInFlight = true`/`= false` menjadi fungsi yang dapat dipakai
   * dari LUAR `registerIpc` (lewat `IpcHandle.acquireRouterWrite`/`releaseRouterWrite`, diekspor di bawah) --
   * SATU-SATUNYA penjaga mutual exclusion untuk SEMUA operasi tulis router, manual (handler
   * `routerSyncBackupAndApply` di bawah, yang kini memanggil INI alih-alih menyetel `routerApplyInFlight`
   * langsung) DAN silent-write C1 (`router/service.ts`, lewat `RouterServiceDeps` yang disuntik `index.ts`).
   * Semantik SAMA PERSIS dengan penyetelan langsung yang ada sebelumnya: cek-lalu-set dalam SATU pemanggilan
   * sinkron (tiada `await` di antaranya), jadi tiada window di mana flag belum ter-set tapi pemanggil sudah
   * lanjut menulis.
   */
  function acquireRouterWrite(): boolean {
    if (routerApplyInFlight) return false;
    routerApplyInFlight = true;
    return true;
  }

  /**
   * Penting #1 (re-review putaran 2, perbaikan putaran 3): memanggil `deps.onRouterApplyIdle?.()` DI SINI (satu
   * tempat, dipakai KEDUA jalur lewat `acquireRouterWrite()`/`releaseRouterWrite()` yang sama) -- bukan di tiap
   * pemanggil -- supaya jalur silent-write C1 (`router/service.ts`, lewat `RouterServiceDeps` yang membungkus
   * method INI di `index.ts`) juga melepas gate idle lain (`reload-gate` deep-link/handoff, promosi bundel,
   * auto-updater) persis seperti jalur manual `routerSyncBackupAndApply` di bawah. SEBELUMNYA hanya `finally`
   * handler manual yang memanggil `deps.onRouterApplyIdle?.()` setelah `releaseRouterWrite()`, sehingga klaim/
   * lepas dari jalur silent (yang TIDAK lewat handler itu) melepas flag TANPA memicu sinyal idle -- navigasi yang
   * tiba selama jendela sempit itu tertahan sampai ada apply manual lain. Pemanggil manual (`finally` di bawah)
   * TIDAK lagi memanggilnya sendiri agar tidak terpicu DUA KALI untuk jalur itu.
   *
   * Minor #4 (re-review putaran 2, catatan, putaran perbaikan 3): fungsi ini melepas flag TANPA token
   * kepemilikan (`= false` tanpa syarat) -- aman SEKARANG karena hanya dua pemanggil (manual, silent-write C1)
   * yang masing-masing melepas klaimnya SENDIRI, tapi rapuh bila nanti ada pemanggil KETIGA (pemanggil B dapat
   * melepas klaim yang sedang dipegang pemanggil A). Asumsi: hanya dipanggil oleh pemegang klaim aktif; tanpa
   * sistem token/lock-ownership (sengaja TIDAK dibangun -- over-engineering untuk dua pemanggil yang ada
   * sekarang, YAGNI) -- tinjau ulang bila pemanggil ketiga ditambahkan.
   */
  function releaseRouterWrite(): void {
    routerApplyInFlight = false;
    // M-1 (re-review putaran 3, putaran perbaikan 4): galat callback idle DIISOLASI -- dicatat, tak dilempar ulang.
    // Tanpa ini galatnya jatuh ke `catch` jalur silent (`router/service.ts`) dan tercatat sebagai percobaan gagal
    // padahal penanda SUDAH tertulis, atau (jalur manual) menutupi nilai kembali/galat asli
    // `routerSyncBackupAndApply`. Flag sudah dilepas di atas, jadi kunci tak macet apa pun isi callback.
    // Callback tetap dipanggil SINKRON (sengaja tak ditunda): reentrancy ke `router/service.ts` dijaga di sisi
    // layanan (gerbang `stale()` terakhir, I-1 putaran 4).
    try {
      deps.onRouterApplyIdle?.();
    } catch (error) {
      console.error('[routerSync] sinyal idle router gagal:', String(error).slice(0, 200));
    }
  }

  /**
   * Dipakai KHUSUS `routerSync*` (bukan `isInjectBusy` di atas, yang dipertahankan definisinya persis karena
   * `IpcHandle.isInjecting()` dan beberapa titik di `index.ts` bergantung padanya): selain inject yang SEDANG
   * berjalan, sesi Multi yang RUNNING tetapi sesaat idle di antara perangkat (`isInjecting()` bisa `false` saat
   * itu) tetap dapat memicu auto-inject berbasis lease kapan saja -- K12. `routerApplyInFlight` membuat
   * `readDiff` ikut tertutup selama `backupAndApply` lain masih menulis (mis. diff yang dihitung di tengah apply
   * menggambarkan router yang separuh berubah).
   */
  /**
   * K14, arah kedua (perbaikan final putaran whole-branch -- lihat "Catatan realisasi arah kedua" K14 di spek):
   * judul K14 memakai "SALING mengecualikan" (dua arah), tapi putaran sebelumnya hanya menutup satu arah (apply
   * jaringan ditolak selama router-apply berjalan, lihat `networkApply` di atas). `deps.network.status().busy`
   * (field yang sudah ada, bukan state baru -- re-entransi `NetworkService.apply()` sendiri) membuat `readDiff`
   * DAN `backupAndApply` BARU ikut tertutup selama ganti adapter (dengan prompt UAC Windows) sedang berjalan --
   * pola persis K12 (judul juga "DUA ARAH", gap satu-arah yang sama, ditutup builder tanpa konfirmasi pemilik
   * karena perluasan langsung dari aturan yang sudah ada, bukan kebijakan baru).
   */
  /**
   * Celah check-then-act pada K14 arah kedua, ditutup di putaran perbaikan kecil re-review fix wave 2026-12-12
   * (lihat "Catatan realisasi arah kedua" K14 di spek): `NetworkService.apply()` (`network/service.ts`) menunggu
   * `inflight` SEBELUM menyetel `applying = true`, sehingga ada jendela waktu setelah `networkApply` di bawah lolos
   * pemeriksaan `routerApplyInFlight`-nya sendiri tetapi SEBELUM `deps.network.status().busy` sungguhan jadi `true`
   * -- selama jendela itu `routerSyncBackupAndApply` dapat lolos `routerSyncBusy()` dan menulis ke router yang
   * sedang akan diputus adaptornya. Disetel SINKRON (tanpa `await` di antaranya) tepat setelah pemeriksaan
   * `routerApplyInFlight` lolos di `networkApply`, dibersihkan di `finally` seputar `deps.network.apply()` -- pola
   * SAMA dengan `routerApplyInFlight` (K12) di atas.
   */
  let networkApplyPending = false;

  const routerSyncBusy = (): boolean =>
    isInjectBusy() ||
    deps.multi.isRunning() ||
    routerApplyInFlight ||
    networkApplyPending ||
    deps.network.status().busy;

  /**
   * Teks penolakan `routerSyncBusy()` yang MEMBEDAKAN sebab (perbaikan final putaran whole-branch, review akhir):
   * SEBELUM K14 arah kedua di atas, satu-satunya sebab yang mungkin adalah inject/Multi, jadi teks tetap "Tunggu
   * sampai inject selesai..." cukup akurat. Setelah `deps.network.status().busy` ditambahkan ke `routerSyncBusy`,
   * teks itu jadi MENYESATKAN saat sebab sesungguhnya adalah penggantian adapter jaringan (prompt UAC Windows) --
   * operator diberi tahu "tunggu inject" padahal tak ada inject yang berjalan. SAMA menyesatkannya saat sebabnya
   * `routerApplyInFlight` (panggilan `routerSyncBackupAndApply` LAIN masih menulis router): itu juga bukan
   * inject. `networkApplyPending` berbagi teks yang SAMA dengan `deps.network.status().busy` (keduanya sebab
   * "penggantian adapter jaringan", hanya beda jendela waktu -- lihat komentar di deklarasinya) sehingga diperiksa
   * BERSAMA; `routerApplyInFlight` diperiksa sesudahnya; sisanya (inject/Multi) tetap berbagi teks lama.
   *
   * Minor #3 (re-review putaran 2, putaran perbaikan 3): teks cabang `routerApplyInFlight` diubah menjadi NETRAL
   * ("perangkat sedang menyinkronkan...", bukan "penerapan konfigurasi router LAIN sedang berjalan") karena sejak
   * Penting #1 flag ini dibagi jalur manual DAN silent-write C1 (`router/service.ts`) -- menyebutnya "penerapan"
   * menyiratkan operator (atau sesi LAIN) sedang menekan "Terapkan..." secara sadar, padahal bisa juga penulisan
   * penanda diam-diam di latar yang operator tak pernah memulai. Teks ini benar untuk KEDUA kasus, tanpa perlu
   * membedakan sumbernya (di luar scope putaran ini -- lihat dokumentasi `onRouterApplyIdle` di atas).
   */
  const routerSyncBusyMessage = (action: string): string => {
    if (deps.network.status().busy || networkApplyPending) {
      return `Tunggu sampai penggantian adapter jaringan selesai sebelum ${action}`;
    }
    if (routerApplyInFlight) {
      return `Tunggu sampai perangkat selesai menyinkronkan konfigurasi router sebelum ${action}`;
    }
    return `Tunggu sampai inject selesai sebelum ${action}`;
  };

  const handle = (
    channel: string,
    listener: (event: IpcEventLike, ...args: unknown[]) => unknown,
  ): void => {
    deps.ipcMain.handle(channel, async (event, ...args) => {
      if (deps.isTrustedSender && !deps.isTrustedSender(event)) {
        throw new IpcError('Pengirim tidak dipercaya');
      }
      try {
        return await listener(event, ...args);
      } catch (error) {
        // Hanya galat yang sengaja dibuat (pesan aman) yang diteruskan; selebihnya generik.
        if (error instanceof IpcError || error instanceof BundleError) throw error;
        throw new IpcError('Terjadi galat pada proses utama');
      }
    });
  };

  const journal = createInjectJournal({
    events: deps.injectEvents,
    emitActive: deps.emitInjectActive,
  });
  const runner = createInjectRunner({
    ensureBundle: () => deps.bundles.ensure(),
    fetchHostKey: deps.fetchHostKey,
    runInject: deps.runInject,
    onScriptStart: (id) => journal.scriptStarted(id),
    onScriptRefused: (id) => journal.scriptRefused(id),
    emitProgress: (event) => {
      journal.progress(event);
      deps.emitProgress(event);
    },
    // Tahap `verifying` (butir 64): HANYA jalur mode tunggal (lewat `ipc.ts`). `multiRunner` di `index.ts` tidak
    // menerima dep ini, jadi mesin Multi tak tersentuh (N2).
    readDeviceInfo: async (brand, conn) => {
      const result = await deps.readDeviceInfo(brand, conn);
      return result.ok ? { ok: true, info: result.info } : { ok: false };
    },
  });

  // Bundel Country Lock dari server. `bundleGet` tak pernah melempar: tak ada bundel = `null` (halaman menawarkan sinkron).
  // Promosi bundel `ready` terjadi di sini bila senggang dan bundelnya tak menunggu Terapkan (lihat `BundleSession.refresh`).
  handle(BRIDGE_CHANNELS.bundleGet, async (_event, ...args): Promise<BundleDto | null> => {
    parseArgs(BRIDGE_ARGS.bundleGet, args);
    const bundle = deps.bundles.refresh();
    return bundle ? toBundleDto(bundle) : null;
  });

  // Tombol Terapkan: bundel yang diunduh selama inject/batch dipakai sekarang (ditolak diam-diam selama masih sibuk).
  handle(BRIDGE_CHANNELS.bundleApply, async (_event, ...args): Promise<BundleDto | null> => {
    parseArgs(BRIDGE_ARGS.bundleApply, args);
    const bundle = deps.bundles.apply();
    return bundle ? toBundleDto(bundle) : null;
  });

  handle(BRIDGE_CHANNELS.bundleSync, async (_event, ...args): Promise<BundleStatus> => {
    const [{ force }] = parseArgs(BRIDGE_ARGS.bundleSync, args);
    return deps.bundleSync.refresh({ force });
  });

  handle(BRIDGE_CHANNELS.bundleStatus, async (_event, ...args): Promise<BundleStatus> => {
    parseArgs(BRIDGE_ARGS.bundleStatus, args);
    return deps.bundleSync.status();
  });

  // Jaringan komputer (jembatan v14). `apply` membawa fix, adapter, dan alamat yang dikonfirmasi operator; ditolak (stale) bila salah satunya tak sama dengan
  // keadaan segar.
  handle(BRIDGE_CHANNELS.networkStatus, async (_event, ...args): Promise<NetworkStatus> => {
    parseArgs(BRIDGE_ARGS.networkStatus, args);
    return deps.network.status();
  });

  handle(BRIDGE_CHANNELS.networkCheck, async (_event, ...args): Promise<NetworkStatus> => {
    parseArgs(BRIDGE_ARGS.networkCheck, args);
    return deps.network.check();
  });

  handle(BRIDGE_CHANNELS.networkApply, async (_event, ...args): Promise<NetworkApplyResponse> => {
    const [confirmed] = parseArgs(BRIDGE_ARGS.networkApply, args);
    // K14 (perbaikan final putaran whole-branch): ganti adapter jaringan SELAMA `routerSync*` (langkah 3) sedang
    // menulis ke router dapat memutus koneksi REST yang sedang dipakai apply itu -- ditolak DI AWAL, SEBELUM
    // `NetworkService.apply()` dipanggil sama sekali (pola sama dengan gerbang K12/K13 lain: tolak di awal, jangan
    // menyela proses yang sudah berjalan). `reason: 'router-applying'` TERPISAH dari `reason: 'busy'` bawaan
    // layanan (panggilan ulang `apply()` sendiri selagi berjalan) agar operator tak salah paham sebabnya.
    if (routerApplyInFlight) {
      return { result: { ok: false, reason: 'router-applying' }, status: deps.network.status() };
    }
    // Disetel SINKRON tepat setelah pemeriksaan di atas (tanpa `await` di antaranya) dan SELALU dibuang lewat
    // `finally` -- celah check-then-act (re-review fix wave 2026-12-12, lihat `networkApplyPending` di atas):
    // `deps.network.apply()` sendiri menunggu `inflight` SEBELUM menyetel `applying = true`, sehingga
    // `deps.network.status().busy` masih `false` selama jendela itu meski apply ini sudah "berjalan" dari sudut
    // pandang IPC. Tanpa flag ini, `routerSyncBackupAndApply` dapat lolos `routerSyncBusy()` dan menulis ke router
    // tepat saat jendela itu, lalu adaptornya diputus oleh apply ini begitu `applying` sungguhan tersetel.
    networkApplyPending = true;
    try {
      return await deps.network.apply(confirmed);
    } finally {
      networkApplyPending = false;
    }
  });

  handle(BRIDGE_CHANNELS.networkSetAdapter, async (_event, ...args): Promise<NetworkStatus> => {
    const [mac] = parseArgs(BRIDGE_ARGS.networkSetAdapter, args);
    return deps.network.setAdapter(mac);
  });

  handle(BRIDGE_CHANNELS.networkBypass, async (_event, ...args): Promise<NetworkStatus> => {
    parseArgs(BRIDGE_ARGS.networkBypass, args);
    return deps.network.bypass();
  });

  // Router jump, hanya-baca (jembatan v15): tanpa argumen; sandi router tak pernah ada di `RouterStatus`.
  handle(BRIDGE_CHANNELS.routerStatus, async (_event, ...args): Promise<RouterStatus> => {
    parseArgs(BRIDGE_ARGS.routerStatus, args);
    return deps.router.status();
  });

  handle(BRIDGE_CHANNELS.routerCheck, async (_event, ...args): Promise<RouterStatus> => {
    const [opts] = parseArgs(BRIDGE_ARGS.routerCheck, args);
    // S-1/I-2 (re-review putaran 2): SEBELUMNYA setiap panggilan kanal ini melewati backoff, tapi kanal ini
    // JUGA dipicu pemasangan halaman dan fokus jendela (`use-router.ts`) serta I1 (`router-sync-dialog.tsx`
    // setelah apply manual sukses) -- bukan hanya tombol "Periksa lagi" -- sehingga backoff 5 menit efektif
    // tak pernah berlaku selama operator sekadar berpindah jendela. Bypass kini HANYA diteruskan bila
    // renderer secara EKSPLISIT menyatakan niat manual (`opts?.manual === true`, lihat dokumentasi
    // `QcBridge.router.check` di `bridge-contract.ts`); argumen hilang/`undefined`/`false` = TANPA bypass,
    // backoff berlaku normal. Lapis KEDUA (defense-in-depth, independen dari renderer mana pun) ada di
    // `service.ts` (`backoffAllows`, paling banyak 1 bypass per jendela per `routerIp`).
    return deps.router.check({ bypassBackoff: opts?.manual === true });
  });

  // Terapkan selisih router jump, langkah 3 (jembatan v18). Cache hasil `readDiff` TERAKHIR di closure
  // `registerIpc` ini (bukan di `deps`, tak gigih, tak dibagi antar jendela): `backupAndApply` mengonsumsinya SEKALI
  // (dibuang begitu dipakai, G5 -- klik dobel atau panggilan tanpa `readDiff` sebelumnya di sesi dialog ini
  // menemukan cache kosong dan ditolak) dan menolak bila bundel aktif sudah berganti sejak itu (nomor bundel beda =
  // diff/kredensial lama tak lagi berlaku untuk router yang sama).
  let lastRouterSync: {
    diff: RouterDiff;
    /** Rencana berkas yang ditinjau dan berkas bundel asalnya. */
    filePlan: RouterFilePlan;
    files: BundleRouterFile[];
    inventory: RouterInventory;
    host: string;
    username: string;
    password: string;
    routerHash: string;
    bundleNumber: number;
  } | null = null;

  /** Opsi REST router dari bundel aktif (sama dengan yang dipakai `readAndDiff`), atau `null` bila tak ada bundel. */
  function routerSyncOptions(): (RouterSyncOptions & { bundleNumber: number }) | null {
    const loaded = deps.bundles.peek();
    if (!loaded) return null;
    const { profiles: _profiles, ...options } = routerSyncOptionsFromBundle(loaded);
    return { ...options, bundleNumber: loaded.number };
  }

  handle(
    BRIDGE_CHANNELS.routerSyncReadDiff,
    async (
      _event,
      ...args
    ): Promise<
      | {
          ok: true;
          diff: RouterDiff;
          actual: RouterInventory;
          blockedBySelfConnection: Array<{ type: ApplyObjectType; key: string }>;
          files: RouterFilePlan;
        }
      | { ok: false; outcome: RouterDiffOutcome }
    > => {
      parseArgs(BRIDGE_ARGS.routerSyncReadDiff, args);
      // Menulis/membaca konfigurasi router bersamaan dengan inject (tunggal atau Multi, termasuk sesi Multi yang
      // RUNNING tetapi idle di antara perangkat) atau sesi apply lain yang masih berjalan berisiko: lease DHCP
      // atau koneksi dapat berubah di tengah sesi inject, dan diff yang dihitung di tengah apply menggambarkan
      // router yang separuh berubah. Diperiksa SEBELUM apa pun lain disentuh (lihat `routerSyncBusy` di atas).
      if (routerSyncBusy()) {
        throw new IpcError(routerSyncBusyMessage('membaca selisih router jump'));
      }
      // Dibuang DI SINI, bukan hanya pada cabang gagal di bawah: bila `readAndDiff` melempar (bukan mengembalikan
      // `ok:false`), `handle()` menerjemahkannya jadi galat generik tetapi upaya ini BUKAN `readDiff` sukses --
      // cache dari pembacaan SEBELUMNYA tidak boleh tetap dianggap berlaku untuk `backupAndApply` berikutnya.
      lastRouterSync = null;
      const options = routerSyncOptions();
      if (options === null) {
        return { ok: false, outcome: 'unavailable' as const };
      }
      const result = await deps.routerSync.readAndDiff(options);
      if (!result.ok) {
        return { ok: false, outcome: result.outcome };
      }
      // Hanya untuk `blockedBySelfConnection` (K5c) -- rencana lengkapnya (`steps`) dihitung renderer sendiri lewat
      // `buildApplyPlan` (murni) untuk pratinjau, memakai `diff`/`actual` yang sama persis dengan di bawah ini.
      const { blockedBySelfConnection } = buildApplyPlan(
        result.diff,
        result.inventory,
        options.host,
      );
      // Cache diisi HANYA setelah `buildApplyPlan` di atas berhasil: bila ia melempar (saat ini diyakini tak
      // mungkin untuk `diff`/`inventory` yang sah, tetapi tak ditegakkan tipenya), renderer tak pernah menerima
      // respons `ok:true` ini, jadi cache tak boleh menyimpan seolah-olah ia menerimanya.
      lastRouterSync = {
        diff: result.diff,
        filePlan: result.files,
        files: options.files,
        inventory: result.inventory,
        host: options.host,
        username: options.username,
        password: options.password,
        routerHash: options.routerHash,
        bundleNumber: options.bundleNumber,
      };
      return {
        ok: true,
        diff: result.diff,
        actual: result.inventory,
        blockedBySelfConnection,
        files: result.files,
      };
    },
  );

  handle(BRIDGE_CHANNELS.routerSyncBackupAndApply, async (_event, ...args) => {
    const [steps, approvedFiles] = parseArgs(BRIDGE_ARGS.routerSyncBackupAndApply, args);
    // Sama seperti `routerSyncReadDiff`: menulis konfigurasi router sementara inject (tunggal atau Multi, termasuk
    // Multi yang RUNNING tetapi idle di antara perangkat) atau apply lain memakai jaringan router yang sama
    // berisiko, dan K1 (tanpa rollback otomatis) membuat kegagalan apply di tengah jalan memperparah itu.
    if (routerSyncBusy()) {
      throw new IpcError(routerSyncBusyMessage('menerapkan perubahan router jump'));
    }
    // Diklaim SINKRON tepat setelah pemeriksaan di atas (tanpa `await` di antaranya) dan SELALU dilepas lewat
    // `finally`, apa pun hasilnya termasuk melempar -- K12, arah BALIK dari `routerSyncBusy`: tanpa ini, inject
    // baru (`injectRun`, `multiStart`) dapat mulai PERSIS saat `writeBackup`/`applyPlan` di bawah masih menulis
    // ke router yang sama (G3: `applyPlan` butuh waktu nyata atas beberapa langkah REST terhadap router hidup).
    // I-1 (re-review putaran 2): lewat `acquireRouterWrite()` (bukan menyetel `routerApplyInFlight` langsung)
    // -- fungsi yang SAMA dipakai silent-write C1 (`router/service.ts`), jadi keduanya benar-benar berebut SATU
    // flag. `routerSyncBusy()` di atas sudah memeriksa `routerApplyInFlight`, jadi klaim ini semestinya TAK
    // PERNAH gagal di sini (tiada `await` di antara kedua pemeriksaan pada proses tunggal sinkron) -- tapi
    // gagal tertutup (tolak, jangan lanjut menulis tanpa klaim) bila suatu hari itu berubah.
    if (!acquireRouterWrite()) {
      throw new IpcError(routerSyncBusyMessage('menerapkan perubahan router jump'));
    }
    try {
      const cached = lastRouterSync;
      lastRouterSync = null;
      if (cached === null) {
        throw new IpcError('Hitung ulang selisih router dulu sebelum menerapkan');
      }
      const current = deps.bundles.peek();
      if (!current || current.number !== cached.bundleNumber) {
        throw new IpcError('Bundel Country Lock sudah berganti. Hitung ulang selisih router dulu.');
      }
      // Renderer tidak tepercaya dan langkah ini menulis ke router nyata: `steps` yang dikirim HARUS tepat SAMA
      // (urutan dan isinya, bukan sekadar anggota) dengan hasil `buildApplyPlan` atas diff/aktual cache ini
      // (murni, deterministik untuk masukan yang sama) -- bukan rencana bebas karangan renderer, sebagian daftar
      // yang ditinjau (spek: SATU tombol Terapkan atas SELURUH rencana, tanpa pilih sebagian), atau urutan yang
      // diubah (G2 -- urutan menjaga dependensi RouterOS). Mencegah juga langkah yang sengaja diblokir K5c
      // (self-connection) dari sampai ke `applyPlan` lewat jalur ini. Kedua sisi dilewatkan skema yang sama
      // sebelum dibandingkan agar perbandingan `JSON.stringify` tidak diam-diam gagal hanya karena urutan
      // properti literal objek `ApplyStep` berbeda. CATATAN: ini TIDAK mengkanonikkan urutan field DI DALAM
      // `payload`/`expectedActual` sendiri (keduanya `Record<string, string>` lewat `z.record()` -- zod tak
      // mengurutkan ulang isi record, hanya field `ApplyStepSchema` di tingkat atas). Aman HARI INI hanya karena
      // kedua sisi datang dari SATU panggilan `buildApplyPlan` murni yang deterministik atas `diff`/`actual` yang
      // SAMA -- jika itu berubah, kegagalan yang terjadi adalah MENOLAK rencana yang sah (gagal tertutup), bukan
      // menerima rencana palsu.
      // `expectedPlan` DISIMPAN UTUH (bukan hanya `.steps`): `blockedBySelfConnection`-nya dipakai lagi di bawah
      // untuk menjaga kejujuran penanda (G1) -- lihat komentar di titik pemanggilan `writeMarker`.
      const expectedPlan = buildApplyPlan(cached.diff, cached.inventory, cached.host);
      const expectedSteps = RouterSyncPlanSchema.parse(expectedPlan.steps);
      if (JSON.stringify(steps) !== JSON.stringify(expectedSteps)) {
        throw new IpcError('Rencana penerapan tidak cocok dengan selisih yang ditinjau');
      }
      if (
        approvedFiles !== undefined &&
        JSON.stringify(approvedFiles) !==
          JSON.stringify(RouterFilePlanSchema.parse(cached.filePlan))
      ) {
        throw new IpcError('Rencana berkas router tidak cocok dengan yang ditinjau');
      }
      const { path } = await deps.routerSync.writeBackup({
        userDataDir: deps.routerSync.userDataDir,
        routerIdentity: cached.routerHash,
        actual: cached.inventory,
        diff: cached.diff,
        operator: deps.auth.status().email ?? '',
        at: new Date().toISOString(),
      });
      // Berkas lebih dulu: perubahan alamat atau bridge sesudahnya dapat memutus SSH di tengah kiriman.
      let files: RouterFileSyncResult | undefined;
      if (approvedFiles !== undefined && !cached.filePlan.clean) {
        files = await deps.routerSync.syncFiles({
          host: cached.host,
          username: cached.username,
          password: cached.password,
          files: cached.files,
          approved: cached.filePlan,
        });
        if (!files.ok) {
          return { completed: [], failedAt: null, remaining: steps, files, backupPath: path };
        }
      }
      // Rencana berkas tidak ikut disetujui (UI lama): jawab apa adanya, jangan tampak seolah berkasnya terkirim.
      if (approvedFiles === undefined && !cached.filePlan.clean) {
        files = { ok: false, sent: 0, removed: 0, reason: 'drift', path: null };
      }
      const filesSynced = cached.filePlan.clean || files?.ok === true;
      const result = await deps.routerSync.applyPlan(
        // Kredensial dari CACHE `readDiff` ini (bukan dibaca ulang dari `deps.bundles.peek()` saat ini), konsisten
        // dengan `host`/`routerHash` yang sudah dicache: penjaga nomor bundel di atas sudah membuat ini aman untuk
        // disamakan dengan membaca ulang (nomor bundel = id versi tak berubah), tetapi mencache ketiganya bersama
        // lebih runut untuk audit (cadangan dan penerapan selalu memakai kredensial dari tinjauan yang SAMA).
        { host: cached.host, username: cached.username, password: cached.password },
        steps,
        (done, remaining) => deps.routerSync.emitProgress(done, remaining),
      );
      // Penanda `qc-state` (langkah 4, G1/N1): HANYA saat penerapan sukses TOTAL -- `failedAt === null` (BUKAN
      // `remaining.length === 0`: langkah TERAKHIR yang gagal juga punya `remaining: []` dengan `failedAt` terisi,
      // lihat `applyPlan`) DAN tanpa langkah yang sengaja diblokir self-connection (K5c) yang berarti router belum
      // benar-benar sepenuhnya sinkron dengan `routerDesired` walau seluruh `steps` yang DIKIRIM sukses. Separuh
      // jadi atau ada yang diblokir = penanda TETAP seperti sebelumnya (tak disentuh sama sekali).
      // Berkas `/temp` yang masih berbeda juga menahan penanda: `routerHash` mencakup berkas itu.
      if (
        filesSynced &&
        result.failedAt === null &&
        expectedPlan.blockedBySelfConnection.length === 0
      ) {
        // Kegagalan APA PUN di sini (mode-detection maupun writeMarker sendiri, baik `ok:false` maupun melempar)
        // TIDAK PERNAH mengubah respons `routerSyncBackupAndApply` ke renderer -- apply itu sendiri SUDAH sukses;
        // penanda hanyalah pencatatan tambahan di router. Dicatat lewat `console.error` saja, tanpa `cached.password`
        // atau objek opsi REST apa pun (hanya kode `outcome`/pesan galat yang aman untuk log).
        try {
          const bridgePorts = await deps.routerSync.readBridgePortBridges({
            host: cached.host,
            username: cached.username,
            password: cached.password,
          });
          // Bridge PERTAMA (urut jawaban router) yang cocok dengan profil mana pun menang -- biasanya hanya satu
          // bridge Country Lock yang punya port aktif pada satu waktu; `resolveActiveMode` sendiri murni (§5.1).
          let mode = '';
          if (bridgePorts.ok) {
            for (const bridge of bridgePorts.bridges) {
              mode = resolveActiveMode(current.settings.profiles, bridge);
              if (mode !== '') break;
            }
          }
          const markerResult = await deps.routerSync.writeMarker(
            { host: cached.host, username: cached.username, password: cached.password },
            { bundle: cached.bundleNumber, routerHash: cached.routerHash, mode },
            () => new Date().toISOString(),
          );
          if (!markerResult.ok) {
            console.error(
              `[routerSync] gagal menulis penanda qc-state setelah penerapan sukses: ${markerResult.outcome}`,
            );
          }
        } catch (error) {
          // Minor #1/#2 (perbaikan final putaran whole-branch, review akhir): `console.error` tetap konvensi
          // berkas ini (tanpa logger terpusat di proses utama -- lihat `index.ts`, pola yang sama); pesan galat
          // MENTAH dipotong ke panjang wajar sebelum dicatat (sama pola dengan `index.ts`/`app-updater.ts`), bukan
          // dicatat utuh tak terbatas panjangnya.
          console.error(
            '[routerSync] gagal menulis penanda qc-state setelah penerapan sukses:',
            String(error).slice(0, 200),
          );
        }
      }
      return { ...result, ...(files ? { files } : {}), backupPath: path };
    } finally {
      // Penting #1 (putaran 3): `deps.onRouterApplyIdle?.()` kini dipanggil DI DALAM `releaseRouterWrite()`
      // sendiri (satu tempat dipakai kedua jalur) -- TIDAK dipanggil terpisah di sini lagi, supaya jalur manual
      // ini tidak memicunya DUA KALI.
      releaseRouterWrite();
    }
  });

  // Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan). TANPA `brandId` di sini (Catatan butir 2 task
  // 6): daftar interface fisik router tak bergantung profil Merk mana pun.
  handle(
    BRIDGE_CHANNELS.routerRotationInterfaces,
    async (_event, ...args): Promise<RouterInterface[]> => {
      parseArgs(BRIDGE_ARGS.routerRotationInterfaces, args);
      const options = await deps.currentRouterOptions();
      return options ? deps.rotationService.interfaces(options) : [];
    },
  );

  handle(
    BRIDGE_CHANNELS.routerRotationCandidates,
    async (_event, ...args): Promise<{ computerPort: string | null; selected: string[] }> => {
      const [brandId] = parseArgs(BRIDGE_ARGS.routerRotationCandidates, args);
      const ctx = await deps.currentBundleOptions(brandId);
      return ctx
        ? deps.rotationService.candidates(ctx.options, ctx.routerKey, ctx.bridgeName)
        : { computerPort: null, selected: [] };
    },
  );

  handle(BRIDGE_CHANNELS.routerRotationSetCandidates, async (_event, ...args): Promise<void> => {
    const [brandId, selected] = parseArgs(BRIDGE_ARGS.routerRotationSetCandidates, args);
    const ctx = await deps.currentBundleOptions(brandId);
    if (ctx) deps.rotationService.setCandidates(ctx.routerKey, ctx.bridgeName, selected);
  });

  handle(
    BRIDGE_CHANNELS.routerRotationSwitchTo,
    async (_event, ...args): Promise<RotationResult> => {
      const [brandId, target] = parseArgs(BRIDGE_ARGS.routerRotationSwitchTo, args);
      const ctx = await deps.currentBundleOptions(brandId);
      if (!ctx) return { ok: false, outcome: 'unreachable' };
      return deps.rotationService.switchTo(ctx.options, ctx.routerKey, ctx.bridgeName, target);
    },
  );

  handle(BRIDGE_CHANNELS.routerRotationMoveTo, async (_event, ...args): Promise<RotationResult> => {
    const [fromBrandId, toBrandId, port, routerKey] = parseArgs(
      BRIDGE_ARGS.routerRotationMoveTo,
      args,
    );
    const from = await deps.currentBundleOptions(fromBrandId);
    const to = await deps.currentBundleOptions(toBrandId);
    // Router ditukar sejak operator melihatnya, atau di antara dua pembacaan: jangan menulis apa pun.
    if (!from || !to || from.routerKey !== routerKey || to.routerKey !== routerKey) {
      return { ok: false, outcome: 'unreachable' };
    }
    return deps.rotationService.moveBridge(
      to.options,
      to.routerKey,
      from.bridgeName,
      to.bridgeName,
      port,
    );
  });

  // `RotationStatus | null` (BUKAN status drift palsu) saat tak ada bundel/brandId aktif -- tipe balik
  // `QcBridgeRouterRotation.status` sudah mendeklarasikan `| null` sejak task 5.
  handle(
    BRIDGE_CHANNELS.routerRotationStatus,
    async (_event, ...args): Promise<RotationStatus | null> => {
      const [brandId] = parseArgs(BRIDGE_ARGS.routerRotationStatus, args);
      const ctx = await deps.currentBundleOptions(brandId);
      if (!ctx) return null;
      const status = await deps.rotationService.status(ctx.options, ctx.routerKey, ctx.bridgeName);
      return { ...status, routerKey: ctx.routerKey };
    },
  );

  handle(
    BRIDGE_CHANNELS.routerModeStatus,
    async (_event, ...args): Promise<RouterModeStatus | null> => {
      const [brandId, mode] = parseArgs(BRIDGE_ARGS.routerModeStatus, args);
      const ctx = await deps.currentModeOptions(brandId, mode);
      return ctx ? deps.modeService.status(ctx.options, ctx.routerKey, ctx.goal) : null;
    },
  );

  handle(BRIDGE_CHANNELS.routerModeApply, async (_event, ...args): Promise<RouterModeResult> => {
    const [brandId, mode, ports] = parseArgs(BRIDGE_ARGS.routerModeApply, args);
    const ctx = await deps.currentModeOptions(brandId, mode);
    if (!ctx) return { ok: false, outcome: 'unreachable' };
    return deps.modeService.apply(ctx.options, ctx.routerKey, ctx.goal, ports);
  });

  // Sandi label hanya diteruskan ke layanan; hasilnya kode alasan dan fakta router, tak pernah sandi.
  const withSetupGoal = async <T>(
    work: (goal: SetupGoal) => Promise<T>,
  ): Promise<T | Extract<RouterSetupResult, { ok: false }>> => {
    const goal = deps.currentSetupGoal();
    return typeof goal === 'string' ? { ok: false, reason: goal } : work(goal);
  };
  handle(
    BRIDGE_CHANNELS.routerSetupInspect,
    async (_event, ...args): Promise<RouterSetupInspection> => {
      const [password] = parseArgs(BRIDGE_ARGS.routerSetupInspect, args);
      return withSetupGoal((goal) => deps.setupService.inspect(goal, password));
    },
  );
  handle(
    BRIDGE_CHANNELS.routerSetupEnableAdvanced,
    async (_event, ...args): Promise<RouterSetupResult> => {
      const [password, serial] = parseArgs(BRIDGE_ARGS.routerSetupEnableAdvanced, args);
      return withSetupGoal((goal) => deps.setupService.enableAdvanced(goal, password, serial));
    },
  );
  handle(BRIDGE_CHANNELS.routerSetupRun, async (_event, ...args): Promise<RouterSetupResult> => {
    const [password, serial] = parseArgs(BRIDGE_ARGS.routerSetupRun, args);
    return withSetupGoal((goal) => deps.setupService.run(goal, password, serial));
  });
  // Dari kartu Router: router yang sudah memakai sandi bundel, jadi tanpa sandi dan nomor seri dari renderer.
  handle(BRIDGE_CHANNELS.routerSetupDeviceMode, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.routerSetupDeviceMode, args);
    const options = await deps.currentRouterOptions();
    return options ? deps.setupService.deviceMode(options) : null;
  });
  handle(
    BRIDGE_CHANNELS.routerSetupRequestAdvanced,
    async (_event, ...args): Promise<RouterSetupResult> => {
      parseArgs(BRIDGE_ARGS.routerSetupRequestAdvanced, args);
      const options = await deps.currentRouterOptions();
      return options
        ? deps.setupService.requestAdvanced(options)
        : {
            ok: false,
            reason: deps.currentSetupGoal() === 'no-bundle' ? 'no-bundle' : 'unreachable',
          };
    },
  );

  // Penampil web perangkat (jembatan v16). Status yang dikembalikan disaring ke empat kunci tetap: tak ada URL penuh,
  // kredensial, atau isi halaman yang dapat ikut terkirim walau host kelak menambah field.
  const webStatus = (status: DeviceWebStatus): DeviceWebStatus => ({
    state: status.state,
    host: status.host,
    visible: status.visible,
    error: status.error,
  });

  handle(BRIDGE_CHANNELS.terminalOpen, async (_event, ...args): Promise<void> => {
    const [request] = parseArgs(BRIDGE_ARGS.terminalOpen, args);
    deps.terminal.open(request);
  });
  handle(BRIDGE_CHANNELS.terminalWrite, async (_event, ...args): Promise<void> => {
    const [id, data] = parseArgs(BRIDGE_ARGS.terminalWrite, args);
    deps.terminal.write(id, data);
  });
  handle(BRIDGE_CHANNELS.terminalResize, async (_event, ...args): Promise<void> => {
    const [id, cols, rows] = parseArgs(BRIDGE_ARGS.terminalResize, args);
    deps.terminal.resize(id, cols, rows);
  });
  handle(BRIDGE_CHANNELS.terminalClose, async (_event, ...args): Promise<void> => {
    const [id] = parseArgs(BRIDGE_ARGS.terminalClose, args);
    deps.terminal.close(id);
  });

  handle(BRIDGE_CHANNELS.deviceWebOpen, async (_event, ...args): Promise<DeviceWebStatus> => {
    const [target] = parseArgs(BRIDGE_ARGS.deviceWebOpen, args);
    return webStatus(await deps.deviceWeb.open(target));
  });

  handle(BRIDGE_CHANNELS.deviceWebReload, async (_event, ...args): Promise<DeviceWebStatus> => {
    parseArgs(BRIDGE_ARGS.deviceWebReload, args);
    return webStatus(deps.deviceWeb.reload());
  });

  handle(BRIDGE_CHANNELS.deviceWebOpenExternal, async (_event, ...args): Promise<void> => {
    parseArgs(BRIDGE_ARGS.deviceWebOpenExternal, args);
    await deps.deviceWeb.openExternal();
  });

  handle(BRIDGE_CHANNELS.deviceWebClose, async (_event, ...args): Promise<DeviceWebStatus> => {
    parseArgs(BRIDGE_ARGS.deviceWebClose, args);
    return webStatus(deps.deviceWeb.close());
  });

  handle(BRIDGE_CHANNELS.deviceWebSetBounds, async (_event, ...args): Promise<void> => {
    const [rect] = parseArgs(BRIDGE_ARGS.deviceWebSetBounds, args);
    deps.deviceWeb.setBounds(rect);
  });

  handle(BRIDGE_CHANNELS.deviceWebSetVisible, async (_event, ...args): Promise<void> => {
    const [visible] = parseArgs(BRIDGE_ARGS.deviceWebSetVisible, args);
    deps.deviceWeb.setVisible(visible);
  });

  handle(BRIDGE_CHANNELS.deviceWebStatus, async (_event, ...args): Promise<DeviceWebStatus> => {
    parseArgs(BRIDGE_ARGS.deviceWebStatus, args);
    return webStatus(deps.deviceWeb.status());
  });

  handle(BRIDGE_CHANNELS.devicePing, async (_event, ...args): Promise<PingResult> => {
    const [host] = parseArgs(BRIDGE_ARGS.devicePing, args);
    return deps.ping(host, PING_TIMEOUT_MS);
  });

  // Antrean kredensial tambahan (jembatan v17). `credentialAdd`: sandi hanya masuk; `credentialStatus`: yang keluar
  // hanya jumlah. `list`/`update`/`remove` (Task 15) memuat sandi ASLI ke/dari renderer apa adanya (keputusan pemilik
  // produk 2026-12-07) — handler di sini hanya pass-through; "held" (dipegang, ditolak) diputuskan `deps.credentials`.
  handle(BRIDGE_CHANNELS.credentialAdd, async (_event, ...args): Promise<void> => {
    const [cred] = parseArgs(BRIDGE_ARGS.credentialAdd, args);
    const key = pairKey(cred);
    for (const mem of attemptSessions.values()) mem.rejected.delete(key);
    deps.credentials.add(cred);
  });

  handle(BRIDGE_CHANNELS.credentialAddScan, async (_event, ...args): Promise<ScanOutcome> => {
    const [entry] = parseArgs(BRIDGE_ARGS.credentialAddScan, args);
    return deps.credentials.addScan(entry);
  });

  handle(BRIDGE_CHANNELS.ocrLinkIdentity, async (_event, ...args): Promise<OcrLinkIdentityDto> => {
    parseArgs(BRIDGE_ARGS.ocrLinkIdentity, args);
    return deps.ocrLink.identity();
  });

  handle(BRIDGE_CHANNELS.ocrLinkRotate, async (_event, ...args): Promise<void> => {
    parseArgs(BRIDGE_ARGS.ocrLinkRotate, args);
    deps.ocrLink.rotate();
  });

  handle(
    BRIDGE_CHANNELS.credentialStatus,
    async (_event, ...args): Promise<CredentialStatusDto> => {
      parseArgs(BRIDGE_ARGS.credentialStatus, args);
      return { count: deps.credentials.count() };
    },
  );

  handle(BRIDGE_CHANNELS.credentialList, async (_event, ...args): Promise<CredentialListDto[]> => {
    parseArgs(BRIDGE_ARGS.credentialList, args);
    const rows = await deps.credentials.list();
    return rows.map((row) => {
      const devices = deps.remembered?.devicesOf(row.username, row.password) ?? [];
      return devices.length > 0 ? { ...row, devices } : row;
    });
  });

  handle(BRIDGE_CHANNELS.credentialUpdate, async (_event, ...args): Promise<boolean> => {
    const [entry] = parseArgs(BRIDGE_ARGS.credentialUpdate, args);
    const old = (await deps.credentials.list()).find((c) => c.id === entry.id);
    const pairs = deps.credentials.pairs(entry.id);
    const updated = await deps.credentials.update(entry.id, {
      username: entry.username,
      password: entry.password,
    });
    if (updated) {
      forgetRejected([...pairs, { username: entry.username, password: entry.password }], entry.id);
    }
    if (updated && old && (old.username !== entry.username || old.password !== entry.password)) {
      forget(old);
    }
    return updated;
  });

  handle(BRIDGE_CHANNELS.credentialRemove, async (_event, ...args): Promise<boolean> => {
    const [id] = parseArgs(BRIDGE_ARGS.credentialRemove, args);
    const old = (await deps.credentials.list()).find((c) => c.id === id);
    const pairs = deps.credentials.pairs(id);
    const removed = await deps.credentials.remove(id);
    if (removed) forgetRejected(pairs);
    if (removed && old) forget(old);
    return removed;
  });

  /** Entri diubah atau dihapus: pasangannya boleh dicoba lagi, di Tunggal (ingatan sesi) dan Multi (mesin). */
  function forgetRejected(pairs: Array<{ username: string; password: string }>, retryId?: number) {
    for (const mem of attemptSessions.values()) {
      for (const pair of pairs) mem.rejected.delete(pairKey(pair));
    }
    deps.multi.forgetCredentials(pairs, retryId);
  }

  /** Yang dihapus dari daftar ikut hilang dari disk (keputusan pemilik 2026-12-28). */
  function forget(cred: { username: string; password: string }) {
    try {
      deps.remembered?.remove(cred.username, cred.password);
    } catch {
      throw new IpcError('Sandi tersimpan gagal dihapus dari disk.');
    }
  }

  /** Kredensial bawaan profil Merk di bundel aktif (tanpa promosi bundel), atau `null` bila tak ada bundel/profil. */
  function baseCredential(
    brand: Brand,
    brandId?: string,
  ): { username: string; password: string } | null {
    const bundle = deps.bundles.peek();
    if (!bundle) return null;
    try {
      const profile = findProfile(bundle, brand, brandId);
      return { username: profile.username, password: profile.password };
    } catch {
      return null;
    }
  }

  handle(BRIDGE_CHANNELS.deviceReadInfo, async (_event, ...args) => {
    const [req] = parseArgs(BRIDGE_ARGS.deviceReadInfo, args);
    // Kredensial dari renderer (jembatan lama): perilaku lama persis, satu percobaan.
    if (req.username !== undefined && req.password !== undefined) {
      return deps.readDeviceInfo(req.brand, {
        host: req.host,
        username: req.username,
        password: req.password,
      });
    }
    // Tanpa kredensial: bawaan profil Merk, antrean, yang pernah berhasil di alamat ini, lalu alternatif huruf mirip;
    // ditolak (`PERMISSION_DENIED`) = coba berikutnya, hasil lain berhenti.
    const memory = getAttemptMemory(req.attemptSession);
    const base = baseCredential(req.brand);
    const mac = await deviceMac(deps.bundles.peek()?.settings, req.host, deps.computerArp);
    for (;;) {
      // Dibaca tiap putaran: yang dihapus/diubah operator selagi login berjalan tak dikirim lagi.
      const remembered = deps.remembered?.forHost(req.host, req.port, mac) ?? [];
      const next = nextAttempt(memory, base, remembered);
      if (next === 'exhausted') {
        return {
          ok: false,
          error: 'PERMISSION_DENIED',
          hint: 'similar-exhausted',
        } satisfies DeviceInfoResult;
      }
      if (!next) break;
      const { attempt, alternative } = next;
      if (attempt.id > 0)
        deps.credentials.report(
          attempt.id,
          attempt.password,
          'trying',
          undefined,
          attempt.username,
        );
      let result: DeviceInfoResult;
      try {
        result = await deps.readDeviceInfo(req.brand, {
          host: req.host,
          username: attempt.username,
          password: attempt.password,
        });
      } catch (error) {
        if (attempt.id > 0)
          deps.credentials.report(
            attempt.id,
            attempt.password,
            'released',
            undefined,
            attempt.username,
          );
        throw error;
      }
      if (result.ok) {
        deps.credentials.touch(attempt.id);
        // Masuk antrean agar inject dan Multi ikut memakainya; renderer harus menerima ID kolam, agar ubah/hapus dari
        // daftar mengenai entri ini.
        let { id } = attempt;
        if (id === -1) {
          id = adopt(attempt, result.info.serial);
        } else if (id > 0) {
          deps.credentials.report(
            id,
            attempt.password,
            'success',
            result.info.serial,
            attempt.username,
          );
        }
        if (attempt.id !== 0) remember({ ...req, mac }, result.info.serial, attempt);
        return { ...result, credential: { id, username: attempt.username } };
      }
      if (result.error !== 'PERMISSION_DENIED') {
        deps.credentials.touch(attempt.id);
        if (attempt.id > 0)
          deps.credentials.report(
            attempt.id,
            attempt.password,
            'released',
            undefined,
            attempt.username,
          );
        return result;
      }
      memory.rejected.add(pairKey(attempt));
      if (alternative) memory.alternatives += 1;
      if (attempt.id > 0)
        deps.credentials.report(
          attempt.id,
          attempt.password,
          'rejected',
          undefined,
          attempt.username,
        );
    }
    // Semua ditolak, atau tak ada kandidat sama sekali: galat kredensial seperti sebelumnya.
    return { ok: false, error: 'PERMISSION_DENIED' } satisfies DeviceInfoResult;
  });

  /**
   * Kandidat berikutnya: bawaan profil Merk, antrean, yang diingat, lalu alternatif huruf mirip. Antrean dibaca ulang
   * tiap putaran, jadi password utama yang di-scan selagi login berjalan tetap mendahului alternatif.
   */
  function nextAttempt(
    memory: AttemptMemory,
    base: { username: string; password: string } | null,
    remembered: ReadonlyArray<{ username: string; password: string }>,
  ): { attempt: CredentialAttempt; alternative: boolean } | 'exhausted' | null {
    const fresh = (c: { username: string; password: string }) => !memory.rejected.has(pairKey(c));
    const pooled = deps.credentials.candidates(base);
    const primary = pooled.find(fresh);
    if (primary) return { attempt: primary, alternative: false };
    const kept = remembered.find(
      (r) =>
        fresh(r) && !pooled.some((p) => p.username === r.username && p.password === r.password),
    );
    if (kept) {
      const attempt = { id: -1, username: kept.username, password: kept.password };
      return { attempt, alternative: false };
    }
    // Alternatif lintas baris bergiliran, maksimal 6 percobaan per sesi.
    const alt = deps.credentials.nextAlternative(memory.rejected);
    if (!alt) return null;
    if (memory.alternatives >= ALTERNATIVE_ATTEMPTS_MAX) return 'exhausted';
    return { attempt: alt, alternative: true };
  }

  /** Memasukkan kredensial yang sudah terbukti ke antrean sebagai "Berhasil"; mengembalikan ID kolamnya. */
  function adopt(cred: { username: string; password: string }, serial: string | undefined): number {
    deps.credentials.add({ username: cred.username, password: cred.password });
    const added = deps.credentials
      .candidates(null)
      .find((c) => c.username === cred.username && c.password === cred.password);
    if (!added) return -1;
    deps.credentials.report(added.id, cred.password, 'success', serial, cred.username);
    return added.id;
  }

  function remember(
    { host, port, mac }: { host: string; port?: string | undefined; mac?: string | undefined },
    serial: string,
    cred: { username: string; password: string },
  ) {
    if (serial === '') return;
    const { username, password } = cred;
    const hints = { ...(port ? { port } : {}), ...(mac ? { mac } : {}) };
    deps.remembered?.add({ serial, host, username, password, ...hints });
  }

  handle(BRIDGE_CHANNELS.routerPortInspect, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.routerPortInspect, args);
    return deps.portSetup.inspect();
  });
  handle(BRIDGE_CHANNELS.routerPortAdd, async (_event, ...args) => {
    const [request] = parseArgs(BRIDGE_ARGS.routerPortAdd, args);
    return deps.portSetup.add(request);
  });

  // Kredensial dari dialog diuji dulu; hanya yang berhasil masuk antrean dan diingat (keputusan pemilik 2026-12-28).
  handle(BRIDGE_CHANNELS.credentialTry, async (_event, ...args) => {
    const [req] = parseArgs(BRIDGE_ARGS.credentialTry, args);
    const cred = { username: req.username, password: req.password };
    const result = await deps.readDeviceInfo(req.brand, { host: req.host, ...cred });
    if (!result.ok) return result;
    adopt(cred, result.info.serial);
    const mac = await deviceMac(deps.bundles.peek()?.settings, req.host, deps.computerArp);
    remember({ ...req, mac }, result.info.serial, cred);
    return result;
  });

  handle(BRIDGE_CHANNELS.deviceReadRouterInfo, async (_event, ...args) => {
    const [req] = parseArgs(BRIDGE_ARGS.deviceReadRouterInfo, args);
    return deps.readRouterInfo({ host: req.host, username: req.username, password: req.password });
  });

  handle(BRIDGE_CHANNELS.injectRun, async (_event, ...args) => {
    const [req] = parseArgs(BRIDGE_ARGS.injectRun, args);
    // Gerbang tunggal jaringan komputer: alasan penahan (sudah memperhitungkan pintasan) sampai ke renderer apa adanya.
    const networkHold = deps.network.heldReason();
    if (networkHold !== null) throw new IpcError(networkHold);
    // Saling-kecualikan dengan Multi (L4.2): router yang sama tidak boleh dipakai dua mode sekaligus.
    if (deps.multi.isInjecting()) {
      // Multi yang sudah dihentikan tak bisa "dihentikan" lagi: yang tersisa sesi inject yang belum tertutup.
      const message = deps.multi.isRunning()
        ? 'Hentikan Multi dulu'
        : 'Sesi inject Multi masih ditutup. Tunggu sebentar lalu coba lagi.';
      return { ok: false, stage: 'failed', message } satisfies InjectResult;
    }
    // K12, arah BALIK dari `routerSyncBusy`: penerapan router jump (langkah 3) sedang menulis ke router yang
    // sama -- inject baru ditahan sampai `routerSyncBackupAndApply` selesai (lihat `routerApplyInFlight` di atas).
    // Minor #3 (putaran 3): teks NETRAL -- sejak Penting #1, flag ini juga dipicu silent-write C1 di latar,
    // bukan hanya `routerSyncBackupAndApply` manual, jadi "penerapan perubahan router jump" (yang menyiratkan
    // operator menekan "Terapkan...") tak selalu akurat.
    if (routerApplyInFlight) {
      return {
        ok: false,
        stage: 'failed',
        message: 'Tunggu perangkat selesai menyinkronkan konfigurasi router jump dulu',
      } satisfies InjectResult;
    }
    // Bundel dipastikan (dan yang `ready` dipromosikan) SEBELUM inject ditandai berjalan: selama berjalan promosi
    // ditahan (satu inject = satu bundel), jadi bundel siap yang tak terbaca harus menghentikan inject di sini, bukan
    // membuat runner diam-diam memakai bundel lama. Galat lain diabaikan di sini; runner melaporkannya.
    try {
      deps.bundles.ensure();
    } catch (error) {
      if (error instanceof BundleError) {
        return {
          ok: false,
          stage: 'failed',
          message: BUNDLE_ERROR_MESSAGES[error.code],
        } satisfies InjectResult;
      }
    }
    // Diperiksa sesudah semua `await`: sejak sini inject tercatat berjalan dan dapat dibatalkan.
    if (refusing) {
      return {
        ok: false,
        stage: 'failed',
        message: 'Aplikasi sedang menghentikan kegiatan',
        held: true,
      } satisfies InjectResult;
    }
    // Id yang sedang berjalan ditolak di dalam; catatan inject itu tak boleh tertimpa.
    if (running.has(req.id)) return runInjectRequest(req);
    journal.begin(req);
    let result: InjectResult | null = null;
    try {
      result = await runInjectRequest(req);
      return result;
    } finally {
      journal.finish(req, result ?? { ok: false, stage: 'failed', message: REASON_MESSAGES.error });
    }
  });

  handle(BRIDGE_CHANNELS.injectActive, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.injectActive, args);
    return journal.active();
  });

  handle(BRIDGE_CHANNELS.injectPending, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.injectPending, args);
    return journal.pending();
  });

  handle(BRIDGE_CHANNELS.injectAck, async (_event, ...args) => {
    const [ids] = parseArgs(BRIDGE_ARGS.injectAck, args);
    journal.ack(ids);
  });

  handle(BRIDGE_CHANNELS.injectCancel, async (_event, ...args) => {
    const [id] = parseArgs(BRIDGE_ARGS.injectCancel, args);
    running.get(id)?.abort();
  });

  handle(BRIDGE_CHANNELS.authStatus, async (_event, ...args): Promise<AuthStatus> => {
    parseArgs(BRIDGE_ARGS.authStatus, args);
    return deps.auth.status();
  });

  handle(BRIDGE_CHANNELS.authLogin, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.authLogin, args);
    try {
      await deps.auth.start();
    } catch {
      // Pesan asli dibuang: hanya pesan terkontrol yang sampai ke renderer.
      throw new IpcError('Tidak dapat membuka peramban sistem untuk login');
    }
  });

  handle(BRIDGE_CHANNELS.authRequestAccess, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.authRequestAccess, args);
    return deps.auth.requestAccess();
  });

  handle(BRIDGE_CHANNELS.authLogout, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.authLogout, args);
    deps.auth.logout();
  });

  handle(BRIDGE_CHANNELS.uiReload, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.uiReload, args);
    return deps.ui.reload();
  });

  handle(BRIDGE_CHANNELS.appVersion, async (_event, ...args): Promise<string> => {
    parseArgs(BRIDGE_ARGS.appVersion, args);
    return deps.app.version();
  });

  handle(BRIDGE_CHANNELS.appUpdate, async (_event, ...args): Promise<UpdateNowResult> => {
    const [expectedVersion] = parseArgs(BRIDGE_ARGS.appUpdate, args);
    return deps.app.update(expectedVersion);
  });

  handle(BRIDGE_CHANNELS.appDownload, async (_event, ...args): Promise<UpdateDownloadResult> => {
    const [expectedVersion] = parseArgs(BRIDGE_ARGS.appDownload, args);
    return deps.app.download(expectedVersion);
  });

  handle(BRIDGE_CHANNELS.appInstall, async (_event, ...args): Promise<UpdateNowResult> => {
    parseArgs(BRIDGE_ARGS.appInstall, args);
    return deps.app.install();
  });

  handle(BRIDGE_CHANNELS.appState, async (_event, ...args): Promise<AppUpdateState> => {
    parseArgs(BRIDGE_ARGS.appState, args);
    return deps.app.state();
  });

  handle(BRIDGE_CHANNELS.appReportUnsaved, async (_event, ...args): Promise<void> => {
    const [report] = parseArgs(BRIDGE_ARGS.appReportUnsaved, args);
    deps.app.reportUnsaved(report);
  });

  handle(BRIDGE_CHANNELS.appCheck, async (_event, ...args): Promise<UpdateCheckResult> => {
    parseArgs(BRIDGE_ARGS.appCheck, args);
    return deps.app.check();
  });

  handle(BRIDGE_CHANNELS.appOpenDownloads, async (_event, ...args): Promise<void> => {
    parseArgs(BRIDGE_ARGS.appOpenDownloads, args);
    try {
      await deps.app.openDownloads();
    } catch {
      // Pesan asli dibuang: hanya pesan terkontrol yang sampai ke renderer.
      throw new IpcError('Tidak dapat membuka peramban sistem');
    }
  });

  handle(BRIDGE_CHANNELS.catalogGet, async (_event, ...args): Promise<CatalogSnapshot | null> => {
    parseArgs(BRIDGE_ARGS.catalogGet, args);
    return deps.catalog.snapshot();
  });

  handle(BRIDGE_CHANNELS.catalogStatus, async (_event, ...args): Promise<CatalogStatus> => {
    parseArgs(BRIDGE_ARGS.catalogStatus, args);
    return deps.catalog.status();
  });

  handle(BRIDGE_CHANNELS.catalogRefresh, async (_event, ...args): Promise<CatalogStatus> => {
    parseArgs(BRIDGE_ARGS.catalogRefresh, args);
    return deps.catalog.refresh();
  });

  handle(BRIDGE_CHANNELS.pendingList, async (_event, ...args): Promise<PendingEntry[]> => {
    parseArgs(BRIDGE_ARGS.pendingList, args);
    return deps.pending.list();
  });

  handle(BRIDGE_CHANNELS.pendingAdd, async (_event, ...args): Promise<AddResult> => {
    const [entry] = parseArgs(BRIDGE_ARGS.pendingAdd, args);
    return deps.pending.add(entry);
  });

  handle(BRIDGE_CHANNELS.pendingRemove, async (_event, ...args) => {
    const [serial] = parseArgs(BRIDGE_ARGS.pendingRemove, args);
    deps.pending.remove(serial);
  });

  handle(BRIDGE_CHANNELS.draftLoad, async (_event, ...args): Promise<unknown[]> => {
    parseArgs(BRIDGE_ARGS.draftLoad, args);
    return draftSafe(() => deps.draft.load(), 'Draft tidak dapat dibaca');
  });

  handle(BRIDGE_CHANNELS.draftSave, async (_event, ...args) => {
    const [rows] = parseArgs(BRIDGE_ARGS.draftSave, args);
    draftSafe(() => deps.draft.save(rows), 'Draft tidak dapat disimpan');
  });

  // Mode Multi (jembatan v9): argumen divalidasi di sini (zod, tuple ketat), lalu perintah diteruskan ke host. Hanya galat
  // berpesan buatan sendiri (`IpcError`) yang sampai ke renderer.
  for (const key of MULTI_CHANNEL_KEYS) {
    handle(BRIDGE_CHANNELS[key], async (_event, ...args) => {
      const parsed = parseArgs(BRIDGE_ARGS[key], args);
      // Router dibaca SEBELUM penjaga di bawah, supaya penjaga itu dan `start` tetap satu langkah sinkron.
      if (key === 'multiStart' && deps.network.heldReason() === null && !routerApplyInFlight) {
        const { brandId } = (parsed as [{ brandId?: string }])[0];
        const held = await deps.injectPreflight({ mode: 'multi', brandId, ip: null });
        if (held !== null) throw new IpcError(held);
      }
      // Memulai batch ditolak selama jaringan menahan (spek §5.5); Hentikan dan kanal lain tetap jalan.
      if (key === 'multiStart') {
        const networkHold = deps.network.heldReason();
        if (networkHold !== null) throw new IpcError(networkHold);
        // K12, arah BALIK dari `routerSyncBusy`: sesi Multi baru tak boleh mulai selagi penerapan router jump
        // (langkah 3) sedang menulis ke router yang sama. Auto-inject berbasis lease Multi sendiri hanya memicu
        // DI DALAM sesi yang sudah berjalan, jadi menahan di sini sudah menutup jalur itu juga tanpa menyentuh
        // `multi/engine.ts`/logika lease: tak ada sesi berjalan = tak ada yang memicu auto-inject.
        // Minor #3 (putaran 3): teks NETRAL -- sama alasannya dengan pesan tolak inject tunggal di atas.
        if (routerApplyInFlight) {
          throw new IpcError('Tunggu perangkat selesai menyinkronkan konfigurasi router jump dulu');
        }
      }
      return deps.multi.handle(key, parsed as unknown[]);
    });
  }

  // Pengelola bundel UI memakai ini agar bundel tak ditukar di tengah inject (tunggal maupun Multi).
  return {
    isInjecting: isInjectBusy,
    isSingleInjecting: () => running.size > 0,
    isMultiBusy: () => deps.multi.isInjecting(),
    isRouterApplying: () => routerApplyInFlight,
    isNetworkApplying: () => networkApplyPending || deps.network.status().busy,
    refuseInjects: (on) => {
      refusing = on;
    },
    cancelInjects: () => {
      for (const controller of running.values()) controller.abort();
    },
    acquireRouterWrite,
    releaseRouterWrite,
    // Catatan butir 1 (task 6, jembatan v19): cek-dulu-klaim-belakangan -- BUKAN klaim-dulu-lepas-bila-sibuk.
    canWriteRouter: () => (routerSyncBusy() ? false : acquireRouterWrite()),
  };

  async function runInjectRequest(req: InjectRequest): Promise<InjectResult> {
    if (running.has(req.id)) {
      return {
        ok: false,
        stage: 'failed',
        message: sanitizeProgress(
          'Inject dengan id ini sedang berjalan',
          req.target.password === undefined ? [] : [req.target.password],
        ),
      };
    }
    const controller = new AbortController();
    running.set(req.id, controller);
    deps.onInjectStart?.();
    try {
      const { ip, username, password } = req.target;
      const held = await deps.injectPreflight({
        mode: 'single',
        brandId: req.brandId,
        driver: req.brand,
        ip,
      });
      if (controller.signal.aborted) {
        return { ok: false, stage: 'cancelled', message: REASON_MESSAGES.cancelled };
      }
      if (held !== null) return { ok: false, stage: 'failed', message: held, held: true };
      const run = (cred: { username: string; password: string }): Promise<InjectResult> =>
        runner.run(
          {
            id: req.id,
            mode: 'single',
            brand: req.brand,
            ...(req.brandId === undefined ? {} : { brandId: req.brandId }),
            firmwareCode: req.firmwareCode,
            target: { ip, username: cred.username, password: cred.password },
            // Butir 70: bacaan SEBELUM skrip dijalankan (dikirim renderer, `req.knownInfo`), dipakai tahap
            // `verifying` langsung tanpa menunggu bacaan baru pasca-skrip.
            ...(req.knownInfo === undefined ? {} : { knownInfo: req.knownInfo }),
          },
          controller.signal,
        );
      // Kredensial dari renderer (jembatan lama): perilaku lama persis, satu percobaan.
      if (username !== undefined && password !== undefined)
        return await run({ username, password });

      // Tanpa kredensial: bawaan profil Merk, antrean, yang diingat, lalu alternatif huruf mirip. Penolakan kredensial
      // (perangkat menolak login, belum ada skrip yang berjalan) = coba berikutnya; hasil lain, sukses maupun gagal,
      // berhenti. Pesan tiap percobaan sudah disamarkan oleh runner terhadap sandi percobaan itu, dan tak pernah memuat
      // sandi kandidat lain.
      const memory = getAttemptMemory(req.attemptSession);
      const base = baseCredential(req.brand, req.brandId);
      const mac = await deviceMac(deps.bundles.peek()?.settings, ip, deps.computerArp);
      const knownSerial = req.knownInfo?.serial?.trim() || undefined;
      let last: InjectResult | null = null;
      for (;;) {
        if (controller.signal.aborted) {
          return { ok: false, stage: 'cancelled', message: REASON_MESSAGES.cancelled };
        }
        const remembered = deps.remembered?.forHost(ip, undefined, mac) ?? [];
        const next = nextAttempt(memory, base, remembered);
        if (next === 'exhausted' || !next) break;
        const { attempt, alternative } = next;
        // Butir 71: HANYA entri yang sedang dicoba saat ini ditolak ubah/hapus di kolam — bukan seluruh
        // antrean selama Tunggal berjalan. Satu percobaan per waktu (berurutan), jadi `finally` di sini
        // selalu melepasnya sebelum percobaan berikutnya ditandai.
        if (attempt.id > 0) {
          deps.credentials.holdSingleAttempt(attempt.id);
          deps.credentials.report(
            attempt.id,
            attempt.password,
            'trying',
            undefined,
            attempt.username,
          );
        }
        let result: InjectResult;
        try {
          result = await run({ username: attempt.username, password: attempt.password });
        } catch (error) {
          if (attempt.id > 0)
            deps.credentials.report(
              attempt.id,
              attempt.password,
              'released',
              undefined,
              attempt.username,
            );
          throw error;
        } finally {
          if (attempt.id > 0) deps.credentials.releaseSingleAttempt();
        }
        last = result;
        if (result.ok) {
          deps.credentials.touch(attempt.id);
          const serial = result.info?.serial?.trim() || knownSerial;
          if (attempt.id === -1) {
            adopt(attempt, serial);
          } else if (attempt.id > 0) {
            deps.credentials.report(
              attempt.id,
              attempt.password,
              'success',
              serial,
              attempt.username,
            );
          }
          if (attempt.id !== 0 && serial) remember({ host: ip, mac }, serial, attempt);
          return result;
        }
        if (!isCredentialFailure(result.message)) {
          deps.credentials.touch(attempt.id);
          if (attempt.id > 0)
            deps.credentials.report(
              attempt.id,
              attempt.password,
              'released',
              undefined,
              attempt.username,
            );
          return result;
        }
        memory.rejected.add(pairKey(attempt));
        if (alternative) memory.alternatives += 1;
        if (attempt.id > 0)
          deps.credentials.report(
            attempt.id,
            attempt.password,
            'rejected',
            undefined,
            attempt.username,
          );
      }
      return last ?? { ok: false, stage: 'failed', message: REASON_MESSAGES.auth };
    } finally {
      running.delete(req.id);
      if (running.size === 0) deps.onInjectIdle?.();
    }
  }
}
