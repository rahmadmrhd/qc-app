// Pengendali pembaruan otomatis aplikasi (spek desktop 5.5, rencana bagian 4). Murni terhadap Electron: semua dependensi
// (updater, dialog, pewaktu, status inject) disuntik agar dapat diuji tanpa Electron.
//
// Aturan: cek tertunda saat mulai lalu tiap 6 jam; unduhan TIDAK otomatis (pengguna memilih dulu; "Nanti" dan unduhan gagal
// ditawarkan lagi pada cek berikutnya, versi yang sudah terunduh tidak); pembaruan hanya naik
// (provider yang menjamin); tidak pernah mengecek, meminta restart, atau memasang saat inject Country Lock berjalan (tawaran
// restart ditunda dan dicoba lagi; pemasangan saat keluar tetap berlaku). Dialog bawaan OS; pemeriksaan manual dari UI lewat `check()` (jembatan v27).
import type { UpdateCheckResult, UpdateNowResult } from '@countrylock/bridge-contract';
import { normalizeServerUrl } from '../settings';

export const START_DELAY_MS = 90 * 1000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const BUSY_RETRY_MS = 30 * 1000;
const NOTES_MAX_CHARS = 600;
/** Dialog di aplikasi dapat digulir, jadi batasnya jauh lebih longgar daripada dialog bawaan OS. */
const CHECK_NOTES_MAX_CHARS = 10_000;
/** Netral: server juga menjawab 404 saat folder rilis tak terbaca, jadi "sudah terbaru" tak bisa dipastikan. */
const NO_UPDATE = 'Tidak ada pembaruan yang ditemukan';
const CHECK_FAILED = 'Gagal memeriksa pembaruan';
/** Unduhan tanpa kemajuan selama ini dibatalkan; `net` Electron tak menjalankan batas waktu soket bawaan updater. */
export const DOWNLOAD_STALL_MS = 60 * 1000;

/** Subset `autoUpdater` (electron-updater) yang dipakai; fake di tes. */
export interface AppUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  disableDifferentialDownload: boolean;
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean;
    updateInfo: { version: string; releaseNotes?: unknown };
    cancellationToken?: DownloadToken;
  } | null>;
  downloadUpdate(token?: DownloadToken): Promise<unknown>;
  on?(event: 'download-progress', listener: () => void): unknown;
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
   * periksa, unduh, lalu pasang dan mulai ulang. Tak pernah menjalankan dialog "Perbarui sekarang/Nanti".
   */
  updateNow(expectedVersion?: string): Promise<UpdateNowResult>;
  /** Tombol "Periksa pembaruan": cek saja, UI yang meminta konfirmasi lalu memanggil `updateNow()`. */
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

  let onProgress = (): void => {};
  updater.on?.('download-progress', () => onProgress());

  async function download(token: DownloadToken | undefined): Promise<void> {
    let stall: unknown = null;
    const arm = () => {
      if (stall !== null) clearTimer(stall);
      stall = setTimer(() => token?.cancel(), DOWNLOAD_STALL_MS);
    };
    onProgress = arm;
    arm();
    try {
      await updater.downloadUpdate(token);
    } finally {
      onProgress = () => {};
      clearTimer(stall);
    }
  }

  function scheduleCheck(ms: number): void {
    if (nextCheck !== null) clearTimer(nextCheck);
    nextCheck = setTimer(() => {
      void checkNow().finally(() => scheduleCheck(CHECK_INTERVAL_MS));
    }, ms);
  }

  async function offerRestart(version: string): Promise<void> {
    if (isBusy()) {
      // Jangan mengganggu inject yang berjalan; tetap terpasang saat aplikasi ditutup (`autoInstallOnAppQuit`).
      retry = setTimer(() => void offerRestart(version), BUSY_RETRY_MS);
      return;
    }
    const answer = await dialog.showMessageBox({
      type: 'info',
      title: 'Pembaruan siap dipasang',
      message: `QC App ${version} sudah diunduh.`,
      detail:
        'Mulai ulang sekarang buat memasangnya, atau nanti otomatis terpasang saat aplikasi ditutup.',
      buttons: ['Mulai ulang sekarang', 'Nanti saat keluar'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (answer.response === 0) {
      if (isBusy()) {
        retry = setTimer(() => void offerRestart(version), BUSY_RETRY_MS);
        return;
      }
      // Senyap dan jalankan ulang setelah terpasang.
      updater.quitAndInstall(true, true);
    }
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
      await download(result.cancellationToken);
      downloaded.add(version);
      updater.autoInstallOnAppQuit = true;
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

  async function updateNow(expectedVersion?: string): Promise<UpdateNowResult> {
    if (running) return { status: 'busy', message: 'Pembaruan sedang berjalan' };
    if (isBusy()) {
      return { status: 'busy', message: busyMessage() };
    }
    running = true;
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
      await download(result.cancellationToken);
      downloaded.add(result.updateInfo.version);
      updater.autoInstallOnAppQuit = true;
      // Inject/apply bisa mulai selama unduhan berjalan: jangan menutup aplikasinya, pasang saat keluar saja.
      if (isBusy()) {
        return { status: 'busy', message: busyMessage() };
      }
      updater.quitAndInstall(true, true);
      return { status: 'restarting', message: 'Memasang pembaruan, aplikasi akan mulai ulang...' };
    } catch (error) {
      log(`Pembaruan aplikasi gagal: ${String(error).slice(0, 200)}`);
      return { status: 'failed', message: 'Pembaruan gagal diunduh' };
    } finally {
      running = false;
    }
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
    check,
    stop() {
      if (nextCheck !== null) clearTimer(nextCheck);
      if (retry !== null) clearTimer(retry);
      nextCheck = null;
      retry = null;
    },
  };
}
