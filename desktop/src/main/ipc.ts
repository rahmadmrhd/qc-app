// Pendaftaran IPC proses utama (spek §6). Renderer TIDAK tepercaya: setiap argumen divalidasi zod
// sebelum menyentuh layanan, tidak ada kanal yang menerima jalur berkas, dan galat ke renderer tidak pernah memuat
// kata sandi (token dan sandi router tetap di proses utama; renderer hanya menerima `BundleDto` tanpa sandi router).
//
// Mode inject: `InjectRequest` selalu mode tunggal; mode Multi (jembatan v9) lewat kanal `multi*` ke `multi/host.ts`.

import {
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
  type PingResult,
  type RouterInfoResult,
  type RouterStatus,
  type UpdateNowResult,
} from '@countrylock/bridge-contract';
import { isCredentialFailure } from '@countrylock/credential-failure';
import type { ConnectTarget, PingKind } from '@countrylock/inject-plan';
import type { AddResult, PendingEntry } from '@countrylock/pending';
import type { Brand } from '@countrylock/script-template';
import {
  BUNDLE_ERROR_MESSAGES,
  BundleError,
  type BundleSession,
  toBundleDto,
} from './bundle/bundle-session';
import type { BundleSync } from './bundle/bundle-sync';
import type { CredentialAttempt } from './credentials/pool';
import type { DeviceWebHost } from './device-web/host';
import { createInjectRunner, findProfile, REASON_MESSAGES } from './inject-runner';
import { IpcError, parseArgs, sanitizeProgress } from './ipc-support';
import { MULTI_CHANNEL_KEYS, type MultiHost } from './multi/host';
import type { NetworkService } from './network/service';
import type { RouterService } from './router/service';
import type { HostKey, HostKeyOptions } from './ssh/host-key';
import type { InjectOptions, InjectOutcome } from './ssh/inject-session';
import type { DraftStore } from './store/draft-store';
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
  credentials: {
    add(cred: { username: string; password: string }): void;
    count(): number;
    candidates(base: { username: string; password: string } | null): CredentialAttempt[];
    touch(id: number): void;
    list(): Promise<CredentialListDto[]>;
    update(id: number, cred: { username: string; password: string }): Promise<boolean>;
    remove(id: number): Promise<boolean>;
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
   * Penampil web perangkat (jembatan v16). Renderer hanya mengirim sasaran dan kotak letak; URL ditentukan host dari bundel
   * dan snapshot Multi, dan hanya `DeviceWebStatus` (tanpa URL penuh atau isi halaman) yang kembali ke renderer.
   */
  deviceWeb: Pick<
    DeviceWebHost,
    'open' | 'reload' | 'close' | 'setBounds' | 'setVisible' | 'status'
  >;
  /** Login desktop (token hanya di proses utama; renderer hanya menerima `AuthStatus`). */
  auth: { status(): AuthStatus; start(): Promise<void>; logout(): void };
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
  ui: { reload(): Promise<void> };
  /**
   * Pembaruan aplikasi untuk layar penahan (jembatan v10). `update()` mengembalikan hasil terkontrol (tanpa dialog);
   * `openDownloads()` membuka halaman unduhan di peramban sistem dengan alamat dari pengaturan (bukan dari renderer).
   */
  app: {
    version(): string;
    update(): Promise<UpdateNowResult>;
    openDownloads(): Promise<void>;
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
}

export function registerIpc(deps: IpcDeps): IpcHandle {
  const running = new Map<string, AbortController>();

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

  const runner = createInjectRunner({
    ensureBundle: () => deps.bundles.ensure(),
    fetchHostKey: deps.fetchHostKey,
    runInject: deps.runInject,
    emitProgress: deps.emitProgress,
    // Tahap `verifying` (butir 64): HANYA jalur mode tunggal (lewat `ipc.ts`). `multiRunner` di `index.ts` tidak
    // menerima dep ini, jadi mesin Multi tak tersentuh (N2).
    readDeviceInfo: async (brand, conn) => {
      const result = await deps.readDeviceInfo(brand, conn);
      return result.ok ? { ok: true, info: result.info } : { ok: false };
    },
  });

  // Bundel Country Lock dari server. `bundleGet` tak pernah melempar: tak ada bundel = `null` (halaman menawarkan sinkron).
  // Promosi bundel `ready` terjadi di sini bila tak ada inject/Multi (lihat `BundleSession.refresh`).
  handle(BRIDGE_CHANNELS.bundleGet, async (_event, ...args): Promise<BundleDto | null> => {
    parseArgs(BRIDGE_ARGS.bundleGet, args);
    const bundle = deps.bundles.refresh();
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
    return deps.network.apply(confirmed);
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
    parseArgs(BRIDGE_ARGS.routerCheck, args);
    return deps.router.check();
  });

  // Penampil web perangkat (jembatan v16). Status yang dikembalikan disaring ke empat kunci tetap: tak ada URL penuh,
  // kredensial, atau isi halaman yang dapat ikut terkirim walau host kelak menambah field.
  const webStatus = (status: DeviceWebStatus): DeviceWebStatus => ({
    state: status.state,
    host: status.host,
    visible: status.visible,
    error: status.error,
  });

  handle(BRIDGE_CHANNELS.deviceWebOpen, async (_event, ...args): Promise<DeviceWebStatus> => {
    const [target] = parseArgs(BRIDGE_ARGS.deviceWebOpen, args);
    return webStatus(await deps.deviceWeb.open(target));
  });

  handle(BRIDGE_CHANNELS.deviceWebReload, async (_event, ...args): Promise<DeviceWebStatus> => {
    parseArgs(BRIDGE_ARGS.deviceWebReload, args);
    return webStatus(deps.deviceWeb.reload());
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
    deps.credentials.add(cred);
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
    return deps.credentials.list();
  });

  handle(BRIDGE_CHANNELS.credentialUpdate, async (_event, ...args): Promise<boolean> => {
    const [entry] = parseArgs(BRIDGE_ARGS.credentialUpdate, args);
    return deps.credentials.update(entry.id, {
      username: entry.username,
      password: entry.password,
    });
  });

  handle(BRIDGE_CHANNELS.credentialRemove, async (_event, ...args): Promise<boolean> => {
    const [id] = parseArgs(BRIDGE_ARGS.credentialRemove, args);
    return deps.credentials.remove(id);
  });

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
    // Tanpa kredensial: bawaan profil Merk lalu antrean; ditolak (`PERMISSION_DENIED`) = coba berikutnya, hasil lain berhenti.
    for (const attempt of deps.credentials.candidates(baseCredential(req.brand))) {
      const result = await deps.readDeviceInfo(req.brand, {
        host: req.host,
        username: attempt.username,
        password: attempt.password,
      });
      if (result.ok || result.error !== 'PERMISSION_DENIED') {
        deps.credentials.touch(attempt.id);
        return result;
      }
    }
    // Semua ditolak, atau tak ada kandidat sama sekali: galat kredensial seperti sebelumnya.
    return { ok: false, error: 'PERMISSION_DENIED' } satisfies DeviceInfoResult;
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
    return runInjectRequest(req);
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

  handle(BRIDGE_CHANNELS.authLogout, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.authLogout, args);
    deps.auth.logout();
  });

  handle(BRIDGE_CHANNELS.uiReload, async (_event, ...args) => {
    parseArgs(BRIDGE_ARGS.uiReload, args);
    await deps.ui.reload();
  });

  handle(BRIDGE_CHANNELS.appVersion, async (_event, ...args): Promise<string> => {
    parseArgs(BRIDGE_ARGS.appVersion, args);
    return deps.app.version();
  });

  handle(BRIDGE_CHANNELS.appUpdate, async (_event, ...args): Promise<UpdateNowResult> => {
    parseArgs(BRIDGE_ARGS.appUpdate, args);
    return deps.app.update();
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
      // Memulai batch ditolak selama jaringan menahan (spek §5.5); Hentikan dan kanal lain tetap jalan.
      if (key === 'multiStart') {
        const networkHold = deps.network.heldReason();
        if (networkHold !== null) throw new IpcError(networkHold);
      }
      return deps.multi.handle(key, parsed as unknown[]);
    });
  }

  // Pengelola bundel UI memakai ini agar bundel tak ditukar di tengah inject (tunggal maupun Multi).
  return {
    isInjecting: () => running.size > 0 || deps.multi.isInjecting(),
    isSingleInjecting: () => running.size > 0,
    isMultiBusy: () => deps.multi.isInjecting(),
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

      // Tanpa kredensial: bawaan profil Merk lalu antrean. Penolakan kredensial (perangkat menolak login, belum ada skrip
      // yang berjalan) = coba berikutnya; hasil lain, sukses maupun gagal, berhenti. Pesan tiap percobaan sudah disamarkan
      // oleh runner terhadap sandi percobaan itu, dan tak pernah memuat sandi kandidat lain.
      let last: InjectResult | null = null;
      for (const attempt of deps.credentials.candidates(baseCredential(req.brand, req.brandId))) {
        if (controller.signal.aborted) {
          return { ok: false, stage: 'cancelled', message: REASON_MESSAGES.cancelled };
        }
        // Butir 71: HANYA entri yang sedang dicoba saat ini ditolak ubah/hapus di kolam — bukan seluruh
        // antrean selama Tunggal berjalan. Satu percobaan per waktu (berurutan), jadi `finally` di sini
        // selalu melepasnya sebelum percobaan berikutnya ditandai.
        deps.credentials.holdSingleAttempt(attempt.id);
        let result: InjectResult;
        try {
          result = await run(attempt);
        } finally {
          deps.credentials.releaseSingleAttempt();
        }
        last = result;
        if (result.ok || !isCredentialFailure(result.message)) {
          deps.credentials.touch(attempt.id);
          return result;
        }
      }
      return last ?? { ok: false, stage: 'failed', message: REASON_MESSAGES.auth };
    } finally {
      running.delete(req.id);
      if (running.size === 0) deps.onInjectIdle?.();
    }
  }
}
