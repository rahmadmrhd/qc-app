import type { AppUpdateState } from '@countrylock/bridge-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AppUpdaterLike,
  BUSY_RETRY_MS,
  CHECK_INTERVAL_MS,
  createAppUpdater,
  DOWNLOAD_MAX_MS,
  PROGRESS_POLL_MS,
  START_DELAY_MS,
  shouldRunAppUpdater,
} from './app-updater';

describe('shouldRunAppUpdater', () => {
  const base = {
    isPackaged: true,
    smoke: false,
    smokeUi: false,
    serverUrl: 'https://qc.example.test',
    publicKeyPem: 'PEM',
  };
  it('aktif hanya bila dikemas, bukan smoke, serverUrl sah, dan kunci publik ada', () => {
    expect(shouldRunAppUpdater(base)).toBe(true);
    expect(shouldRunAppUpdater({ ...base, isPackaged: false })).toBe(false);
    expect(shouldRunAppUpdater({ ...base, smoke: true })).toBe(false);
    expect(shouldRunAppUpdater({ ...base, smokeUi: true })).toBe(false);
    expect(shouldRunAppUpdater({ ...base, publicKeyPem: null })).toBe(false);
    expect(shouldRunAppUpdater({ ...base, serverUrl: 'http://qc.example.test' })).toBe(false);
    expect(shouldRunAppUpdater({ ...base, serverUrl: 'bukan url' })).toBe(false);
  });
  it('http localhost (pengembangan) sah', () => {
    expect(shouldRunAppUpdater({ ...base, serverUrl: 'http://localhost:8788' })).toBe(true);
  });
});

interface Harness {
  updater: AppUpdaterLike & {
    checkForUpdates: ReturnType<typeof vi.fn>;
    downloadUpdate: ReturnType<typeof vi.fn>;
    quitAndInstall: ReturnType<typeof vi.fn>;
  };
  showMessageBox: ReturnType<typeof vi.fn>;
  logs: string[];
  timers: Array<{ id: number; fn: () => void; ms: number; cleared: boolean }>;
  busy: { value: boolean };
  api: ReturnType<typeof createAppUpdater>;
  runTimer: (index?: number) => Promise<void>;
}

const available = (version: string, notes: string | null = 'Perbaikan kecil.') => ({
  isUpdateAvailable: true,
  updateInfo: { version, releaseNotes: notes },
});
const none = () => ({ isUpdateAvailable: false, updateInfo: { version: '1.0.0' } });

function harness(
  answers: number[],
  checkResult: unknown = available('1.1.0'),
  over: Partial<Parameters<typeof createAppUpdater>[0]> = {},
): Harness {
  const updater = {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    disableDifferentialDownload: false,
    checkForUpdates: vi.fn(async () => checkResult),
    downloadUpdate: vi.fn(async () => []),
    quitAndInstall: vi.fn(),
  } as Harness['updater'];
  const queue = [...answers];
  const showMessageBox = vi.fn(async () => ({ response: queue.shift() ?? 1 }));
  const logs: string[] = [];
  const timers: Harness['timers'] = [];
  const busy = { value: false };
  const api = createAppUpdater({
    updater,
    dialog: { showMessageBox },
    isBusy: () => busy.value,
    log: (message) => logs.push(message),
    setTimer: (fn, ms) => {
      const entry = { id: timers.length, fn, ms, cleared: false };
      timers.push(entry);
      return entry.id;
    },
    clearTimer: (handle) => {
      const entry = timers[handle as number];
      if (entry) entry.cleared = true;
    },
    ...over,
  });
  return {
    updater,
    showMessageBox,
    logs,
    timers,
    busy,
    api,
    runTimer: async (index = timers.length - 1) => {
      timers[index]?.fn();
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

const lastTimer = (h: Harness) => h.timers.filter((t) => !t.cleared).at(-1);

describe('createAppUpdater', () => {
  it('start: mematikan unduh otomatis dan diff, menunda cek pertama, lalu mengulang tiap 6 jam', async () => {
    const h = harness([1], none());
    h.api.start();
    expect(h.updater.autoDownload).toBe(false);
    expect(h.updater.disableDifferentialDownload).toBe(true);
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled();
    expect(lastTimer(h)?.ms).toBe(START_DELAY_MS);
    await h.runTimer();
    expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(lastTimer(h)?.ms).toBe(CHECK_INTERVAL_MS);
    expect(CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1000);
  });

  it('pembaruan sah menampilkan dialog berisi versi dan catatan; tanpa pembaruan tidak ada dialog', async () => {
    const h = harness([1], available('1.1.0', 'Catatan penting.'));
    await h.api.checkNow();
    expect(h.showMessageBox).toHaveBeenCalledTimes(1);
    const options = h.showMessageBox.mock.calls[0]?.[0] as {
      message: string;
      detail: string;
      buttons: string[];
    };
    expect(options.message).toContain('1.1.0');
    expect(options.detail).toContain('Catatan penting.');
    expect(options.buttons).toEqual(['Perbarui sekarang', 'Nanti']);
    const quiet = harness([], none());
    await quiet.api.checkNow();
    expect(quiet.showMessageBox).not.toHaveBeenCalled();
  });

  it('catatan panjang dipotong; catatan kosong tetap menampilkan dialog', async () => {
    const h = harness([1], available('1.1.0', 'x'.repeat(5000)));
    await h.api.checkNow();
    const options = h.showMessageBox.mock.calls[0]?.[0] as { detail: string } | undefined;
    const detail = options?.detail ?? '';
    expect(detail).not.toBe('');
    expect(detail.length).toBeLessThan(700);
    const empty = harness([1], available('1.1.0', null));
    await empty.api.checkNow();
    expect(empty.showMessageBox).toHaveBeenCalledTimes(1);
  });

  it('"Nanti": tak mengunduh, lalu ditawarkan lagi pada cek berikutnya (spek 5.5, keputusan pemilik 2026-11-18)', async () => {
    const h = harness([1, 1]);
    await h.api.checkNow();
    expect(h.showMessageBox).toHaveBeenCalledTimes(1);
    expect(h.updater.downloadUpdate).not.toHaveBeenCalled();
    await h.api.checkNow();
    expect(h.showMessageBox).toHaveBeenCalledTimes(2);
    expect(h.updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('versi yang sudah terunduh tidak ditanyakan atau diunduh lagi pada cek berikutnya', async () => {
    const h = harness([0, 1]);
    await h.api.checkNow();
    expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1);
    await h.api.checkNow();
    expect(h.showMessageBox).toHaveBeenCalledTimes(2); // pilihan awal + tawaran restart, tanpa tawaran baru
    expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('versi yang lebih baru lagi ditawarkan walau versi sebelumnya ditunda', async () => {
    const h = harness([1, 1], available('1.1.0'));
    await h.api.checkNow();
    h.updater.checkForUpdates.mockResolvedValue(available('1.2.0'));
    await h.api.checkNow();
    expect(h.showMessageBox).toHaveBeenCalledTimes(2);
  });

  it('"Perbarui sekarang": mengunduh lalu menawarkan restart; "Mulai ulang" memanggil quitAndInstall', async () => {
    const h = harness([0, 0]);
    await h.api.checkNow();
    expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(h.showMessageBox).toHaveBeenCalledTimes(2);
    expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(h.updater.autoInstallOnAppQuit).toBe(true);
  });

  it('"Saat keluar" setelah unduh: tidak restart, tetap dipasang saat keluar', async () => {
    const h = harness([0, 1]);
    await h.api.checkNow();
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    expect(h.updater.autoInstallOnAppQuit).toBe(true);
  });

  it('inject berjalan: tawaran restart ditunda (dicoba lagi), tak pernah quitAndInstall saat sibuk', async () => {
    const h = harness([0, 0]);
    // Inject dimulai SETELAH pengguna memilih "Perbarui sekarang" (selagi dialog pertama terbuka/unduhan berjalan).
    h.showMessageBox.mockImplementationOnce(async () => {
      h.busy.value = true;
      return { response: 0 };
    });
    await h.api.checkNow();
    expect(h.showMessageBox).toHaveBeenCalledTimes(1); // hanya dialog pertama
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    expect(h.updater.autoInstallOnAppQuit).toBe(true);
    h.busy.value = false;
    await h.runTimer();
    expect(h.showMessageBox).toHaveBeenCalledTimes(2);
    expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('cek saat inject berjalan dilewati; galat dicatat tanpa melempar', async () => {
    const h = harness([1]);
    h.busy.value = true;
    await h.api.checkNow();
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled();
    h.busy.value = false;
    h.updater.checkForUpdates.mockRejectedValue(new Error('jaringan putus'));
    await expect(h.api.checkNow()).resolves.toBeUndefined();
    expect(h.logs.length).toBeGreaterThan(0);
    expect(h.logs.join(' ')).not.toMatch(/github|rahmad|qc-app/i);
  });

  it('galat unduh dicatat dan tidak menjatuhkan aplikasi', async () => {
    const h = harness([0]);
    h.updater.downloadUpdate.mockRejectedValue(new Error('terputus'));
    await expect(h.api.checkNow()).resolves.toBeUndefined();
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('unduhan yang gagal dicoba lagi (ditawarkan lagi) pada cek berikutnya', async () => {
    const h = harness([0, 0, 0]);
    h.updater.downloadUpdate.mockRejectedValueOnce(new Error('terputus'));
    await h.api.checkNow();
    expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    await h.api.checkNow();
    expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(2);
    expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('checkNow bersamaan hanya satu yang berjalan', async () => {
    const h = harness([1]);
    await Promise.all([h.api.checkNow(), h.api.checkNow()]);
    expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('stop membatalkan pewaktu', () => {
    const h = harness([]);
    h.api.start();
    h.api.stop();
    expect(h.timers.every((t) => t.cleared)).toBe(true);
  });
});

describe('updateNow (layar penahan, tanpa dialog)', () => {
  it('tanpa pembaruan: up-to-date, tanpa dialog dan tanpa quitAndInstall', async () => {
    const h = harness([], none());
    const result = await h.api.updateNow();
    expect(result.status).toBe('up-to-date');
    expect(result.message).not.toBe('');
    expect(h.showMessageBox).not.toHaveBeenCalled();
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('ada pembaruan: unduh, lalu quitAndInstall(true, true) setelah unduhan, tanpa dialog sama sekali', async () => {
    const h = harness([], available('1.1.0'));
    const order: string[] = [];
    h.updater.downloadUpdate.mockImplementation(async () => {
      order.push('download');
      return [];
    });
    h.updater.quitAndInstall.mockImplementation(() => order.push('install'));
    const result = await h.api.updateNow();
    expect(result.status).toBe('restarting');
    expect(order).toEqual(['download', 'install']);
    expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(h.updater.autoInstallOnAppQuit).toBe(true);
    expect(h.showMessageBox).not.toHaveBeenCalled();
  });

  it('inject berjalan: menunggu dulu, baru memeriksa, mengunduh, dan memasang', async () => {
    vi.useFakeTimers();
    const h = harness([], available('1.1.0'), {
      setTimer: (fn, ms) => setTimeout(fn, ms),
    });
    h.busy.value = true;
    const result = h.api.updateNow();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled();
    h.busy.value = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await result).status).toBe('restarting');
    expect(h.updater.quitAndInstall).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('busyMessage disuntik: check() memakai teks itu, BERBEDA dari teks bawaan inject', async () => {
    const h = harness([], available('1.1.0'), {
      isBusy: () => true,
      busyMessage: () => 'Perangkat sedang menyinkronkan konfigurasi router, tunggu selesai dulu',
    });
    expect(await h.api.check()).toMatchObject({
      message: 'Perangkat sedang menyinkronkan konfigurasi router, tunggu selesai dulu',
    });
  });

  it('checkForUpdates melempar: failed dan pesan tak memuat isi galat mentah', async () => {
    const h = harness([], available('1.1.0'));
    h.updater.checkForUpdates.mockRejectedValue(new Error('rahasia-xyz'));
    const result = await h.api.updateNow();
    expect(result.status).toBe('failed');
    expect(result.message).not.toContain('rahasia-xyz');
    expect(h.logs.join(' | ')).toContain('rahasia-xyz');
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('downloadUpdate melempar: failed dan quitAndInstall tak dipanggil', async () => {
    const h = harness([], available('1.1.0'));
    h.updater.downloadUpdate.mockRejectedValue(new Error('rahasia-xyz'));
    const result = await h.api.updateNow();
    expect(result.status).toBe('failed');
    expect(result.message).not.toContain('rahasia-xyz');
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('log galat dipotong 200 karakter seperti checkNow', async () => {
    const h = harness([], available('1.1.0'));
    h.updater.checkForUpdates.mockRejectedValue(new Error('x'.repeat(500)));
    await h.api.updateNow();
    expect(h.logs[0]?.length ?? 0).toBeLessThan(300);
  });

  it('saat checkNow sedang berjalan: busy; panggilan kedua saat updateNow berjalan ditumpangkan', async () => {
    const h = harness([], available('1.1.0'));
    let release: (value: unknown) => void = () => undefined;
    h.updater.checkForUpdates.mockImplementation(
      () => new Promise((resolve) => (release = resolve)),
    );
    const first = h.api.checkNow();
    const second = await h.api.updateNow();
    expect(second.status).toBe('busy');
    release(none());
    await first;
    // Panggilan kedua menumpang yang pertama: satu pengecekan saja.
    h.updater.checkForUpdates.mockClear();
    h.updater.checkForUpdates.mockImplementation(
      () => new Promise((resolve) => (release = resolve)),
    );
    const running = h.api.updateNow();
    const again = h.api.updateNow();
    await Promise.resolve();
    await Promise.resolve();
    release(none());
    expect(await again).toEqual(await running);
    expect(h.updater.checkForUpdates).toHaveBeenCalledOnce();
  });
});

describe('check (tombol Periksa pembaruan)', () => {
  it('melaporkan versi dan catatan tanpa mengunduh atau membuka dialog', async () => {
    const download = vi.fn();
    const showMessageBox = vi.fn();
    const api = createAppUpdater({
      updater: {
        autoDownload: false,
        autoInstallOnAppQuit: false,
        disableDifferentialDownload: false,
        checkForUpdates: async () => ({
          isUpdateAvailable: true,
          updateInfo: { version: '9.9.9', releaseNotes: ' catatan ' },
        }),
        downloadUpdate: download,
        quitAndInstall: vi.fn(),
      },
      dialog: { showMessageBox },
      isBusy: () => false,
      log: () => {},
      setTimer: () => 0,
      clearTimer: () => {},
    });
    expect(await api.check()).toEqual({ status: 'available', version: '9.9.9', notes: 'catatan' });
    expect(download).not.toHaveBeenCalled();
    expect(showMessageBox).not.toHaveBeenCalled();
  });
});

describe('check()', () => {
  const make = (checkResult: unknown, failed: boolean, busy = false) =>
    createAppUpdater({
      updater: {
        autoDownload: false,
        autoInstallOnAppQuit: false,
        disableDifferentialDownload: false,
        checkForUpdates: async () => checkResult as never,
        downloadUpdate: async () => [],
        quitAndInstall: () => undefined,
      },
      dialog: { showMessageBox: async () => ({ response: 1 }) },
      isBusy: () => busy,
      lastCheckFailed: () => failed,
      log: () => undefined,
      setTimer: () => 0,
      clearTimer: () => undefined,
    });

  it('tersedia, sudah terbaru, gagal diperiksa, dan sibuk', async () => {
    expect(await make(available('1.1.0', 'catatan'), false).check()).toEqual({
      status: 'available',
      version: '1.1.0',
      notes: 'catatan',
    });
    expect((await make(none(), false).check()).status).toBe('up-to-date');
    expect((await make(none(), true).check()).status).toBe('failed');
    expect((await make(none(), true).updateNow()).status).toBe('failed');
    expect((await make(none(), false, true).check()).status).toBe('busy');
  });
});

describe('unduhan', () => {
  function setup() {
    const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    let reject: (error: Error) => void = () => {};
    const cancel = vi.fn(() => reject(new Error('dibatalkan')));
    const quitAndInstall = vi.fn();
    const downloadUpdate = vi.fn(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    );
    const api = createAppUpdater({
      updater: {
        autoDownload: false,
        autoInstallOnAppQuit: false,
        disableDifferentialDownload: false,
        checkForUpdates: async () => ({ ...available('1.1.0'), cancellationToken: { cancel } }),
        downloadUpdate,
        quitAndInstall,
      },
      dialog: { showMessageBox: async () => ({ response: 1 }) },
      isBusy: () => false,
      log: () => undefined,
      setTimer: (fn, ms) => {
        timers.push({ fn, ms, cleared: false });
        return timers.length - 1;
      },
      clearTimer: (handle) => {
        const entry = timers[handle as number];
        if (entry) entry.cleared = true;
      },
    });
    return { api, timers, cancel, downloadUpdate, quitAndInstall };
  }

  it('unduhan tanpa event progress tetap berjalan; dibatalkan hanya sesudah batas total', async () => {
    const { api, timers, cancel } = setup();
    const result = api.updateNow('1.1.0');
    await new Promise((resolve) => setImmediate(resolve));
    expect(timers.map((entry) => [entry.ms, entry.cleared])).toEqual([
      [DOWNLOAD_MAX_MS, false],
      [PROGRESS_POLL_MS, false],
    ]);
    expect(cancel).not.toHaveBeenCalled();
    timers[0]?.fn();
    expect(cancel).toHaveBeenCalledOnce();
    expect((await result).status).toBe('failed');
    expect(timers[0]?.cleared).toBe(true);
  });

  it('unduhan sukses membersihkan pewaktu batas', async () => {
    const { api, timers, downloadUpdate } = setup();
    downloadUpdate.mockResolvedValue(undefined);
    expect((await api.updateNow('1.1.0')).status).toBe('restarting');
    expect(timers.every((entry) => entry.cleared)).toBe(true);
  });

  it('versi beda dari yang dikonfirmasi tak diunduh', async () => {
    const { api, downloadUpdate, quitAndInstall } = setup();
    expect((await api.updateNow('1.0.9')).status).toBe('failed');
    expect(downloadUpdate).not.toHaveBeenCalled();
    expect(quitAndInstall).not.toHaveBeenCalled();
  });
});

describe('progres, unduh-saja, dan pasang saat ditutup (jembatan v30)', () => {
  function setup(over: Partial<Parameters<typeof createAppUpdater>[0]> = {}) {
    const states: AppUpdateState[] = [];
    let finish: (error?: Error) => void = () => undefined;
    const updater = {
      autoDownload: true,
      autoInstallOnAppQuit: false,
      disableDifferentialDownload: false,
      checkForUpdates: vi.fn(async () => ({
        isUpdateAvailable: true,
        updateInfo: { version: '1.1.0', files: [{ size: 100 }] },
      })),
      downloadUpdate: vi.fn(
        () =>
          new Promise((resolve, reject) => {
            finish = (error) => (error ? reject(error) : resolve([]));
          }),
      ),
      quitAndInstall: vi.fn(),
    };
    const bytes = { value: 0 };
    const flags = { busy: false, install: false, restart: false, marked: true };
    const calls: string[] = [];
    const api = createAppUpdater({
      updater,
      dialog: { showMessageBox: async () => ({ response: 1 }) },
      isBusy: () => flags.busy,
      installHold: () => (flags.install ? 'Simpan isian dulu' : null),
      restartHold: () => (flags.restart ? 'Tutup terminal dulu' : null),
      markRelaunch: () => {
        calls.push('mark');
        return flags.marked;
      },
      clearRelaunch: () => calls.push('clear'),
      downloadedBytes: () => bytes.value,
      onState: (state) => states.push(state),
      log: () => undefined,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
      ...over,
    });
    return { api, updater, states, bytes, flags, calls, finish: (e?: Error) => finish(e) };
  }
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function ready(h: ReturnType<typeof setup>) {
    const done = h.api.download();
    await vi.advanceTimersByTimeAsync(0);
    h.finish();
    return done;
  }

  it('progres dari ukuran berkas sementara, dijepit ke ukuran manifest, lalu siap tanpa memasang', async () => {
    const h = setup();
    const done = h.api.download('1.1.0');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.api.state()).toEqual({
      status: 'downloading',
      version: '1.1.0',
      transferred: 0,
      total: 100,
    });
    h.bytes.value = 40;
    await vi.advanceTimersByTimeAsync(PROGRESS_POLL_MS);
    expect(h.api.state()).toMatchObject({ transferred: 40 });
    h.bytes.value = 500;
    await vi.advanceTimersByTimeAsync(PROGRESS_POLL_MS);
    expect(h.api.state()).toMatchObject({ transferred: 100 });
    h.finish();
    expect((await done).status).toBe('ready');
    expect(h.api.state()).toEqual({ status: 'ready', version: '1.1.0' });
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unduhan gagal (juga sesudah pernah siap) = idle dengan pesan, tak ada yang dipasang', async () => {
    const h = setup();
    await ready(h);
    const done = h.api.download();
    await vi.advanceTimersByTimeAsync(0);
    h.finish(new Error('terputus'));
    expect((await done).status).toBe('failed');
    expect(h.api.state()).toMatchObject({ status: 'idle', error: expect.any(String) });
    expect(h.api.installOnClose()).toBe(false);
    expect(h.api.installNow().status).toBe('unavailable');
  });

  it('versi yang dikonfirmasi sudah berganti: tak diunduh', async () => {
    const h = setup();
    expect((await h.api.download('9.9.9')).status).toBe('failed');
    expect(h.updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('installNow: ditahan inject dan kegiatan dengan alasannya; terminal hidup tak menahan', async () => {
    const h = setup();
    expect(h.api.installNow().status).toBe('unavailable');
    await ready(h);
    h.flags.busy = true;
    expect(h.api.installNow().status).toBe('busy');
    h.flags.busy = false;
    h.flags.install = true;
    expect(h.api.installNow()).toEqual({ status: 'busy', message: 'Simpan isian dulu' });
    h.flags.install = false;
    // Terminal hidup hanya menahan mulai ulang yang tak diminta.
    h.flags.restart = true;
    expect(h.api.installNow().status).toBe('restarting');
    expect(h.calls).toEqual(['clear']);
    expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('installOnClose ditahan inject; kegiatan yang sudah dikonfirmasi tidak menahannya', async () => {
    const h = setup();
    await ready(h);
    h.flags.busy = true;
    expect(h.api.installOnClose()).toBe(false);
    expect(h.calls).toEqual([]);
    h.flags.busy = false;
    h.flags.install = true;
    h.flags.restart = true;
    expect(h.api.installOnClose()).toBe(true);
  });

  it('updateNow (layar penahan) menunggu kegiatan selesai dengan tenang, baru memasang', async () => {
    const h = setup();
    await ready(h);
    h.flags.restart = true;
    const update = h.api.updateNow();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    // Unduhan ulang (dari cache) selesai, lalu menunggu.
    h.finish();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    h.flags.restart = false;
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect((await update).status).toBe('restarting');
    expect(h.updater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('dialog OS "Mulai ulang": unduhan hilang selagi dialog terbuka = tak memasang', async () => {
    let answer: (value: { response: number }) => void = () => undefined;
    let call = 0;
    const h = setup({
      dialog: {
        showMessageBox: () =>
          call++ === 0
            ? Promise.resolve({ response: 0 })
            : new Promise((resolve) => (answer = resolve)),
      },
    });
    // Tawaran pertama ditahan; dialognya muncul dari pewaktu coba ulang, di luar kunci `running`.
    h.flags.restart = true;
    void h.api.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    h.finish();
    await vi.advanceTimersByTimeAsync(0);
    h.flags.restart = false;
    await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
    const again = h.api.download();
    await vi.advanceTimersByTimeAsync(0);
    h.finish(new Error('terputus'));
    await again;
    answer({ response: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('installOnClose: tulis penanda lalu pasang senyap; penanda gagal = tak memasang', async () => {
    const h = setup();
    await ready(h);
    h.flags.marked = false;
    expect(h.api.installOnClose()).toBe(false);
    h.flags.marked = true;
    expect(h.api.installOnClose()).toBe(true);
    expect(h.updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true);
  });

  it('updateNow menumpangi unduhan yang sedang berjalan lalu memasang', async () => {
    const h = setup();
    const first = h.api.download();
    await vi.advanceTimersByTimeAsync(0);
    const update = h.api.updateNow();
    h.finish();
    await first;
    expect((await update).status).toBe('restarting');
    expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('installNow tetap jalan selagi dialog OS "Mulai ulang" masih terbuka', async () => {
    let call = 0;
    const h = setup({
      dialog: {
        showMessageBox: () =>
          call++ === 0 ? Promise.resolve({ response: 0 }) : new Promise(() => undefined),
      },
    });
    void h.api.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    h.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.api.installNow().status).toBe('restarting');
  });
});
