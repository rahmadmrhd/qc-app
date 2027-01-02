// Host mode Multi-Device di proses utama (spek 2026-11-19 §2): satu engine per aplikasi, perintah dari IPC (argumen SUDAH
// divalidasi `BRIDGE_ARGS` oleh `ipc.ts`; host tidak mengurai ulang), saling-kecualikan dengan inject tunggal, dan
// penerusan snapshot ke renderer. Kredensial dasar dibaca DI SINI dari profil di bundel aktif milik Merk yang
// dipilih (`brandId`; tanpa itu profil Ubiquiti pertama), dan renderer tak pernah mengirim sandi dasar. Galat yang sampai ke
// renderer hanya `IpcError` berpesan buatan sendiri.

import type { BRIDGE_CHANNELS } from '@countrylock/bridge-contract';
import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import { isValidHost } from '@countrylock/host';
import { PlanError } from '@countrylock/inject-plan';
import { createMultiEngine, type MultiPorts } from '@countrylock/multi/engine';
import type { MultiSnapshot } from '@countrylock/multi/snapshot';
import { BUNDLE_ERROR_MESSAGES, BundleError, type LoadedBundle } from '../bundle/bundle-session';
import type { ParallelBatch } from '../catalog/parallel-tipe';
import { findProfile } from '../inject-runner';
import { IpcError } from '../ipc-support';

/** Nama kunci kanal `multi*` di `BRIDGE_CHANNELS`/`BRIDGE_ARGS` (urutan = urutan di kontrak). */
export const MULTI_CHANNEL_KEYS = [
  'multiStart',
  'multiStop',
  'multiScan',
  'multiSetConcurrency',
  'multiSetAutoInject',
  'multiInjectDevice',
  'multiCancelDevice',
  'multiInjectAll',
  'multiStopQueue',
  'multiCancelAll',
  'multiAddCredential',
  'multiSetBlocked',
  'multiSetRegistered',
  'multiSnapshot',
  'multiPendingEvents',
  'multiAckInjected',
  'multiOpenWeb',
] as const satisfies ReadonlyArray<keyof typeof BRIDGE_CHANNELS>;

export type MultiChannelKey = (typeof MULTI_CHANNEL_KEYS)[number];

export interface MultiHostDeps {
  ports: MultiPorts;
  /** Bundel aktif; melempar `BundleError` (`NO_BUNDLE`/`CORRUPT`) bila tak ada. */
  ensureBundle(): LoadedBundle;
  /** Snapshot berubah (diteruskan ke renderer lewat `MULTI_CHANGE_EVENT`). */
  emitChange(snapshot: MultiSnapshot): void;
  /** Ada inject mode tunggal yang berjalan? (saling-kecualikan). */
  isSingleInjecting(): boolean;
  /**
   * Tipe (id Item) boleh di-inject paralel menurut katalog proses utama, dan cocok dengan batch (Merk dan firmware)?
   * Tak ditemukan atau tak cocok = `false`.
   */
  isParallelTipe(itemId: string, batch: ParallelBatch): boolean;
  openExternal(url: string): Promise<void>;
  /** Alasan inject ke `ip` tidak boleh jalan menurut keadaan router saat ini, atau `null`. */
  preflight(brandId: string | undefined, ip: string): Promise<string | null>;
  /**
   * IP komputer operator menurut bundel aktif (`network.computerIp`), atau string kosong bila tak ada bundel. Lease dengan IP
   * ini dikecualikan dari perangkat Multi; renderer tak lagi mengirim IP dikecualikan (diabaikan bila masih dikirim).
   */
  excludeIp(): string;
  /**
   * Dipanggil saat Multi berhenti sibuk (tak ada perangkat `queued`/`injecting`), dan lagi saat sesi inject yang
   * tertinggal akhirnya tertutup; melepas pemuatan halaman tertunda.
   */
  onIdle?(): void;
  /**
   * Dipanggil setelah `multiStop` selesai (Multi tak lagi berjalan), dan lagi bila sesi inject yang masih terbuka saat
   * itu akhirnya tertutup: bundel `ready` yang tertahan boleh dipakai.
   */
  onStopped?(): void;
  /** Dipanggil setelah batch Multi dimulai (mode berganti ke Multi). */
  onStarted?(): void;
}

export interface MultiHost {
  /** `args` = argumen yang sudah divalidasi zod untuk kanal itu. */
  handle(channel: MultiChannelKey, args: unknown[]): Promise<unknown>;
  isRunning(): boolean;
  /**
   * Ada perangkat yang sedang atau akan di-inject (`injecting` atau `queued`), atau sesi inject yang dibatalkan tetapi
   * belum tertutup.
   */
  isInjecting(): boolean;
  /**
   * Sasaran penampil web untuk satu perangkat: IP dari snapshot dan Merk batch yang berjalan, atau `null` bila MAC tak ada
   * di snapshot atau belum ada batch. Dipakai penampil (device-web/target.ts) dan `openWeb`.
   */
  webTarget(mac: string): { ip: string; brandId: string } | null;
  /** Perangkat Multi itu sedang di-inject (penampil tak dibuka padanya). */
  isDeviceInjecting(mac: string): boolean;
  /** Sesi inject perangkat itu belum tertutup (juga yang sudah dibatalkan dan tak lagi `injecting`). */
  hasOpenSession(mac: string): boolean;
  /**
   * Alasan inject ditahan oleh proses utama sendiri (bundel sedang diunduh) atau `null`. Sumber kedua pada penahan yang
   * sama dengan `multiSetBlocked` milik renderer; dilepas oleh status sinkron, bukan oleh renderer.
   */
  setBundleHold(reason: string | null): void;
  /**
   * Alasan inject ditahan karena jaringan komputer belum sesuai bundel, atau `null`. Sumber ketiga pada penahan yang sama,
   * dilepas oleh layanan jaringan (bukan renderer): alasan hilang sendiri begitu verdict `ok` atau tanpa bundel.
   */
  setNetworkHold(reason: string | null): void;
  /**
   * Menambah kredensial ke kolam bersama lewat engine (juga saat batch tak berjalan): perangkat Multi yang kredensialnya
   * habis dicoba sekali lagi, dan jumlah antrean ikut terpancar. Dipakai kanal `multiAddCredential` dan `credentialAdd`.
   */
  addCredential(cred: { username: string; password: string }): void;
  /** Menambah hasil scan OCR ke kolam bersama lewat engine (berlaku juga tanpa batch). */
  addScanned(entry: ScanEntry): ScanOutcome;
  /** Entri kolam diubah atau dihapus: penolakan pasangannya dilupakan mesin; `retryId` dicoba lagi. */
  forgetCredentials(
    pairs: ReadonlyArray<{ username: string; password: string }>,
    retryId?: number,
  ): void;
  dispose(): void;
}

const MSG_SINGLE_BUSY = 'Hentikan inject tunggal dulu';
const MSG_MIKROTIK_SINGLE =
  'Tipe Mikrotik ini belum dicentang "Boleh inject paralel" di Data Tipe. Pakai mode Tunggal.';
const MSG_DRAINING = 'Inject yang dibatalkan masih ditutup. Tunggu sebentar lalu mulai lagi.';

export function createMultiHost(deps: MultiHostDeps): MultiHost {
  const ports: MultiPorts = {
    ...deps.ports,
    // Arah sebaliknya dari penjaga `injectRun`: inject tunggal yang baru mulai saat Multi berjalan (diam) tak boleh
    // berbagi router dengan inject perangkat Multi (Auto Inject, Inject All, atau manual); perangkat ditandai gagal.
    async inject(req, signal, onProgress) {
      const held = await deps.preflight(req.brandId, req.ip);
      if (signal.aborted) return { ok: false, stage: 'cancelled', message: 'Dibatalkan' };
      if (held !== null) return { ok: false, stage: 'failed', message: held };
      if (deps.isSingleInjecting()) {
        return { ok: false, stage: 'failed', message: MSG_SINGLE_BUSY };
      }
      return deps.ports.inject(req, signal, onProgress);
    },
  };
  const engine = createMultiEngine(ports);
  let disposed = false;
  /** Merk batch Multi yang berjalan (profil hasil resolusi bundel, bukan kiriman renderer); null bila tak ada batch. */
  let batchBrandId: string | null = null;

  const busy = (s: MultiSnapshot): boolean => s.counts.injecting > 0 || s.counts.queued > 0;
  let wasBusy = false;
  const unsubscribe = engine.onChange((snapshot) => {
    if (disposed) return;
    deps.emitChange(snapshot);
    const nowBusy = busy(snapshot);
    if (wasBusy && !nowBusy) deps.onIdle?.();
    wasBusy = nowBusy;
  });
  // Sesi yang tertutup setelah snapshot sudah tak sibuk (atau setelah `stop()`) tak terlihat lewat `onChange`.
  const unsubscribeIdle = engine.onIdle(() => {
    if (disposed) return;
    deps.onIdle?.();
    if (!engine.snapshot().running) {
      batchBrandId = null;
      deps.onStopped?.();
    }
  });

  /** Profil Merk batch + firmware terpilih dari bundel aktif; galat bundel/profil menjadi `IpcError` berpesan buatan sendiri. */
  function resolveProfile(firmwareCode: string, brandId: string | undefined) {
    try {
      const bundle = deps.ensureBundle();
      const driver =
        bundle.settings.profiles.find((entry) => entry.brandId === brandId)?.driver ?? 'ubiquiti';
      const profile = findProfile(bundle, driver, brandId);
      const firmware = bundle.firmwares.find(
        (entry) => entry.brandId === profile.brandId && entry.code === firmwareCode,
      );
      if (!firmware) throw new IpcError(`Firmware "${firmwareCode}" tidak ada di bundel aktif`);
      if (firmware.scriptPath === null || bundle.scripts.get(firmware.scriptPath) === undefined) {
        throw new IpcError(BUNDLE_ERROR_MESSAGES.SCRIPT_MISSING);
      }
      return { profile, firmwares: bundle.firmwares };
    } catch (error) {
      if (error instanceof BundleError) throw new IpcError(BUNDLE_ERROR_MESSAGES[error.code]);
      if (error instanceof PlanError) {
        throw new IpcError(
          brandId === undefined
            ? 'Bundel aktif tidak memuat merk Ubiquiti'
            : 'Bundel aktif tidak memuat Merk ini',
        );
      }
      throw error;
    }
  }

  async function start(cfg: {
    firmwareCode: string;
    brandId?: string;
    concurrency: number;
    /** Diabaikan: diisi dari bundel (`deps.excludeIp`). */
    excludeIp?: string;
    autoInject: boolean;
    target: Parameters<typeof engine.start>[0]['target'];
  }): Promise<void> {
    // `engine.start` diam-diam tidak berbuat apa-apa bila sudah berjalan: periksa sendiri agar pesannya jelas.
    if (engine.snapshot().running) throw new IpcError('Multi sudah berjalan');
    if (deps.isSingleInjecting()) throw new IpcError(MSG_SINGLE_BUSY);
    // Seluruhnya sinkron: bundel dimuat (dan bundel `ready` dipromosikan, karena belum ada yang sibuk) tepat sebelum
    // engine berjalan, jadi satu sesi Multi memakai satu bundel dan tak ada celah untuk inject tunggal menyelip.
    const { profile, firmwares } = resolveProfile(cfg.firmwareCode, cfg.brandId);
    // Diputuskan sekali saat mulai, berlaku sepanjang batch. Tipe yang disebut renderer harus cocok dengan Merk dan
    // firmware batch; selain itu diperlakukan tak paralel.
    const parallel = deps.isParallelTipe(cfg.target.itemId, {
      brandId: profile.brandId,
      firmwareCode: cfg.firmwareCode,
      firmwares,
    });
    // Mikrotik multi-port pabrik beralamat statis sama, jadi hanya Tipe yang sudah terbukti (dicentang) yang boleh.
    if (profile.driver === 'mikrotik' && !parallel) throw new IpcError(MSG_MIKROTIK_SINGLE);
    // Satu per satu berlaku dua arah terhadap sesi batch sebelumnya yang belum tertutup: batch tak paralel tak boleh
    // mulai selagi ada sesi apa pun, dan tak ada batch yang boleh mulai selagi ada sesi dari batch tak paralel.
    if ((!parallel && engine.isBusy()) || engine.openSessions().serial > 0) {
      throw new IpcError(MSG_DRAINING);
    }
    batchBrandId = profile.brandId;
    engine.start({
      ...cfg,
      // Bundel adalah sumber tunggal: yang dikirim renderer (UI lama) tak dipakai.
      excludeIp: deps.excludeIp(),
      parallel,
      // Setiap inject memakai profil yang sama dengan kredensial dasar batch ini.
      brandId: profile.brandId,
      brand: profile.driver,
      target: { ...cfg.target },
      base: { username: profile.username, password: profile.password },
    });
    deps.onStarted?.();
  }

  function webTarget(mac: string): { ip: string; brandId: string } | null {
    const device = engine.snapshot().devices.find((d) => d.mac === mac);
    if (!device || batchBrandId === null) return null;
    return { ip: device.ip, brandId: batchBrandId };
  }

  async function openWeb(mac: string): Promise<void> {
    const device = engine.snapshot().devices.find((d) => d.mac === mac);
    if (!device) throw new IpcError('Perangkat tidak ditemukan');
    // Hanya IP/nama host yang sah dari snapshot; bentuk URL selalu `https://<ip>` (tak pernah dari renderer).
    if (!isValidHost(device.ip)) throw new IpcError('Alamat perangkat tidak valid');
    await deps.openExternal(`https://${device.ip}`);
  }

  return {
    async handle(channel, args) {
      switch (channel) {
        case 'multiStart':
          return start(args[0] as Parameters<typeof start>[0]);
        case 'multiStop':
          await engine.stop();
          batchBrandId = null;
          deps.onStopped?.();
          return undefined;
        case 'multiScan':
          await engine.scan();
          return undefined;
        case 'multiSetConcurrency':
          engine.setConcurrency(args[0] as number);
          return undefined;
        case 'multiSetAutoInject':
          engine.setAutoInject(args[0] as boolean);
          return undefined;
        case 'multiInjectDevice':
          engine.injectDevice(args[0] as string);
          return undefined;
        case 'multiCancelDevice':
          engine.cancelDevice(args[0] as string);
          return undefined;
        case 'multiInjectAll':
          engine.injectAll();
          return undefined;
        case 'multiStopQueue':
          engine.stopQueue();
          return undefined;
        case 'multiCancelAll':
          engine.cancelAll();
          return undefined;
        case 'multiAddCredential':
          engine.addCredential(args[0] as { username: string; password: string });
          return undefined;
        case 'multiSetBlocked':
          engine.setBlocked(args[0] as string | null);
          return undefined;
        case 'multiSetRegistered':
          engine.setRegistered(args[0] as string[]);
          return undefined;
        case 'multiSnapshot':
          return engine.snapshot();
        case 'multiPendingEvents':
          return engine.pendingEvents();
        case 'multiAckInjected':
          engine.ackInjected(args[0] as string[]);
          return undefined;
        case 'multiOpenWeb':
          return openWeb(args[0] as string);
      }
    },
    isRunning: () => engine.snapshot().running,
    // Termasuk sesi SSH inject yang dibatalkan tetapi belum tertutup (`engine.isBusy`).
    isInjecting: () => engine.isBusy() || busy(engine.snapshot()),
    webTarget,
    isDeviceInjecting: (mac) =>
      engine.snapshot().devices.some((d) => d.mac === mac && d.status === 'injecting'),
    hasOpenSession: (mac) => engine.hasOpenSession(mac),
    setBundleHold(reason) {
      if (!disposed) engine.setHold(reason);
    },
    setNetworkHold(reason) {
      if (!disposed) engine.setNetworkHold(reason);
    },
    addCredential(cred) {
      if (!disposed) engine.addCredential(cred);
    },
    addScanned(entry) {
      return disposed ? 'invalid' : engine.addScanned(entry);
    },
    forgetCredentials(pairs, retryId) {
      if (!disposed) engine.forgetCredentials(pairs, retryId);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      unsubscribeIdle();
      // `engine.dispose()` membatalkan semua loop (juga pembersihan kredensial) dan inject secara SINKRON (abort); Electron
      // tak menunggu di will-quit.
      engine.dispose();
    },
  };
}
