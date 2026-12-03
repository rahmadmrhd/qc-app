// Tes `qc desktop:dev` dan pembantunya (lib/desktop.ts). Semua proses dan jaringan palsu: tanpa Electron, server, atau DB.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import desktopDev, { type DesktopDeps, runDesktopDev } from './commands/desktop-dev';
import {
  buildEnv,
  catalogTokenOf,
  DEFAULT_USER_DATA_DIR,
  defaultDevServerUrl,
  existingServerUrl,
  findElectron,
  isLocalServerUrl,
  isRealServerUrl,
  launchArgv,
  loginPlan,
  mergeSettings,
  parseSmokeReport,
  resolveUserDataDir,
  runEnv,
  serverUrlProblem,
  smokeProblems,
} from './lib/desktop';
import { at, fakeExec, memoryFs, TEST_ROOT, testContext } from './lib/testing';
import { CliError, UsageError } from './lib/types';

const TOKEN = 'a'.repeat(40);
const ENV_DEV_LOGIN = 'DEV_LOGIN_EMAIL=dev@example.test\nAPP_ORIGIN=http://localhost:3000\n';
const ELECTRON_DIR = join(TEST_ROOT, 'desktop', 'node_modules', 'electron');
const EXE = join(ELECTRON_DIR, 'dist', 'electron.exe');
const DATA_DIR = resolveUserDataDir(TEST_ROOT, undefined);

/** Berkas minimum agar semua prasyarat terpenuhi (server/dist, build desktop, binari Electron). */
function readyFiles(extra: Record<string, string> = {}): Record<string, string> {
  return {
    [at('server/.env')]: ENV_DEV_LOGIN,
    [at('server/dist/index.html')]: '<html></html>',
    [at('desktop/dist/main/index.js')]: '//',
    [at('desktop/dist/preload/index.cjs')]: '//',
    [at('desktop/node_modules/electron/package.json')]: '{}',
    [at('desktop/node_modules/electron/path.txt')]: 'electron.exe',
    [at('desktop/node_modules/electron/dist/electron.exe')]: 'MZ',
    ...extra,
  };
}

const okServer: DesktopDeps = {
  platform: 'win32',
  ping: async () => ({ ok: true, version: '0.0.0', build: 'abc123' }),
};
const downServer: DesktopDeps = {
  platform: 'win32',
  ping: async () => ({ ok: false, reason: 'fetch failed' }),
};

async function run(
  argv: string[],
  files: Record<string, string>,
  deps: DesktopDeps = okServer,
  exec = fakeExec(),
  env: Record<string, string | undefined> = {},
) {
  const fs = memoryFs(files);
  const t = testContext(desktopDev, argv, { fs, exec, env });
  const code = await runDesktopDev(t.ctx, deps);
  return { ...t, code, fs, exec };
}

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('diharapkan ditolak');
}

describe('alamat server', () => {
  test('menerima https dan http localhost/127.0.0.1; menolak sisanya', () => {
    expect(serverUrlProblem('http://localhost:8788')).toBeNull();
    expect(serverUrlProblem('http://127.0.0.1:8788')).toBeNull();
    expect(serverUrlProblem('https://qc.rhd.my.id')).toBeNull();
    expect(serverUrlProblem('http://[::1]:8788')).not.toBeNull();
    expect(serverUrlProblem('http://example.com')).not.toBeNull();
    expect(serverUrlProblem('http://localhost:8788/api')).not.toBeNull();
    expect(serverUrlProblem('http://user:pass@localhost')).not.toBeNull();
    expect(serverUrlProblem('bukan url')).not.toBeNull();
  });

  test('bawaan memakai PORT dari server/.env, selain itu 8788', () => {
    expect(defaultDevServerUrl({})).toBe('http://localhost:8788');
    expect(defaultDevServerUrl({ PORT: '9000' })).toBe('http://localhost:9000');
    expect(defaultDevServerUrl({ PORT: 'abc' })).toBe('http://localhost:8788');
    expect(defaultDevServerUrl({ PORT: '70000' })).toBe('http://localhost:8788');
  });

  test('lokal dan server nyata dikenali', () => {
    expect(isLocalServerUrl('http://localhost:8788')).toBe(true);
    expect(isLocalServerUrl('https://qc.rhd.my.id')).toBe(false);
    expect(isRealServerUrl('https://qc.rhd.my.id')).toBe(true);
    expect(isRealServerUrl('https://qc-dev.rhd.my.id')).toBe(true);
    expect(isRealServerUrl('https://contoh.dev')).toBe(false);
  });
});

describe('settings.json', () => {
  test('berkas baru berisi serverUrl; kunci lain dipertahankan; tanpa perubahan = changed false', () => {
    const fresh = mergeSettings(undefined, 'http://localhost:8788');
    expect(fresh.changed).toBe(true);
    expect(JSON.parse(fresh.text)).toEqual({ serverUrl: 'http://localhost:8788' });
    expect(fresh.text.endsWith('\n')).toBe(true);
    expect(fresh.text).not.toContain('\r');

    const kept = mergeSettings(
      '{"kunciLain":"tetap","serverUrl":"https://qc.rhd.my.id"}',
      'http://localhost:8788',
    );
    expect(JSON.parse(kept.text)).toEqual({
      kunciLain: 'tetap',
      serverUrl: 'http://localhost:8788',
    });
    expect(kept.changed).toBe(true);

    expect(mergeSettings(fresh.text, 'http://localhost:8788').changed).toBe(false);
    expect(
      mergeSettings(fresh.text.replaceAll('\n', '\r\n'), 'http://localhost:8788').changed,
    ).toBe(false);
  });

  test('berkas rusak diganti dan serverUrl yang sudah ada dibaca bila sah', () => {
    expect(JSON.parse(mergeSettings('{rusak', 'http://localhost:8788').text)).toEqual({
      serverUrl: 'http://localhost:8788',
    });
    expect(existingServerUrl('{"serverUrl":"http://127.0.0.1:9000"}')).toBe(
      'http://127.0.0.1:9000',
    );
    expect(existingServerUrl('{"serverUrl":"http://example.com"}')).toBeNull();
    expect(existingServerUrl(undefined)).toBeNull();
    expect(existingServerUrl('{rusak')).toBeNull();
  });
});

describe('binari Electron', () => {
  test('ditemukan lewat path.txt dan dist', () => {
    const lookup = findElectron(memoryFs(readyFiles()), TEST_ROOT, {});
    expect(lookup).toEqual({ found: true, exe: EXE, packageDir: ELECTRON_DIR });
  });

  test('paket ada tetapi binari belum diunduh (tanpa path.txt)', () => {
    const fs = memoryFs({ [at('desktop/node_modules/electron/package.json')]: '{}' });
    expect(findElectron(fs, TEST_ROOT, {})).toEqual({
      found: false,
      packageDir: ELECTRON_DIR,
      reason: 'no-binary',
    });
  });

  test('path.txt ada tetapi berkas di dist hilang = belum terpasang', () => {
    const fs = memoryFs({
      [at('desktop/node_modules/electron/package.json')]: '{}',
      [at('desktop/node_modules/electron/path.txt')]: 'electron.exe',
    });
    const lookup = findElectron(fs, TEST_ROOT, {});
    expect(lookup.found).toBe(false);
  });

  test('paket tidak ada sama sekali; node_modules akar juga dicari', () => {
    expect(findElectron(memoryFs(), TEST_ROOT, {})).toEqual({
      found: false,
      packageDir: null,
      reason: 'no-package',
    });
    const fs = memoryFs({
      [at('node_modules/electron/package.json')]: '{}',
      [at('node_modules/electron/path.txt')]: 'electron.exe\n',
      [at('node_modules/electron/dist/electron.exe')]: 'MZ',
    });
    const lookup = findElectron(fs, TEST_ROOT, {});
    expect(lookup.found && lookup.exe).toBe(
      join(TEST_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
    );
  });

  test('ELECTRON_OVERRIDE_DIST_PATH menggantikan folder dist', () => {
    const override = join(TEST_ROOT, 'elektron-lain');
    const fs = memoryFs({
      [at('desktop/node_modules/electron/package.json')]: '{}',
      [at('desktop/node_modules/electron/path.txt')]: 'electron.exe',
      [join(override, 'electron.exe')]: 'MZ',
    });
    const lookup = findElectron(fs, TEST_ROOT, { ELECTRON_OVERRIDE_DIST_PATH: override });
    expect(lookup.found && lookup.exe).toBe(join(override, 'electron.exe'));
  });
});

describe('argumen dan lingkungan proses', () => {
  test('jalur berspasi tetap satu argumen utuh; "." wajib', () => {
    const dir = String.raw`C:\Users\Rahmad Maulana\data qc`;
    expect(launchArgv('E:\\electron.exe', dir)).toEqual([
      'E:\\electron.exe',
      '.',
      `--user-data-dir=${dir}`,
    ]);
    expect(launchArgv('electron.exe', null, ['--smoke'])).toEqual(['electron.exe', '.', '--smoke']);
  });

  test('lingkungan jalan membuang ELECTRON_RUN_AS_NODE dan kunci publik; registri hanya bila diminta', () => {
    const plain = runEnv({ registerProtocol: false });
    expect('ELECTRON_RUN_AS_NODE' in plain && plain.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(plain.QC_DEV_REGISTER_PROTOCOL).toBeUndefined();
    expect(plain.UI_PUBLIC_KEY_PEM).toBeUndefined();
    expect(runEnv({ registerProtocol: true }).QC_DEV_REGISTER_PROTOCOL).toBe('1');
  });

  test('lingkungan build membuang kunci publik dan hanya mengisi CATALOG_TOKEN bila ada', () => {
    expect(buildEnv(null).CATALOG_TOKEN).toBeUndefined();
    expect(buildEnv(TOKEN).CATALOG_TOKEN).toBe(TOKEN);
    expect(buildEnv(TOKEN).UI_PUBLIC_KEY_PEM).toBeUndefined();
    expect(buildEnv(TOKEN).DESKTOP_RELEASE_PUBLIC_KEY_PEM).toBeUndefined();
  });

  test('folder data: bawaan di bawah akar repo, relatif dari akar, absolut apa adanya', () => {
    expect(resolveUserDataDir(TEST_ROOT, undefined)).toBe(
      join(TEST_ROOT, ...DEFAULT_USER_DATA_DIR.split('/')),
    );
    expect(resolveUserDataDir(TEST_ROOT, 'data/x')).toBe(join(TEST_ROOT, 'data', 'x'));
    expect(resolveUserDataDir(TEST_ROOT, TEST_ROOT)).toBe(TEST_ROOT);
    expect(() => resolveUserDataDir(TEST_ROOT, 'a\0b')).toThrow();
  });
});

describe('token katalog dan rencana login', () => {
  test('token katalog: sah, kosong, atau tidak sah', () => {
    expect(catalogTokenOf({ DESKTOP_CATALOG_TOKEN: TOKEN })).toEqual({ kind: 'ok', token: TOKEN });
    expect(catalogTokenOf({})).toEqual({ kind: 'absent' });
    const invalid = catalogTokenOf({ DESKTOP_CATALOG_TOKEN: 'pendek' });
    expect(invalid.kind).toBe('invalid');
    expect(JSON.stringify(invalid)).toContain('DESKTOP_CATALOG_TOKEN');
  });

  test('login: dev-login, server jauh, placeholder OAuth, Google dengan host beda', () => {
    const local = 'http://localhost:8788';
    expect(loginPlan({ DEV_LOGIN_EMAIL: 'a@b.test' }, local)).toEqual({
      kind: 'dev-login',
      email: 'a@b.test',
    });
    expect(loginPlan({ DEV_LOGIN_EMAIL: 'a@b.test' }, 'https://qc.rhd.my.id')).toEqual({
      kind: 'remote',
    });
    expect(loginPlan({ OAUTH_CLIENT_ID: 'dev-client-id' }, local)).toEqual({
      kind: 'placeholder-oauth',
    });
    expect(loginPlan({}, local)).toEqual({ kind: 'placeholder-oauth' });
    expect(
      loginPlan({ OAUTH_CLIENT_ID: 'asli.apps', APP_ORIGIN: 'http://localhost:3000' }, local),
    ).toEqual({
      kind: 'google',
      hostMismatch: null,
    });
    expect(
      loginPlan({ OAUTH_CLIENT_ID: 'asli.apps', APP_ORIGIN: 'http://127.0.0.1:3000' }, local),
    ).toEqual({
      kind: 'google',
      hostMismatch: { serverHost: 'localhost', originHost: '127.0.0.1' },
    });
  });
});

describe('laporan smoke', () => {
  test('baris JSON terakhir diambil, log Electron diabaikan', () => {
    const report = parseSmokeReport(
      'log electron\n{"node":"24.1.0","electron":"45.0.0","ssh2":true,"sqlite":true,"updater":false}\n',
    );
    expect(report).toEqual({
      node: '24.1.0',
      electron: '45.0.0',
      ssh2: true,
      sqlite: true,
      updater: false,
    });
    expect(parseSmokeReport('tidak ada json')).toBeNull();
  });

  test('masalah: Node bukan 24, ssh2 atau sqlite gagal; updater tidak dinilai', () => {
    const good = { node: '24.1.0', electron: '45', ssh2: true, sqlite: true, updater: false };
    expect(smokeProblems(good)).toEqual([]);
    expect(smokeProblems({ ...good, node: '22.1.0' })).toHaveLength(1);
    expect(smokeProblems({ ...good, ssh2: false, sqlite: false })).toHaveLength(2);
  });
});

describe('desktop:dev --dry-run', () => {
  test('mencetak rencana tanpa menjalankan proses, menulis berkas, atau memanggil server', async () => {
    let pinged = false;
    const deps: DesktopDeps = {
      platform: 'win32',
      ping: async () => {
        pinged = true;
        return { ok: true, version: null, build: null };
      },
    };
    const { code, stdout, fs, exec } = await run(['--dry-run'], readyFiles(), deps);
    expect(code).toBe(0);
    expect(exec.calls).toEqual([]);
    expect(fs.writes).toEqual([]);
    expect(pinged).toBe(false);
    const text = stdout();
    expect(text).toContain('dry-run');
    expect(text).toContain('http://localhost:8788');
    expect(text).toContain('bun run --cwd desktop build');
    expect(text).toContain('[rencana] menulis');
    expect(text).toContain('ELECTRON_RUN_AS_NODE');
    expect(text).toContain('Tidak ada yang dijalankan');
    expect(text).not.toContain('QC_DEV_REGISTER_PROTOCOL=1:'); // registri tidak disentuh tanpa flag
  });

  test('prasyarat kurang hanya jadi peringatan, rencana tetap tercetak', async () => {
    const { code, stdout } = await run(['--dry-run', '--no-build'], {
      [at('server/.env')]: ENV_DEV_LOGIN,
    });
    expect(code).toBe(0);
    expect(stdout()).toContain('server/dist/index.html tidak ada');
    expect(stdout()).toContain('Paket electron belum terpasang');
    expect(stdout()).toContain('Tidak ada yang dijalankan');
  });
});

describe('desktop:dev menjalankan aplikasi', () => {
  test('jalan lengkap: build desktop, settings.json, lalu Electron dengan argv array dan lingkungan bersih', async () => {
    const { code, exec, fs, stdout } = await run(
      [],
      readyFiles({ [at('server/.env')]: `${ENV_DEV_LOGIN}DESKTOP_CATALOG_TOKEN=${TOKEN}\n` }),
    );
    expect(code).toBe(0);
    const [build, launch] = exec.calls;
    expect(build?.argv).toEqual(['bun', 'run', '--cwd', 'desktop', 'build']);
    expect(build?.env?.CATALOG_TOKEN).toBe(TOKEN);
    expect('UI_PUBLIC_KEY_PEM' in (build?.env ?? {})).toBe(true);
    expect(build?.env?.UI_PUBLIC_KEY_PEM).toBeUndefined();
    expect(launch?.argv).toEqual([EXE, '.', `--user-data-dir=${DATA_DIR}`]);
    expect(launch?.cwd).toBe(join(TEST_ROOT, 'desktop'));
    expect(launch?.inherit).toBe(true);
    expect(launch?.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(launch?.env?.QC_DEV_REGISTER_PROTOCOL).toBeUndefined();
    // Token tak pernah tercetak.
    expect(stdout()).not.toContain(TOKEN);
    expect(JSON.parse(fs.readFile(join(DATA_DIR, 'settings.json')))).toEqual({
      serverUrl: 'http://localhost:8788',
    });
    expect(stdout()).toContain('dev@example.test');
  });

  test('--no-build melewati semua build', async () => {
    const { code, exec } = await run(['--no-build'], readyFiles());
    expect(code).toBe(0);
    expect(exec.calls).toHaveLength(1);
    expect(exec.calls[0]?.argv[1]).toBe('.');
  });

  test('server lokal mati = galat dengan petunjuk, tanpa menjalankan proses apa pun', async () => {
    const t = testContext(desktopDev, [], { fs: memoryFs(readyFiles()) });
    const error = await rejection(runDesktopDev(t.ctx, downServer));
    expect(error).toBeInstanceOf(CliError);
    expect(error.message).toContain('Server tidak terjangkau di http://localhost:8788');
    expect((error as CliError).hints.join('\n')).toContain('bun run dev:server');
    expect(t.exec.calls).toEqual([]);
  });

  test('server/dist belum ada: web dibangun; dengan --no-build menjadi galat', async () => {
    const files = readyFiles();
    delete files[at('server/dist/index.html')];
    const exec = fakeExec({
      'bun run build:web': () => {
        fsRef.writeFile(at('server/dist/index.html'), '<html></html>');
        return {};
      },
    });
    const fsRef = memoryFs(files);
    const t = testContext(desktopDev, [], { fs: fsRef, exec });
    expect(await runDesktopDev(t.ctx, okServer)).toBe(0);
    expect(exec.calls[0]?.argv).toEqual(['bun', 'run', 'build:web']);
    expect(exec.calls[0]?.cwd).toBe(TEST_ROOT);

    const noBuild = testContext(desktopDev, ['--no-build'], { fs: memoryFs(files) });
    const error = await rejection(runDesktopDev(noBuild.ctx, okServer));
    expect(error.message).toContain('server/dist/index.html tidak ada');
    expect(noBuild.exec.calls).toEqual([]);
  });

  test('--rebuild-web membangun ulang walau server/dist ada; bertentangan dengan --no-build', async () => {
    const { exec } = await run(['--rebuild-web'], readyFiles());
    expect(exec.calls[0]?.argv).toEqual(['bun', 'run', 'build:web']);
    const t = testContext(desktopDev, ['--no-build', '--rebuild-web']);
    expect(await rejection(runDesktopDev(t.ctx, okServer))).toBeInstanceOf(UsageError);
  });

  test('build web atau build desktop gagal = galat', async () => {
    const webFail = fakeExec({ 'bun run build:web': { code: 1 } });
    const error = await rejection(run(['--rebuild-web'], readyFiles(), okServer, webFail));
    expect(error.message).toContain('Build web gagal');
    const desktopFail = fakeExec({ 'bun run --cwd desktop build': { code: 1 } });
    const error2 = await rejection(run([], readyFiles(), okServer, desktopFail));
    expect(error2.message).toContain('Build desktop gagal');
  });

  test('Electron belum diunduh: galat berisi langkah pasang, tanpa mengunduh diam-diam', async () => {
    const files = readyFiles();
    delete files[at('desktop/node_modules/electron/path.txt')];
    delete files[at('desktop/node_modules/electron/dist/electron.exe')];
    const t = testContext(desktopDev, ['--no-build'], { fs: memoryFs(files) });
    const error = await rejection(runDesktopDev(t.ctx, okServer));
    expect(error.message).toContain('Electron belum terpasang');
    expect((error as CliError).hints.join('\n')).toContain('install.js');
    expect((error as CliError).hints.join('\n')).toContain('--install-electron');
    expect(t.exec.calls).toEqual([]);
  });

  test('--install-electron menjalankan install.js lalu melanjutkan', async () => {
    const files = readyFiles();
    delete files[at('desktop/node_modules/electron/path.txt')];
    delete files[at('desktop/node_modules/electron/dist/electron.exe')];
    const fs = memoryFs(files);
    const installer = join(ELECTRON_DIR, 'install.js');
    const exec = fakeExec({
      [`node ${installer}`]: () => {
        fs.writeFile(join(ELECTRON_DIR, 'path.txt'), 'electron.exe');
        fs.writeFile(EXE, 'MZ');
        return {};
      },
    });
    const t = testContext(desktopDev, ['--no-build', '--install-electron'], { fs, exec });
    expect(await runDesktopDev(t.ctx, okServer)).toBe(0);
    expect(exec.calls[0]?.argv).toEqual(['node', installer]);
    expect(exec.calls[0]?.cwd).toBe(ELECTRON_DIR);
    expect(exec.calls[1]?.argv[0]).toBe(EXE);
  });

  test('node tak ada: pemasang dicoba lewat bun; pemasangan gagal = galat', async () => {
    const files = readyFiles();
    delete files[at('desktop/node_modules/electron/path.txt')];
    delete files[at('desktop/node_modules/electron/dist/electron.exe')];
    const installer = join(ELECTRON_DIR, 'install.js');
    const exec = fakeExec({
      [`node ${installer}`]: { code: 127, notFound: true },
      [`bun ${installer}`]: { code: 1 },
    });
    const t = testContext(desktopDev, ['--no-build', '--install-electron'], {
      fs: memoryFs(files),
      exec,
    });
    const error = await rejection(runDesktopDev(t.ctx, okServer));
    expect(error.message).toContain('Pemasangan binari Electron gagal');
    expect(exec.calls.map((call) => call.argv[0])).toEqual(['node', 'bun']);
  });

  test('--register-protocol meneruskan QC_DEV_REGISTER_PROTOCOL=1 dan mencetak cara menghapusnya', async () => {
    const { exec, stdout } = await run(['--no-build', '--register-protocol'], readyFiles());
    expect(exec.calls.at(-1)?.env?.QC_DEV_REGISTER_PROTOCOL).toBe('1');
    expect(stdout()).toContain(String.raw`reg delete HKCU\Software\Classes\qc /f`);
    expect(stdout()).toContain('//f');
  });

  test('tanpa --register-protocol, variabel registri dari shell dibuang', async () => {
    const { exec } = await run(['--no-build'], readyFiles(), okServer, fakeExec(), {
      QC_DEV_REGISTER_PROTOCOL: '1',
    });
    expect('QC_DEV_REGISTER_PROTOCOL' in (exec.calls.at(-1)?.env ?? {})).toBe(true);
    expect(exec.calls.at(-1)?.env?.QC_DEV_REGISTER_PROTOCOL).toBeUndefined();
  });

  test('--server-url menimpa settings.json dan mempertahankan kunci lain; alamat tak sah = UsageError', async () => {
    const settings = join(DATA_DIR, 'settings.json');
    const { fs, stdout } = await run(
      ['--no-build', '--server-url', 'http://127.0.0.1:9000'],
      readyFiles({ [settings]: '{"kunciLain":"tetap","serverUrl":"http://localhost:8788"}' }),
    );
    expect(JSON.parse(fs.readFile(settings))).toEqual({
      kunciLain: 'tetap',
      serverUrl: 'http://127.0.0.1:9000',
    });
    expect(stdout()).toContain('dari --server-url');

    const t = testContext(desktopDev, ['--server-url', 'http://example.com']);
    expect(await rejection(runDesktopDev(t.ctx, okServer))).toBeInstanceOf(UsageError);
  });

  test('tanpa --server-url, settings.json yang sudah ada dipakai apa adanya', async () => {
    const settings = join(DATA_DIR, 'settings.json');
    const { fs, stdout } = await run(
      ['--no-build'],
      readyFiles({ [settings]: '{"serverUrl":"http://localhost:9000"}\n' }),
    );
    expect(stdout()).toContain('http://localhost:9000 (dari settings.json)');
    expect(fs.writes).not.toContain(settings.replaceAll('\\', '/'));
  });

  test('PORT dari server/.env menentukan alamat bawaan', async () => {
    const { stdout } = await run(['--dry-run'], readyFiles({ [at('server/.env')]: 'PORT=9100\n' }));
    expect(stdout()).toContain('http://localhost:9100 (dari bawaan');
  });

  test('server nyata dan login yang tak akan berhasil diperingatkan', async () => {
    const real = await run(['--dry-run', '--server-url', 'https://qc.rhd.my.id'], readyFiles());
    expect(real.stdout()).toContain('server NYATA');
    expect(real.stdout()).toContain('mengikuti konfigurasi server yang dituju');

    const placeholder = await run(
      ['--dry-run'],
      readyFiles({ [at('server/.env')]: 'OAUTH_CLIENT_ID=dev-client-id\n' }),
    );
    expect(placeholder.stdout()).toContain('Login desktop tidak akan berhasil');
    expect(placeholder.stdout()).toContain('DEV_LOGIN_EMAIL');
  });

  test('keluar langsung dengan kode 0 diberi petunjuk instans tunggal; kode non-nol = galat', async () => {
    const quick = await run(['--no-build'], readyFiles());
    expect(quick.stdout()).toContain('langsung keluar');

    const exec = fakeExec({});
    const failing = fakeExec();
    failing.run = async (argv, options) => {
      exec.calls.push({
        argv: [...argv],
        cwd: options?.cwd,
        env: options?.env,
        inherit: options?.inherit,
      });
      return { code: 3, stdout: '', stderr: '', notFound: false };
    };
    const error = await rejection(run(['--no-build'], readyFiles(), okServer, failing));
    expect(error.message).toContain('kode 3');
  });

  test('platform bukan Windows diperingatkan; argumen berlebih ditolak', async () => {
    const { stdout } = await run(['--dry-run'], readyFiles(), { ...okServer, platform: 'linux' });
    expect(stdout()).toContain('hanya di Windows');
    const t = testContext(desktopDev, ['sisa']);
    expect(await rejection(runDesktopDev(t.ctx, okServer))).toBeInstanceOf(UsageError);
  });
});

describe('desktop:dev token desktop dan bundel Country Lock', () => {
  const envWith = (token: string) =>
    readyFiles({ [at('server/.env')]: `${ENV_DEV_LOGIN}DESKTOP_CATALOG_TOKEN=${token}\n` });

  test('token sah: sinkron bundel disebut aktif, dengan syarat bundel sudah diterbitkan', async () => {
    const { stdout } = await run(['--dry-run'], envWith(TOKEN));
    expect(stdout()).toContain('katalog Tipe dan sinkron bundel Country Lock aktif');
    expect(stdout()).toContain('diterbitkan di server itu (web: Country Lock > Bundel)');
    expect(stdout()).not.toContain(TOKEN);
  });

  test.each([
    ['tanpa token', ''],
    ['token tidak sah', 'pendek'],
  ])('%s: sinkron bundel disebut nonaktif', async (_label, token) => {
    const { stdout } = await run(['--dry-run'], envWith(token));
    expect(stdout()).toContain('katalog Tipe dan sinkron bundel Country Lock nonaktif');
    expect(stdout()).toContain('DESKTOP_CATALOG_TOKEN');
  });
});

describe('desktop:dev --smoke', () => {
  const report =
    '{"node":"24.1.0","electron":"45.0.0","ssh2":true,"sqlite":true,"updater":false}\n';

  test('menjalankan electron . --smoke tanpa folder data atau server, lalu lolos', async () => {
    const exec = fakeExec({ [`${EXE} . --smoke`]: { stdout: report } });
    let pinged = false;
    const deps: DesktopDeps = {
      platform: 'win32',
      ping: async () => {
        pinged = true;
        return { ok: false, reason: 'x' };
      },
    };
    const { code, stdout, fs } = await run(['--smoke', '--no-build'], readyFiles(), deps, exec);
    expect(code).toBe(0);
    expect(pinged).toBe(false);
    expect(exec.calls).toHaveLength(1);
    expect(exec.calls[0]?.inherit).not.toBe(true);
    expect(stdout()).toContain('Smoke runtime lolos');
    expect(fs.writes).toEqual([]);
  });

  test('laporan bermasalah atau proses gagal = galat', async () => {
    const bad = fakeExec({
      [`${EXE} . --smoke`]: {
        stdout: '{"node":"22.0.0","electron":"45","ssh2":true,"sqlite":false,"updater":false}',
      },
    });
    const error = await rejection(run(['--smoke', '--no-build'], readyFiles(), okServer, bad));
    expect(error.message).toContain('Node 22.0.0');
    expect(error.message).toContain('node:sqlite');

    const crash = fakeExec({ [`${EXE} . --smoke`]: { code: 1, stderr: 'boom' } });
    const error2 = await rejection(run(['--smoke', '--no-build'], readyFiles(), okServer, crash));
    expect((error2 as CliError).hints).toContain('boom');
  });

  test('--smoke-ui membaca versi jembatan dan membutuhkan server/dist', async () => {
    const exec = fakeExec({ [`${EXE} . --smoke-ui`]: { stdout: '{"bridgeVersion":11}\n' } });
    const ok = await run(['--smoke-ui', '--no-build'], readyFiles(), okServer, exec);
    expect(ok.stdout()).toContain('versi jembatan 11');

    const files = readyFiles();
    delete files[at('server/dist/index.html')];
    const t = testContext(desktopDev, ['--smoke-ui', '--no-build'], { fs: memoryFs(files) });
    expect((await rejection(runDesktopDev(t.ctx, okServer))).message).toContain(
      'server/dist/index.html tidak ada',
    );

    const failing = fakeExec({ [`${EXE} . --smoke-ui`]: { code: 1 } });
    expect(
      (await rejection(run(['--smoke-ui', '--no-build'], readyFiles(), okServer, failing))).message,
    ).toContain('Smoke UI gagal');
  });

  test('--register-protocol ditolak bersama --smoke', async () => {
    const t = testContext(desktopDev, ['--smoke', '--register-protocol']);
    expect(await rejection(runDesktopDev(t.ctx, okServer))).toBeInstanceOf(UsageError);
  });
});
