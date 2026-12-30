import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasControlChars, type InjectProgressDto } from '@countrylock/bridge-contract';
import { isCredentialFailure } from '@countrylock/credential-failure';
import { secretForms } from '@countrylock/script-template';
import type { ClSettings } from '@shared/countrylock-bundle';
import { formatInjectIssue, INJECT_LINE_MESSAGES } from '@shared/countrylock-inject-lines';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  activateBundle,
  defaultSettings,
  MIKROTIK_BRAND_ID,
  makeBundle,
  UBIQUITI_BRAND_ID,
  UBIQUITI_SCRIPT_PATH,
} from '../../test-support/make-bundle';
import { removeTempDirSync } from '../../test-support/safe-rm';
import { createBundleSession } from './bundle/bundle-session';
import { type BundleStore, createBundleStore } from './bundle/bundle-store';
import {
  createInjectRunner,
  findProfile,
  type InjectRunnerDeps,
  REASON_MESSAGES,
  UNVERIFIED_MESSAGE,
  VERIFYING_MESSAGE,
} from './inject-runner';
import { HostKeyError } from './ssh/host-key';
import type { InjectOptions, InjectOutcome } from './ssh/inject-session';

const SERVER_PASSWORD = 'Srv#Pw!9';
const DEVICE_PASSWORD = 'Pa$$w"rd?';

let dir: string;
let store: BundleStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-inject-runner-'));
  store = createBundleStore(dir);
});
afterEach(() => {
  removeTempDirSync(dir);
});

/** Pengaturan bawaan dengan sandi router yang dapat dikenali di tes. */
function settingsWithRouterPassword(): Partial<ClSettings> {
  const base = defaultSettings();
  return { router: { ...base.router, password: SERVER_PASSWORD } };
}

function installBundle(options: Parameters<typeof makeBundle>[1] = {}): void {
  makeBundle(store, { settings: settingsWithRouterPassword(), ...options });
  activateBundle(store, options.number ?? 1);
}

function setup(patch: Partial<InjectRunnerDeps> = {}) {
  const session = createBundleSession({ store, isBusy: () => false });
  const deps: InjectRunnerDeps = {
    ensureBundle: () => session.ensure(),
    fetchHostKey: vi.fn(async () => ({ type: 'ssh-rsa', base64: 'QUFBQUhPU1RLRVk=' })),
    runInject: vi.fn(async (): Promise<InjectOutcome> => ({ ok: true, reason: 'completed' })),
    ...patch,
  };
  return { deps, runner: createInjectRunner(deps) };
}

const input = (patch: Record<string, unknown> = {}) => ({
  id: 'run-1',
  mode: 'single' as const,
  brand: 'ubiquiti' as const,
  firmwareCode: 'WA',
  target: { ip: '192.168.1.20', username: 'ubnt', password: DEVICE_PASSWORD },
  ...patch,
});

describe('createInjectRunner', () => {
  test('sukses: host key diambil (skrip memakai {sshKey}), cara inject merk, semua bentuk sandi diteruskan', async () => {
    installBundle();
    let captured: InjectOptions | undefined;
    const { deps, runner } = setup({
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        captured = opts;
        return { ok: true, reason: 'completed' };
      }),
    });
    const result = await runner.run(input(), new AbortController().signal);
    expect(result).toEqual({ ok: true, stage: 'completed', message: 'Inject selesai' });
    expect(deps.fetchHostKey).toHaveBeenCalledWith({
      host: '192.168.88.2',
      username: 'admin',
      password: SERVER_PASSWORD,
      signal: expect.any(AbortSignal),
    });
    expect(captured?.driver).toBe('ubiquiti');
    // Ubiquiti tunggal bersetelan connectVia Target: menyambung ke IP perangkat.
    expect(captured?.host).toBe('192.168.1.20');
    expect(captured?.script).toContain('QUFBQUhPU1RLRVk=');
    for (const form of secretForms(DEVICE_PASSWORD)) expect(captured?.secrets).toContain(form);
    expect(captured?.secrets).toContain(SERVER_PASSWORD);
  });

  test('host key hanya diambil bila skrip memuat {sshKey}', async () => {
    installBundle({
      scripts: { [UBIQUITI_SCRIPT_PATH]: 'echo {ipTarget} {passwordTarget}' },
    });
    const { deps, runner } = setup();
    const result = await runner.run(input(), new AbortController().signal);
    expect(result.ok).toBe(true);
    expect(deps.fetchHostKey).not.toHaveBeenCalled();
  });

  test('progres dibersihkan (ANSI dibuang, sandi disamarkan) sebelum emitProgress dan onProgress', async () => {
    installBundle();
    const emitted: Array<{ id: string; stage: string; message: string }> = [];
    const progressed: string[] = [];
    const { runner } = setup({
      emitProgress: (e) => emitted.push(e),
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        const escaped = secretForms(DEVICE_PASSWORD)[1] ?? DEVICE_PASSWORD;
        opts.onProgress({ stage: 'sending', message: `\u001b[31mkirim ${escaped}\u001b[0m` });
        opts.onProgress({ stage: 'running', message: `Pa$$w\u001b[0m"rd? dan ${SERVER_PASSWORD}` });
        return { ok: true, reason: 'completed' };
      }),
    });
    await runner.run(input(), new AbortController().signal, (m) => progressed.push(m));
    expect(emitted).toHaveLength(2);
    for (const event of emitted) {
      expect(event.id).toBe('run-1');
      expect(hasControlChars(event.message)).toBe(false);
      expect(event.message).not.toContain('Pa$$w');
      expect(event.message).not.toContain(SERVER_PASSWORD);
    }
    expect(emitted[1]?.message).toBe('**** dan ****');
    expect(progressed).toEqual(emitted.map((e) => e.message));
  });

  test('Mikrotik: tanpa {sshKey} host key tidak diambil; hasil gagal dipetakan tanpa sandi', async () => {
    installBundle();
    const { deps, runner } = setup({
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        expect(opts.driver).toBe('mikrotik');
        return { ok: false, reason: 'auth' };
      }),
    });
    const result = await runner.run(
      input({ brand: 'mikrotik', firmwareCode: 'AC' }),
      new AbortController().signal,
    );
    expect(deps.fetchHostKey).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Perangkat menolak kredensial',
    });
  });

  test('skrip mentah ditolak sebelum host key diambil', async () => {
    installBundle({ scripts: { [UBIQUITI_SCRIPT_PATH]: 'echo {sshKey}\ncd /tmp' } });
    const { deps, runner } = setup();
    expect(await runner.run(input(), new AbortController().signal)).toEqual({
      ok: false,
      stage: 'failed',
      message: formatInjectIssue({
        line: 2,
        code: 'UB_STATE_ALONE',
        message: INJECT_LINE_MESSAGES.UB_STATE_ALONE,
      }),
    });
    expect(deps.fetchHostKey).not.toHaveBeenCalled();
    expect(deps.runInject).not.toHaveBeenCalled();
  });

  test('skrip tanpa perintah ditolak dengan pesan tanpa nomor baris', async () => {
    installBundle({ scripts: { [UBIQUITI_SCRIPT_PATH]: '# kosong\n' } });
    const { deps, runner } = setup();
    const result = await runner.run(input(), new AbortController().signal);
    expect(result).toEqual({
      ok: false,
      stage: 'failed',
      message: `Skrip tidak dapat dikirim: ${INJECT_LINE_MESSAGES.SCRIPT_EMPTY}`,
    });
    expect(result.message).not.toMatch(/baris 1/i);
    expect(deps.runInject).not.toHaveBeenCalled();
  });

  test('17 skrip contoh mentah lolos pra-periksa runner dan sampai ke pengirim', async () => {
    const root = fileURLToPath(
      new URL('../../../countrylock/fixtures/country-lock2/', import.meta.url),
    );
    const paths = ['MIKROTIK', 'UBIQUITI'].flatMap((folder) =>
      readdirSync(join(root, folder)).map((name) => `${folder}/${name}`),
    );
    expect(paths).toHaveLength(17);
    const brandOf = (path: string) => (path.startsWith('MIKROTIK/') ? 'mikrotik' : 'ubiquiti');
    installBundle({
      scripts: Object.fromEntries(
        paths.map((path) => [path, readFileSync(join(root, path), 'utf8')]),
      ),
      firmwares: paths.map((path) => ({
        brandId: brandOf(path) === 'mikrotik' ? MIKROTIK_BRAND_ID : UBIQUITI_BRAND_ID,
        code: path,
        label: path,
        scriptPath: path,
      })),
    });
    const { deps, runner } = setup();
    for (const path of paths) {
      const result = await runner.run(
        input({ brand: brandOf(path), firmwareCode: path }),
        new AbortController().signal,
      );
      expect(result, path).toEqual({ ok: true, stage: 'completed', message: 'Inject selesai' });
    }
    expect(deps.runInject).toHaveBeenCalledTimes(17);
  });

  test.each([
    ['mikrotik', 'AC'],
    ['ubiquiti', 'WA'],
  ] as const)('cara inject diteruskan dari req.brand (%s)', async (brand, firmwareCode) => {
    installBundle();
    const { deps, runner } = setup();
    await runner.run(input({ brand, firmwareCode }), new AbortController().signal);
    expect(deps.runInject).toHaveBeenCalledWith(expect.objectContaining({ driver: brand }));
  });

  test('pesan hasil memuat nomor baris dan bukan teks perangkat', async () => {
    installBundle();
    const { runner } = setup({
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        opts.onProgress({ stage: 'running', message: 'scp: /temp/x: Permission denied' });
        return { ok: false, reason: 'line-failed', line: 4 };
      }),
    });
    const result = await runner.run(input(), new AbortController().signal);
    expect(result).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Perangkat gagal menjalankan baris skrip (baris 4)',
    });
    // Renderer tidak boleh menganggapnya kredensial ditolak.
    expect(isCredentialFailure(result.message)).toBe(false);
  });

  test('putus pada baris terakhir tetap sukses dengan pesan dan nomor barisnya', async () => {
    installBundle();
    const { runner } = setup({
      runInject: vi.fn(
        async (): Promise<InjectOutcome> => ({ ok: true, reason: 'dropped-after-output', line: 6 }),
      ),
    });
    expect(await runner.run(input(), new AbortController().signal)).toEqual({
      ok: true,
      stage: 'completed',
      message:
        'Inject selesai; perangkat memutus sambungan saat baris terakhir berjalan (kemungkinan memulai ulang) (baris 6)',
    });
  });

  test('hanya alasan auth yang terbaca sebagai kredensial ditolak oleh renderer', () => {
    for (const [reason, message] of Object.entries(REASON_MESSAGES)) {
      expect(isCredentialFailure(`${message} (baris 1)`), reason).toBe(reason === 'auth');
    }
    for (const message of Object.values(INJECT_LINE_MESSAGES)) {
      expect(isCredentialFailure(message), message).toBe(false);
    }
  });

  test('dibatalkan dipetakan ke stage cancelled', async () => {
    installBundle();
    const { runner } = setup({
      runInject: vi.fn(async (): Promise<InjectOutcome> => ({ ok: false, reason: 'cancelled' })),
    });
    expect(await runner.run(input(), new AbortController().signal)).toEqual({
      ok: false,
      stage: 'cancelled',
      message: 'Inject dibatalkan',
    });
  });

  test('NO_BUNDLE (belum pernah sinkron) menjadi pesan pengguna', async () => {
    const { deps, runner } = setup();
    expect(await runner.run(input(), new AbortController().signal)).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Belum ada bundel Country Lock. Hubungkan ke server untuk menyinkronkan.',
    });
    expect(deps.runInject).not.toHaveBeenCalled();
  });

  test('CORRUPT (blob skrip rusak, tanpa bundel sebelumnya) menjadi pesan pengguna', async () => {
    const manifest = makeBundle(store, { settings: settingsWithRouterPassword() });
    activateBundle(store, 1);
    const file = manifest.files.find((entry) => entry.path === UBIQUITI_SCRIPT_PATH);
    if (!file) throw new Error('skrip tak ada');
    const path = join(dir, 'blobs', file.sha256);
    const bytes = readFileSync(path);
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    writeFileSync(path, bytes);
    const { deps, runner } = setup();
    expect(await runner.run(input(), new AbortController().signal)).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Bundel Country Lock di komputer ini rusak. Sinkronkan ulang.',
    });
    expect(deps.runInject).not.toHaveBeenCalled();
  });

  test('firmware tak dikenal, firmware tanpa skrip (SCRIPT_MISSING), dan host key gagal menjadi hasil failed', async () => {
    installBundle({
      firmwares: [
        {
          brandId: UBIQUITI_BRAND_ID,
          code: 'WA',
          label: 'WA Firmware',
          scriptPath: UBIQUITI_SCRIPT_PATH,
        },
        { brandId: UBIQUITI_BRAND_ID, code: 'KOSONG', label: 'Kosong', scriptPath: null },
      ],
    });

    const unknown = setup();
    const r1 = await unknown.runner.run(
      input({ firmwareCode: 'TIDAK-ADA' }),
      new AbortController().signal,
    );
    expect(r1.ok).toBe(false);
    expect(r1.message).toContain('TIDAK-ADA');
    expect(unknown.deps.runInject).not.toHaveBeenCalled();

    const missingScript = setup();
    const r2 = await missingScript.runner.run(
      input({ firmwareCode: 'KOSONG' }),
      new AbortController().signal,
    );
    expect(r2).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Firmware ini belum punya skrip di bundel aktif.',
    });
    expect(missingScript.deps.fetchHostKey).not.toHaveBeenCalled();
    expect(missingScript.deps.runInject).not.toHaveBeenCalled();

    const hk = setup({
      fetchHostKey: vi.fn(async () => {
        throw new HostKeyError('AUTH', 'Kredensial router ditolak');
      }),
    });
    expect(await hk.runner.run(input(), new AbortController().signal)).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Kredensial router ditolak',
    });
    expect(hk.deps.runInject).not.toHaveBeenCalled();
  });

  test('bundel tanpa profil untuk driver itu menjadi hasil failed', async () => {
    const base = defaultSettings();
    installBundle({
      settings: {
        ...settingsWithRouterPassword(),
        profiles: base.profiles.filter((profile) => profile.driver === 'mikrotik'),
      },
    });
    const { deps, runner } = setup();
    const result = await runner.run(input(), new AbortController().signal);
    expect(result).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Bundel aktif tidak memuat Merk ini',
    });
    expect(deps.runInject).not.toHaveBeenCalled();
  });

  test('dibatalkan saat mengambil host key = stage cancelled (bukan gagal), tanpa menjalankan skrip', async () => {
    installBundle();
    const abort = new AbortController();
    const { deps, runner } = setup({
      fetchHostKey: vi.fn(async (opts: { signal?: AbortSignal }) => {
        abort.abort();
        expect(opts.signal).toBe(abort.signal);
        throw new HostKeyError('UNREACHABLE', 'Dibatalkan');
      }),
    });
    expect(await runner.run(input(), abort.signal)).toEqual({
      ok: false,
      stage: 'cancelled',
      message: 'Inject dibatalkan',
    });
    expect(deps.runInject).not.toHaveBeenCalled();
  });

  test('galat tak terduga tidak membocorkan sandi', async () => {
    installBundle();
    const { runner } = setup({
      runInject: vi.fn(async () => {
        throw new Error(`ssh gagal dengan ${DEVICE_PASSWORD}`);
      }),
    });
    const result = await runner.run(input(), new AbortController().signal);
    expect(result).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Terjadi galat saat menyiapkan inject',
    });
  });

  test('signal diteruskan ke eksekutor (pembatalan dari pemanggil)', async () => {
    installBundle();
    let seen: AbortSignal | undefined;
    const { runner } = setup({
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        seen = opts.signal;
        return { ok: true, reason: 'completed' };
      }),
    });
    const controller = new AbortController();
    await runner.run(input(), controller.signal);
    expect(seen).toBe(controller.signal);
  });

  test("mode 'multi' mengabaikan connectVia: menyambung ke IP perangkat walau profil disetel Server", async () => {
    const base = defaultSettings();
    installBundle({
      settings: {
        ...settingsWithRouterPassword(),
        profiles: base.profiles.map((profile) => ({
          ...profile,
          modes: {
            single: { ...profile.modes.single, connectVia: 'Server' as const },
            multi: { ...profile.modes.multi, connectVia: 'Server' as const },
          },
        })),
      },
    });
    let captured: InjectOptions | undefined;
    const { runner } = setup({
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        captured = opts;
        return { ok: true, reason: 'completed' };
      }),
    });
    await runner.run(input({ mode: 'multi' }), new AbortController().signal);
    expect(captured?.host).toBe('192.168.1.20');
    expect(captured?.username).toBe('ubnt');
    // Mode tunggal pada pengaturan yang sama menyambung lewat router.
    await runner.run(input({ mode: 'single' }), new AbortController().signal);
    expect(captured?.host).toBe('192.168.88.2');
    expect(captured?.username).toBe('admin');
  });

  test('brandId memilih profil di antara dua profil berdriver sama', async () => {
    const base = defaultSettings();
    const ubiquiti = base.profiles.find((profile) => profile.driver === 'ubiquiti');
    if (!ubiquiti) throw new Error('profil ubiquiti tak ada');
    const second = {
      ...ubiquiti,
      brandId: 'brand-ubiquiti-kedua',
      username: 'admin2',
      modes: {
        single: { ...ubiquiti.modes.single, ip: '192.168.1.77' },
        multi: ubiquiti.modes.multi,
      },
    };
    installBundle({
      settings: { ...settingsWithRouterPassword(), profiles: [...base.profiles, second] },
      firmwares: [
        {
          brandId: UBIQUITI_BRAND_ID,
          code: 'WA',
          label: 'WA Firmware',
          scriptPath: UBIQUITI_SCRIPT_PATH,
        },
        {
          brandId: 'brand-ubiquiti-kedua',
          code: 'WA2',
          label: 'WA kedua',
          scriptPath: UBIQUITI_SCRIPT_PATH,
        },
      ],
    });
    const hostKeys: InjectOptions[] = [];
    const { runner } = setup({
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        hostKeys.push(opts);
        return { ok: true, reason: 'completed' };
      }),
    });
    // Firmware WA2 hanya milik profil kedua: tanpa brandId (profil pertama) tak ditemukan, dengan brandId berhasil.
    const without = await runner.run(input({ firmwareCode: 'WA2' }), new AbortController().signal);
    expect(without.ok).toBe(false);
    const withId = await runner.run(
      input({ firmwareCode: 'WA2', brandId: 'brand-ubiquiti-kedua' }),
      new AbortController().signal,
    );
    expect(withId.ok).toBe(true);
    const unknownId = await runner.run(
      input({ brandId: 'tidak-ada' }),
      new AbortController().signal,
    );
    expect(unknownId.ok).toBe(false);
  });
});

// Tahap `verifying` (Task 16, butir 64; KLARIFIKASI butir 70): mode `single` saja dan HANYA bila
// `deps.readDeviceInfo` disuntik (defaultnya TIDAK, lihat `setup()` di atas — jadi semua tes di atas tetap
// berperilaku sama seperti sebelum Task 16, tanpa perlu diubah). Butir 70: `info` tahap `verifying` diisi dari
// `req.knownInfo` (bacaan pra-skrip, dikirim pemanggil) SEGERA, bukan menunggu `readDeviceInfo` yang baru — skrip
// inject rutin diakhiri reboot perangkat sehingga bacaan baru nyaris selalu time-out.
describe('createInjectRunner: onScriptStart', () => {
  test('dipanggil sekali sebelum baris pertama, tidak bila sambungan gagal', async () => {
    installBundle();
    const onScriptStart = vi.fn();
    const { deps, runner } = setup({
      onScriptStart,
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        opts.onLineSent?.(0);
        opts.onLineSent?.(1);
        return { ok: true, reason: 'completed' };
      }),
    });
    await runner.run(input(), new AbortController().signal);
    expect(onScriptStart.mock.calls).toEqual([[input().id]]);
    onScriptStart.mockClear();
    vi.mocked(deps.runInject).mockResolvedValueOnce({ ok: false, reason: 'connect' });
    await runner.run(input(), new AbortController().signal);
    expect(onScriptStart).not.toHaveBeenCalled();
  });
});

describe('createInjectRunner: onScriptRefused', () => {
  test('dipanggil hanya bila sesi menyatakan perangkat tak tersentuh', async () => {
    installBundle();
    const onScriptRefused = vi.fn();
    const { deps, runner } = setup({
      onScriptRefused,
      runInject: vi.fn(async () => ({
        ok: false,
        reason: 'error' as const,
        untouched: true as const,
      })),
    });
    await runner.run(input(), new AbortController().signal);
    expect(onScriptRefused.mock.calls).toEqual([[input().id]]);
    onScriptRefused.mockClear();
    vi.mocked(deps.runInject).mockResolvedValueOnce({ ok: false, reason: 'error' });
    await runner.run(input(), new AbortController().signal);
    expect(onScriptRefused).not.toHaveBeenCalled();
  });
});

describe('createInjectRunner: tahap verifying (Task 16, mode tunggal saja)', () => {
  const KNOWN_INFO = { model: 'EdgeRouter', serial: 'SN123', country: 'ID' };

  test('tanpa knownInfo, readDeviceInfo sukses: SATU progres verifying (tanpa info), hasil akhir memuat info dari bacaan baru', async () => {
    installBundle();
    const emitted: Array<{ id: string } & InjectProgressDto> = [];
    const readDeviceInfo = vi.fn(async () => ({
      ok: true as const,
      info: KNOWN_INFO,
    }));
    const { runner } = setup({
      emitProgress: (e) => emitted.push(e),
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        opts.onProgress({ stage: 'sending', message: 'kirim skrip' });
        opts.onProgress({ stage: 'running', message: 'menjalankan' });
        return { ok: true, reason: 'completed' };
      }),
      readDeviceInfo,
    });
    const result = await runner.run(input(), new AbortController().signal);
    expect(result).toEqual({
      ok: true,
      stage: 'completed',
      message: 'Inject selesai',
      info: KNOWN_INFO,
    });
    // HANYA satu emit verifying (butir 70): tanpa `knownInfo` di permintaan, emit pertama tanpa `info`.
    expect(emitted.map((e) => e.stage)).toEqual(['sending', 'running', 'verifying']);
    expect(emitted[2]).toEqual({ id: 'run-1', stage: 'verifying', message: VERIFYING_MESSAGE });
    // Baca-ulang menyambung LANGSUNG ke perangkat (target permintaan), bukan lewat router jump.
    expect(readDeviceInfo).toHaveBeenCalledWith('ubiquiti', {
      host: '192.168.1.20',
      username: 'ubnt',
      password: DEVICE_PASSWORD,
    });
  });

  test('butir 70: knownInfo pra-skrip diemit SEGERA pada tahap verifying, SEBELUM readDeviceInfo baru dipanggil', async () => {
    installBundle();
    const emitted: Array<{ id: string } & InjectProgressDto> = [];
    const order: string[] = [];
    const readDeviceInfo = vi.fn(async () => {
      order.push('readDeviceInfo');
      return { ok: true as const, info: { model: 'Lain', serial: 'SN-BARU', country: 'ID' } };
    });
    const { runner } = setup({
      emitProgress: (e) => {
        if (e.stage === 'verifying') order.push('verifying-emit');
        emitted.push(e);
      },
      readDeviceInfo,
    });
    const result = await runner.run(input({ knownInfo: KNOWN_INFO }), new AbortController().signal);
    // Emit verifying terjadi SEBELUM panggilan readDeviceInfo (tak menunggu bacaan baru untuk mengisi info).
    expect(order).toEqual(['verifying-emit', 'readDeviceInfo']);
    expect(emitted.at(-1)).toEqual({
      id: 'run-1',
      stage: 'verifying',
      message: VERIFYING_MESSAGE,
      info: KNOWN_INFO,
    });
    // Bacaan baru tetap dipakai sebagai verifikasi tambahan: berhasil = menggantikan info hasil akhir.
    expect(result.info).toEqual({ model: 'Lain', serial: 'SN-BARU', country: 'ID' });
  });

  // Perangkat yang di-inject rutin reboot sesaat setelah skrip sukses (lihat `rebootTarget` di
  // `shared/countrylock-inject-lines.ts`), sehingga `readDeviceInfo` SUNGGUHAN (`DeviceInfoResult` di
  // `bridge-contract.ts`) mengembalikan `{ ok: false, error: 'UNAVAILABLE' }` (time-out), bukan melempar —
  // `ok:false` di sini mensimulasikan tepat skenario itu.
  const UNVERIFIED = {
    ok: true,
    stage: 'completed',
    message: `Inject selesai. ${UNVERIFIED_MESSAGE}`,
  };

  // Keputusan pemilik 2026-12-27: baris terakhir sering me-reboot perangkat; itu bukan kegagalan inject. Tanpa `info`
  // di hasil akhir, sehingga negara pra-skrip tak pernah dianggap bukti.
  test.each([
    ['time-out (ok:false)', async () => ({ ok: false as const })],
    ['melempar', async () => Promise.reject(new Error('putus'))],
    [
      'model/serial kosong',
      async () => ({ ok: true as const, info: { model: '', serial: '', country: '' } }),
    ],
  ])(
    'skrip sukses, baca-ulang %s: tetap berhasil, ditandai belum terbaca ulang',
    async (_nama, read) => {
      installBundle();
      const { runner } = setup({ readDeviceInfo: vi.fn(read) });
      const result = await runner.run(
        input({ knownInfo: KNOWN_INFO }),
        new AbortController().signal,
      );
      expect(result).toEqual(UNVERIFIED);
    },
  );

  test('skrip gagal sebelum baca-ulang: readDeviceInfo tak dipanggil, hasil sama seperti sebelum Task 16 (regresi)', async () => {
    installBundle();
    const readDeviceInfo = vi.fn(async () => ({
      ok: true as const,
      info: { model: 'm', serial: 's', country: 'c' },
    }));
    const { runner } = setup({
      readDeviceInfo,
      runInject: vi.fn(async (): Promise<InjectOutcome> => ({ ok: false, reason: 'auth' })),
    });
    const result = await runner.run(input(), new AbortController().signal);
    expect(result).toEqual({ ok: false, stage: 'failed', message: REASON_MESSAGES.auth });
    expect(readDeviceInfo).not.toHaveBeenCalled();
  });

  test("mode 'multi' tidak pernah memverifikasi walau readDeviceInfo disuntik (pembatas di sisi deps, N2 tetap aman)", async () => {
    installBundle();
    const readDeviceInfo = vi.fn(async () => ({
      ok: true as const,
      info: { model: 'm', serial: 's', country: 'c' },
    }));
    const { runner } = setup({ readDeviceInfo });
    const result = await runner.run(input({ mode: 'multi' }), new AbortController().signal);
    expect(result).toEqual({ ok: true, stage: 'completed', message: 'Inject selesai' });
    expect(readDeviceInfo).not.toHaveBeenCalled();
  });

  test('UNVERIFIED_MESSAGE bukan galat kredensial (tak memicu retry kredensial ganda di ipc.ts)', () => {
    expect(isCredentialFailure(UNVERIFIED_MESSAGE)).toBe(false);
  });

  test('profil connectVia Server: baca-ulang verifikasi tetap menyambung LANGSUNG ke perangkat, bukan lewat router', async () => {
    const base = defaultSettings();
    installBundle({
      settings: {
        ...settingsWithRouterPassword(),
        profiles: base.profiles.map((profile) => ({
          ...profile,
          modes: {
            single: { ...profile.modes.single, connectVia: 'Server' as const },
            multi: profile.modes.multi,
          },
        })),
      },
    });
    let captured: InjectOptions | undefined;
    const readDeviceInfo = vi.fn(async () => ({
      ok: true as const,
      info: { model: 'm', serial: 's', country: 'c' },
    }));
    const { runner } = setup({
      readDeviceInfo,
      runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        captured = opts;
        return { ok: true, reason: 'completed' };
      }),
    });
    const result = await runner.run(input({ mode: 'single' }), new AbortController().signal);
    expect(result.ok).toBe(true);
    // Skrip sungguhan berjalan lewat router (connectVia Server)...
    expect(captured?.host).toBe('192.168.88.2');
    // ...tetapi baca-ulang verifikasi tetap ke IP/kredensial PERANGKAT di permintaan, bukan router.
    expect(readDeviceInfo).toHaveBeenCalledWith('ubiquiti', {
      host: '192.168.1.20',
      username: 'ubnt',
      password: DEVICE_PASSWORD,
    });
  });
});

describe('findProfile', () => {
  test('profil pertama berdriver itu; brandId tak dikenal melempar PlanError BRAND_MISSING', () => {
    makeBundle(store);
    activateBundle(store, 1);
    const bundle = createBundleSession({ store, isBusy: () => false }).ensure();
    expect(findProfile(bundle, 'ubiquiti').driver).toBe('ubiquiti');
    expect(findProfile(bundle, 'mikrotik').driver).toBe('mikrotik');
    expect(() => findProfile(bundle, 'mikrotik', 'tidak-ada')).toThrow(
      'Bundel aktif tidak memuat Merk ini',
    );
  });
});
