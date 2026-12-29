// Pengendali pembaruan otomatis aplikasi (spek desktop 5.5, rencana bagian 4). Murni terhadap Electron: semua dependensi
// (updater, dialog, pewaktu, status inject) disuntik agar dapat diuji tanpa Electron.
//
// Aturan: cek tertunda saat mulai lalu tiap 6 jam; unduhan TIDAK otomatis (pengguna memilih dulu; "Nanti" dan unduhan gagal
// ditawarkan lagi pada cek berikutnya, versi yang sudah terunduh tidak); pembaruan hanya naik
// (provider yang menjamin); tidak pernah mengecek, meminta restart, atau memasang saat inject Country Lock berjalan (tawaran
// restart ditunda dan dicoba lagi; pemasangan saat keluar tetap berlaku). Dialog bawaan OS; pemeriksaan manual dari UI lewat `check()` (jembatan v27).
import type {
  AppUpdateState,
  UpdateCheckResult,
  UpdateDownloadResult,
  UpdateNowResult,
} from '@countrylock/bridge-contract';
import { normalizeServerUrl } from '../settings';

export const START_DELAY_MS = 90 * 1000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const BUSY_RETRY_MS = 30 * 1000;
export const PROGRESS_POLL_MS = 500;
const IDLE_POLL_MS = 1000;
const DOWNLOAD_FAILED = 'Pembaruan gagal diunduh';
const NOTES_MAX_CHARS = 600;
/** Dialog di aplikasi dapat digulir, jadi batasnya jauh lebih longgar daripada dialog bawaan OS. */
const CHECK_NOTES_MAX_CHARS = 10_000;
/** Netral: server juga menjawab 404 saat folder rilis tak terbaca, jadi "sudah terbaru" tak bisa dipastikan. */
const NO_UPDATE = 'Tidak ada pembaruan yang ditemukan';
const CHECK_FAILED = 'Gagal memeriksa pembaruan';
/**
 * Batas TOTAL unduhan, agar unduhan macet tak mengunci dialog selamanya. Bukan batas "tanpa kemajuan": server (Bun) tak
 * mengirim `content-length`, jadi `download-progress` tak pernah dipancarkan. 125 MB dalam 30 menit = sekitar 0,6 Mbps.
 */
export const DOWNLOAD_MAX_MS = 30 * 60 * 1000;

/** Subset `autoUpdater` (electron-updater) yang dipakai; fake di tes. */
export interface AppUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  disableDifferentialDownload: boolean;
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean;
    updateInfo: { version: string; releaseNotes?: unknown; files?: { size?: number }[] };
    cancellationToken?: DownloadToken;
  } | null>;
  downloadUpdate(token?: DownloadToken): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

/** `CancellationToken` milik electron-updater, diambil dari hasil cek. */
export interface DownloadToken {
  cancel(): void;
}

export interface MessageBoxOptions {
  type: 'info';
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  noLink: boolean;
}

export interface AppUpdaterDeps {
  updater: AppUpdaterLike;
  dialog: { showMessageBox(options: MessageBoxOptions): Promise<{ response: number }> };
  /** Inject Country Lock ATAU apply router jump (K13, perbaikan final putaran whole-branch) berjalan? Selama
   *  true tak ada cek, restart, atau pemasangan. */
  isBusy: () => boolean;
  /**
   * Pesan "sibuk" untuk `updateNow()` (perbaikan final putaran whole-branch, K13) -- dipanggil HANYA saat
   * `isBusy()` true, supaya teksnya dapat membedakan sebab apply router dari sebab inject (operator tak boleh
   * mengira keduanya sama; restart auto-updater di tengah apply ke router nyata beda konsekuensi dari di tengah
   * inject biasa). Opsional, demi kompatibilitas mundur pemanggil/tes lama: tanpa field ini, teks bawaan "Inject
   * sedang berjalan, tunggu selesai dulu" tetap dipakai.
   */
  busyMessage?: () => string;
  /** Byte berkas sementara unduhan yang berubah sejak `since` (server tak mengirim `content-length`). */
  downloadedBytes?: (since: number) => number;
  onState?: (state: AppUpdateState) => void;
  /** Alasan menahan "Pasang sekarang" (kegiatan selain yang sudah dicakup `isBusy`). */
  installHold?: () => string | null;
  /** Alasan menahan mulai ulang yang tak diminta saat itu juga: dialog OS dan layar "Perlu pembaruan". */
  restartHold?: () => string | null;
  /** Penanda "jalankan tersembunyi" sebelum pasang saat ditutup; `false` = gagal ditulis, jadi jangan pasang. */
  markRelaunch?: () => boolean;
  clearRelaunch?: () => void;
  /** Cek terakhir gagal (jaringan, server, tanda tangan)? Dilaporkan provider. */
  lastCheckFailed?: () => boolean;
  log: (message: string) => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

export interface AppUpdater {
  start(): void;
  checkNow(): Promise<void>;
  /**
   * Memperbarui sekarang TANPA dialog (dipanggil layar penahan saat versi aplikasi di bawah `minClient` server):
   * periksa, unduh, lalu pasang dan mulai ulang. Selama ada kegiatan, menunggu sampai selesai.
   * Tak pernah menjalankan dialog "Perbarui sekarang/Nanti".
   */
  updateNow(expectedVersion?: string): Promise<UpdateNowResult>;
  /** Unduh saja (tombol "Unduh"); pemasangan lewat `installNow()` atau `installOnClose()`. */
  download(expectedVersion?: string): Promise<UpdateDownloadResult>;
  /** "Pasang sekarang": hanya yang sudah terunduh; ditahan inject dan isian belum tersimpan. */
  installNow(): UpdateNowResult;
  /** Jendela ditutup (kegiatan sudah dikonfirmasi `close-guard`): pasang senyap lalu jalan tersembunyi. */
  installOnClose(): boolean;
  state(): AppUpdateState;
  /** Tombol "Periksa pembaruan": cek saja, UI yang meminta konfirmasi lalu mengunduh. */
  check(): Promise<UpdateCheckResult>;
  stop(): void;
}

export function shouldRunAppUpdater(input: {
  isPackaged: boolean;
  smoke: boolean;
  smokeUi: boolean;
  serverUrl: string;
  publicKeyPem: string | null;
}): boolean {
  return (
    input.isPackaged &&
    !input.smoke &&
    !input.smokeUi &&
    input.publicKeyPem !== null &&
    normalizeServerUrl(input.serverUrl) !== null
  );
}

function notesOf(raw: unknown, max = NOTES_MAX_CHARS): string {
  if (typeof raw !== 'string') return 'Berisi perbaikan dan peningkatan.';
  const text = raw.trim();
  if (text === '') return 'Berisi perbaikan dan peningkatan.';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function createAppUpdater(deps: AppUpdaterDeps): AppUpdater {
  const { updater, dialog, isBusy, log, setTimer, clearTimer } = deps;
  const busyMessage = (): string =>
    deps.busyMessage?.() ?? 'Inject sedang berjalan, tunggu selesai dulu';
  let running = false;
  let nextCheck: unknown = null;
  let retry: unknown = null;
  /**
   * Versi yang sudah terunduh pada sesi ini: tak ditanyakan atau diunduh lagi (terpasang saat keluar). "Nanti" dan unduhan
   * yang gagal TIDAK dicatat di sini, jadi ditawarkan lagi pada cek berikutnya (spek 5.5; keputusan pemilik 2026-11-18).
   */
  const downloaded = new Set<string>();

  let state: AppUpdateState = { status: 'idle' };
  let inFlight: Promise<void> | null = null;

  function setState(next: AppUpdateState): void {
    state = next;
    deps.onState?.(next);
  }

  type Found = NonNullable<Awaited<ReturnType<AppUpdaterLike['checkForUpdates']>>>;

  /** Mengunduh sambil memancarkan progres; berhasil = `ready`, gagal = `idle` (electron-updater mengosongkan `pending`). */
  function fetchUpdate(found: Found): Promise<void> {
    const { version } = found.updateInfo;
    const total = found.updateInfo.files?.[0]?.size ?? 0;
    const token = found.cancellationToken;
    const since = Date.now();
    let transferred = 0;
    let poll: unknown = null;
    const tick = (): void => {
      poll = setTimer(() => {
        const bytes = deps.downloadedBytes?.(since) ?? 0;
        const next = total > 0 ? Math.min(bytes, total) : bytes;
        if (next !== transferred) {
          transferred = next;
          setState({ status: 'downloading', version, transferred, total });
        }
        tick();
      }, PROGRESS_POLL_MS);
    };
    // `cancel()` hanya menolak promise; permintaan HTTP lama tak diputus dan mengalir di latar sampai selesai.
    const limit = setTimer(() => token?.cancel(), DOWNLOAD_MAX_MS);
    setState({ status: 'downloading', version, transferred: 0, total });
    tick();
    inFlight = (async () => {
      try {
        await updater.downloadUpdate(token);
        downloaded.add(version);
        updater.autoInstallOnAppQuit = true;
        setState({ status: 'ready', version });
      } catch (error) {
        downloaded.clear();
        setState({ status: 'idle', error: DOWNLOAD_FAILED });
        throw error;
      } finally {
        clearTimer(limit);
        clearTimer(poll);
        inFlight = null;
      }
    })();
    return inFlight;
  }

  /** Penanda lama dibuang dulu: pasang lewat tombol selalu tampil seperti biasa. */
  function restartNow(): void {
    deps.clearRelaunch?.();
    // Senyap dan jalankan ulang setelah terpasang.
    updater.quitAndInstall(true, true);
  }

  const restartHeld = (): boolean => isBusy() || (deps.restartHold?.() ?? null) !== null;

  /** Menunggu sampai tenang dua kali berturut-turut (renderer masih menyimpan sesudah inject). */
  async function whenFree(held: () => boolean): Promise<void> {
    let calm = held() ? 0 : 2;
    while (calm < 2) {
      await new Promise<void>((resolve) => setTimer(resolve, IDLE_POLL_MS));
      calm = held() ? 0 : calm + 1;
    }
  }

  function installNow(): UpdateNowResult {
    if (state.status !== 'ready') {
      return { status: 'unavailable', message: 'Belum ada pembaruan yang siap dipasang' };
    }
    if (isBusy()) return { status: 'busy', message: busyMessage() };
    const hold = deps.installHold?.() ?? null;
    if (hold !== null) return { status: 'busy', message: hold };
    restartNow();
    return { status: 'restarting', message: 'Memasang pembaruan, aplikasi akan mulai ulang...' };
  }

  function installOnClose(): boolean {
    if (state.status !== 'ready' || isBusy()) return false;
    if (!(deps.markRelaunch?.() ?? false)) return false;
    updater.quitAndInstall(true, true);
    return true;
  }

  function scheduleCheck(ms: number): void {
    if (nextCheck !== null) clearTimer(nextCheck);
    nextCheck = setTimer(() => {
      void checkNow().finally(() => scheduleCheck(CHECK_INTERVAL_MS));
    }, ms);
  }

  async function offerRestart(version: string): Promise<void> {
    // Sudah diganti unduhan lain: tak ada yang ditawarkan.
    if (state.status !== 'ready' || state.version !== version) return;
    const later = (): void => {
      retry = setTimer(() => void offerRestart(version), BUSY_RETRY_MS);
    };
    // Jangan mengganggu kegiatan; tetap terpasang saat jendela ditutup.
    if (restartHeld()) return later();
    const answer = await dialog.showMessageBox({
      type: 'info',
      title: 'Pembaruan siap dipasang',
      message: `QC App ${version} sudah diunduh.`,
      detail:
        'Mulai ulang sekarang buat memasangnya, atau nanti otomatis terpasang saat jendela ditutup.',
      buttons: ['Mulai ulang sekarang', 'Nanti saat ditutup'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (answer.response !== 0) return;
    // Selama dialog terbuka unduhan lain bisa mengganti atau menghapus berkasnya.
    const current = state as AppUpdateState;
    if (current.status !== 'ready' || current.version !== version) return;
    if (restartHeld()) return later();
    restartNow();
  }

  async function checkNow(): Promise<void> {
    if (running || isBusy()) return;
    running = true;
    try {
      const result = await updater.checkForUpdates();
      if (!result?.isUpdateAvailable) return;
      const version = result.updateInfo.version;
      if (downloaded.has(version)) return;
      const answer = await dialog.showMessageBox({
        type: 'info',
        title: 'Pembaruan QC App',
        message: `QC App versi ${version} tersedia.`,
        detail: notesOf(result.updateInfo.releaseNotes),
        buttons: ['Perbarui sekarang', 'Nanti'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (answer.response !== 0) return;
      await fetchUpdate(result);
      await offerRestart(version);
    } catch (error) {
      log(`Pembaruan aplikasi gagal: ${String(error).slice(0, 200)}`);
    } finally {
      running = false;
    }
  }

  function noUpdate(): { status: 'up-to-date' | 'failed'; message: string } {
    return deps.lastCheckFailed?.()
      ? { status: 'failed', message: CHECK_FAILED }
      : { status: 'up-to-date', message: NO_UPDATE };
  }

  /** Cek lalu unduh; `expectedVersion` = batal bila rilis sudah berganti dari yang dikonfirmasi. */
  async function checkAndFetch(expectedVersion?: string): Promise<UpdateDownloadResult> {
    try {
      const result = await updater.checkForUpdates();
      if (!result?.isUpdateAvailable) return noUpdate();
      // Rilis baru bisa terbit selagi dialog terbuka: yang dipasang harus versi yang catatannya sudah dibaca.
      if (expectedVersion !== undefined && result.updateInfo.version !== expectedVersion) {
        return {
          status: 'failed',
          message: 'Ada versi yang lebih baru lagi. Periksa pembaruan lagi.',
        };
      }
      await fetchUpdate(result);
      return { status: 'ready', message: 'Pembaruan siap dipasang' };
    } catch (error) {
      log(`Pembaruan aplikasi gagal: ${String(error).slice(0, 200)}`);
      return { status: 'failed', message: DOWNLOAD_FAILED };
    }
  }

  async function download(expectedVersion?: string): Promise<UpdateDownloadResult> {
    if (running) return { status: 'busy', message: 'Pembaruan sedang berjalan' };
    if (isBusy()) return { status: 'busy', message: busyMessage() };
    running = true;
    try {
      return await checkAndFetch(expectedVersion);
    } finally {
      running = false;
    }
  }

  async function runUpdateNow(expectedVersion?: string): Promise<UpdateNowResult> {
    // Tak mengecek atau mengunduh selama inject.
    await whenFree(isBusy);
    if (inFlight) {
      // Unduhan yang sedang berjalan (tombol "Unduh" atau dialog OS) ditumpangi.
      try {
        await inFlight;
      } catch {
        return { status: 'failed', message: DOWNLOAD_FAILED };
      }
    } else if (running) {
      // Dialog OS "Mulai ulang" masih terbuka (`running`), tetapi unduhannya sudah siap.
      if (state.status !== 'ready') return { status: 'busy', message: 'Pembaruan sedang berjalan' };
    } else {
      running = true;
      try {
        const result = await checkAndFetch(expectedVersion);
        if (result.status !== 'ready') return { status: result.status, message: result.message };
      } finally {
        running = false;
      }
    }
    await whenFree(restartHeld);
    if ((state as AppUpdateState).status !== 'ready') {
      return { status: 'failed', message: DOWNLOAD_FAILED };
    }
    restartNow();
    return { status: 'restarting', message: 'Memasang pembaruan, aplikasi akan mulai ulang...' };
  }

  let updating: Promise<UpdateNowResult> | null = null;
  function updateNow(expectedVersion?: string): Promise<UpdateNowResult> {
    updating ??= runUpdateNow(expectedVersion).finally(() => {
      updating = null;
    });
    return updating;
  }

  async function check(): Promise<UpdateCheckResult> {
    if (running) return { status: 'busy', message: 'Pembaruan sedang berjalan' };
    if (isBusy()) return { status: 'busy', message: busyMessage() };
    running = true;
    try {
      const result = await updater.checkForUpdates();
      if (!result?.isUpdateAvailable) return noUpdate();
      const { version, releaseNotes } = result.updateInfo;
      return { status: 'available', version, notes: notesOf(releaseNotes, CHECK_NOTES_MAX_CHARS) };
    } catch (error) {
      log(`Pemeriksaan pembaruan gagal: ${String(error).slice(0, 200)}`);
      return { status: 'failed', message: CHECK_FAILED };
    } finally {
      running = false;
    }
  }

  return {
    start() {
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = true;
      // Tanpa berkas blockmap di sumber kita: unduhan penuh saja (diff akan gagal diam-diam lalu jatuh ke penuh).
      updater.disableDifferentialDownload = true;
      scheduleCheck(START_DELAY_MS);
    },
    checkNow,
    updateNow,
    download,
    installNow,
    installOnClose,
    state: () => state,
    check,
    stop() {
      if (nextCheck !== null) clearTimer(nextCheck);
      if (retry !== null) clearTimer(retry);
      nextCheck = null;
      retry = null;
    },
  };
}
