// `bun run qc desktop:dev`: membuka aplikasi desktop (Electron) yang terhubung ke server lokal. Desktop TIDAK memakai
// Vite: UI dimuat dari `server/dist` (hasil build web) lewat `app://qc/*`, dan `/api` serta `/auth` diteruskan proses
// utama ke `serverUrl` pada settings.json. Jadi yang harus hidup hanya server Bun (+ DB), dan tiap perubahan web
// butuh build ulang. Logika murni ada di `lib/desktop.ts`; pemanggilan jaringan disuntik lewat `DesktopDeps`.
import { join } from 'node:path';
import { DRY_RUN_OPTION } from '../lib/args';
import {
  buildEnv,
  catalogTokenOf,
  DEFAULT_USER_DATA_DIR,
  defaultDevServerUrl,
  type ElectronLookup,
  electronInstallSteps,
  existingServerUrl,
  findElectron,
  isRealServerUrl,
  launchArgv,
  loginPlan,
  mergeSettings,
  type PingResult,
  parseSmokeReport,
  REGISTRY_REMOVAL,
  resolveUserDataDir,
  runEnv,
  serverUrlProblem,
  smokeProblems,
} from '../lib/desktop';
import { effectiveServerEnv } from '../lib/env-files';
import { CliError, type Command, type Context, type Env, UsageError } from '../lib/types';

const PING_TIMEOUT_MS = 2000;
/** Keluar normal secepat ini tanpa `--smoke` = kemungkinan instans lain memegang kunci instans tunggal. */
const QUICK_EXIT_MS = 3000;

/** Ketergantungan jaringan dan platform (disuntik tes). */
export interface DesktopDeps {
  platform: string;
  ping(url: string, timeoutMs: number): Promise<PingResult>;
}

export const realDesktopDeps: DesktopDeps = {
  platform: process.platform,
  async ping(url, timeoutMs) {
    try {
      const response = await fetch(`${url}/api/ping`, {
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      if (!response.ok) return { ok: false, reason: `server menjawab HTTP ${response.status}` };
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (body === null || body.ok !== true)
        return { ok: false, reason: 'jawabannya bukan dari server QC (bukan JSON /api/ping)' };
      const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
      return { ok: true, version: text(body.version), build: text(body.build) };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  },
};

const WEB_INDEX = 'server/dist/index.html';
const DESKTOP_MAIN = 'desktop/dist/main/index.js';
const DESKTOP_PRELOAD = 'desktop/dist/preload/index.cjs';

type Source = '--server-url' | 'settings.json' | 'bawaan';

export async function runDesktopDev(ctx: Context, deps: DesktopDeps): Promise<number> {
  const { args, out, exec, fs } = ctx;
  if (args.positionals.length > 0)
    throw new UsageError(`Argumen berlebih: ${args.positionals.join(' ')}`);
  const dryRun = args.flag('dry-run');
  const noBuild = args.flag('no-build');
  const rebuildWeb = args.flag('rebuild-web');
  const registerProtocol = args.flag('register-protocol');
  const installElectron = args.flag('install-electron');
  const smoke = args.flag('smoke');
  const smokeUi = args.flag('smoke-ui');
  const normalRun = !smoke && !smokeUi;
  if (noBuild && rebuildWeb)
    throw new UsageError('--no-build dan --rebuild-web saling bertentangan');
  if (registerProtocol && !normalRun)
    throw new UsageError(
      '--register-protocol hanya berlaku untuk menjalankan aplikasi (bukan --smoke)',
    );

  /** Prasyarat tak terpenuhi: galat; pada --dry-run cukup peringatan agar sisa rencana tetap tercetak. */
  const unmet = (message: string, hints: string[] = []): void => {
    if (!dryRun) throw new CliError(message, hints);
    out.warn(`${message} (pada jalan sungguhan ini menghentikan perintah)`);
    for (const hint of hints) out.dim(`  ${hint}`);
  };
  /** Menjalankan langkah yang berefek; pada --dry-run hanya mencetak rencananya. */
  const effect = async (plan: string, action: () => Promise<void> | void): Promise<void> => {
    if (dryRun) out.line(`  [rencana] ${plan}`);
    else await action();
  };

  out.heading(`QC desktop (dev)${dryRun ? ' - dry-run, tidak ada yang dijalankan' : ''}`);
  if (deps.platform !== 'win32')
    out.warn(
      `Desktop dev diuji hanya di Windows x64 (platform ini: ${deps.platform}); tetap dicoba, tetapi hasilnya tak dijamin.`,
    );

  let userDataDir: string;
  try {
    userDataDir = resolveUserDataDir(ctx.root, args.string('user-data-dir'));
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const settingsPath = join(userDataDir, 'settings.json');
  const existingSettings = fs.exists(settingsPath) ? fs.readFile(settingsPath) : undefined;
  const serverEnv: Env = effectiveServerEnv(ctx);

  // Alamat server: --server-url, lalu settings.json yang sudah ada di folder data itu, lalu bawaan dari server/.env.
  let serverUrl: string;
  let source: Source;
  const flagUrl = args.string('server-url');
  if (flagUrl !== undefined) {
    const problem = serverUrlProblem(flagUrl);
    if (problem !== null) throw new UsageError(`--server-url: ${problem}`);
    serverUrl = new URL(flagUrl).origin;
    source = '--server-url';
  } else {
    const existing = existingServerUrl(existingSettings);
    serverUrl = existing ?? defaultDevServerUrl(serverEnv);
    source = existing !== null ? 'settings.json' : 'bawaan';
  }

  out.step('Konfigurasi');
  out.line(`  Alamat server : ${serverUrl} (dari ${source})`);
  out.line(`  Folder data   : ${userDataDir}`);
  if (userDataDir === resolveUserDataDir(ctx.root, undefined))
    out.dim(
      `  (bawaan ${DEFAULT_USER_DATA_DIR}: di-gitignore dan terisolasi dari aplikasi terpasang; ulang dari nol = hapus folder ini)`,
    );
  if (isRealServerUrl(serverUrl))
    out.warn(
      `${new URL(serverUrl).hostname} adalah server NYATA, bukan server lokal. Pastikan memang itu yang dimaksud.`,
    );

  const login = loginPlan(serverEnv, serverUrl);
  if (login.kind === 'dev-login') {
    out.line(
      `  Login         : tombol masuk di aplikasi langsung masuk sebagai ${login.email} (dev-login: server melewati Google karena DEV_LOGIN_EMAIL terisi dan server ada di mesin ini). Akun itu harus sudah ada: bun run db:seed.`,
    );
  } else if (login.kind === 'placeholder-oauth') {
    out.warn(
      'Login desktop tidak akan berhasil: DEV_LOGIN_EMAIL kosong dan OAUTH_CLIENT_ID masih placeholder (Google menolak client palsu).',
    );
    out.dim(
      '  Pilih salah satu: isi DEV_LOGIN_EMAIL di server/.env (lalu bun run db:seed dan restart server), atau isi OAUTH_CLIENT_ID/SECRET milik sendiri (docs/setup-google.md).',
    );
    out.dim(
      '  Halaman Country Lock tetap dapat dibuka tanpa login (isinya dari bundel, lihat Token desktop).',
    );
  } else if (login.kind === 'google') {
    out.line('  Login         : lewat Google dengan OAuth client dari server/.env.');
    if (login.hostMismatch)
      out.warn(
        `Host alamat server (${login.hostMismatch.serverHost}) beda dengan host APP_ORIGIN (${login.hostMismatch.originHost}): cookie login per host, jadi login Google bisa berputar tanpa hasil. Samakan keduanya (localhost atau 127.0.0.1).`,
      );
  } else {
    out.line(
      '  Login         : mengikuti konfigurasi server yang dituju (server/.env lokal tidak berlaku bagi server itu).',
    );
  }

  // Satu token untuk dua hal: katalog Tipe (BU, Lokasi, Tipe) dan sinkron bundel Country Lock (pengaturan, skrip, berkas).
  const token = catalogTokenOf(serverEnv);
  if (token.kind === 'ok')
    out.line(
      '  Token desktop : DESKTOP_CATALOG_TOKEN dari server/.env ditanam saat build desktop; katalog Tipe dan sinkron bundel Country Lock aktif. Pengaturan dan skrip inject baru ada setelah bundel diterbitkan di server itu (web: Country Lock > Bundel).',
    );
  else {
    if (token.kind === 'invalid') out.warn(token.problem);
    out.dim(
      '  Token desktop : kosong atau tidak sah, jadi katalog Tipe dan sinkron bundel Country Lock nonaktif. Untuk menguji inject, isi DESKTOP_CATALOG_TOKEN (>= 32 karakter) di server/.env, restart server, lalu jalankan ulang perintah ini.',
    );
  }

  // 1. Server lokal (hanya untuk menjalankan aplikasi; smoke tak membutuhkannya).
  if (normalRun) {
    out.step('Memeriksa server');
    if (dryRun)
      out.line(`  [rencana] GET ${serverUrl}/api/ping (batas ${PING_TIMEOUT_MS / 1000} dtk)`);
    else {
      const ping = await deps.ping(serverUrl, PING_TIMEOUT_MS);
      if (!ping.ok)
        throw new CliError(`Server tidak terjangkau di ${serverUrl} (${ping.reason}).`, [
          'Jalankan server di terminal lain: bun run dev:server (atau bun run dev), lalu ulangi.',
          'Server butuh DB: bun run qc db:status; seed data contoh: bun run db:seed.',
          'Alamat lain: --server-url http://localhost:<port>',
        ]);
      const info = [
        ping.version !== null ? `versi ${ping.version}` : '',
        ping.build !== null ? `build ${ping.build}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      out.success(`Server menjawab${info === '' ? '' : ` (${info})`}.`);
    }
  }

  // 2. Build web ke server/dist (UI dasar yang dimuat desktop).
  if (normalRun || smokeUi) {
    out.step('UI web (server/dist)');
    const webIndex = join(ctx.root, WEB_INDEX);
    const missing = !fs.exists(webIndex);
    if (noBuild) {
      if (missing)
        unmet(`${WEB_INDEX} tidak ada.`, [
          'Jalankan: bun run build:web (atau ulangi tanpa --no-build).',
        ]);
      else out.line(`  ${WEB_INDEX} sudah ada (build web dilewati).`);
    } else if (missing || rebuildWeb) {
      await effect('bun run build:web', async () => {
        out.line(
          missing ? '  server/dist belum ada: membangun web...' : '  membangun ulang web...',
        );
        const result = await exec.run(['bun', 'run', 'build:web'], {
          cwd: ctx.root,
          inherit: true,
        });
        if (result.code !== 0 || !fs.exists(webIndex))
          throw new CliError('Build web gagal.', ['Lihat keluaran di atas, lalu ulangi.']);
      });
    } else {
      out.line(
        `  ${WEB_INDEX} sudah ada (dipakai apa adanya; setelah mengubah web jalankan ulang dengan --rebuild-web).`,
      );
    }
  }

  // 3. Binari Electron.
  out.step('Binari Electron');
  let lookup: ElectronLookup = findElectron(fs, ctx.root, ctx.env);
  if (!lookup.found && installElectron && lookup.packageDir !== null) {
    const installer = join(lookup.packageDir, 'install.js');
    const packageDir = lookup.packageDir;
    await effect(
      `node "${installer}" (mengunduh Electron 45, sekitar 100-150 MB dari GitHub Releases)`,
      async () => {
        out.line(
          '  Mengunduh binari Electron (sekitar 100-150 MB dari GitHub Releases; cermin: ELECTRON_MIRROR)...',
        );
        let result = await exec.run(['node', installer], { cwd: packageDir, inherit: true });
        if (result.notFound)
          result = await exec.run(['bun', installer], { cwd: packageDir, inherit: true });
        if (result.code !== 0)
          throw new CliError('Pemasangan binari Electron gagal.', electronInstallSteps(packageDir));
        lookup = findElectron(fs, ctx.root, ctx.env);
      },
    );
  }
  let exe = '<electron.exe>';
  if (lookup.found) {
    exe = lookup.exe;
    out.line(`  ${exe}`);
  } else if (!(dryRun && installElectron && lookup.packageDir !== null)) {
    unmet(
      lookup.reason === 'no-package'
        ? 'Paket electron belum terpasang (desktop/node_modules/electron tidak ada).'
        : 'Electron belum terpasang: binarinya belum diunduh (bun install tidak mengunduhnya).',
      lookup.reason === 'no-package'
        ? ['Jalankan: bun install', ...electronInstallSteps(null).slice(1)]
        : electronInstallSteps(lookup.packageDir),
    );
  }

  // 4. Build desktop (bundel proses utama dan preload; menghapus desktop/dist lebih dulu).
  out.step('Build desktop');
  if (noBuild) {
    const absent = [DESKTOP_MAIN, DESKTOP_PRELOAD].filter((rel) => !fs.exists(join(ctx.root, rel)));
    if (absent.length > 0)
      unmet(`Hasil build desktop tidak ada: ${absent.join(', ')}.`, [
        'Jalankan: bun run --cwd desktop build (atau ulangi tanpa --no-build).',
      ]);
    else out.line('  desktop/dist sudah ada (build dilewati).');
  } else {
    await effect('bun run --cwd desktop build (tanpa kunci publik tanda tangan)', async () => {
      out.line(
        '  Membangun bundel desktop (menghapus desktop/dist: tutup instans dev yang masih berjalan)...',
      );
      const result = await exec.run(['bun', 'run', '--cwd', 'desktop', 'build'], {
        cwd: ctx.root,
        env: buildEnv(token.kind === 'ok' ? token.token : null),
        inherit: true,
      });
      const absent = [DESKTOP_MAIN, DESKTOP_PRELOAD].filter(
        (rel) => !fs.exists(join(ctx.root, rel)),
      );
      if (result.code !== 0 || absent.length > 0)
        throw new CliError('Build desktop gagal.', [
          'Bila berkas terkunci (EBUSY), tutup instans Electron dev yang masih berjalan, lalu ulangi.',
        ]);
    });
  }

  const desktopDir = join(ctx.root, 'desktop');
  const env = runEnv({ registerProtocol });

  // 5. Mode smoke: laporan runtime tanpa membuka jendela.
  if (!normalRun) {
    if (smoke) {
      out.step('Smoke: runtime Electron');
      await effect(`${launchArgv(exe, null, ['--smoke']).join(' ')}`, async () => {
        const result = await exec.run(launchArgv(exe, null, ['--smoke']), { cwd: desktopDir, env });
        const report = result.code === 0 ? parseSmokeReport(result.stdout) : null;
        if (report === null)
          throw new CliError(`Smoke gagal (kode keluar ${result.code}).`, [
            result.stderr.trim() ||
              'Tidak ada keluaran. Antivirus/SmartScreen kadang memblokir electron.exe baru: coba jalankan electron.exe --version.',
          ]);
        const problems = smokeProblems(report);
        out.line(
          `  Node ${report.node}, Electron ${report.electron}, ssh2 ${report.ssh2 ? 'ok' : 'GAGAL'}, node:sqlite ${report.sqlite ? 'ok' : 'GAGAL'}`,
        );
        out.dim('  (pembaruan aplikasi tidak dinilai: hanya hidup pada hasil kemas)');
        if (problems.length > 0) throw new CliError(`Smoke gagal: ${problems.join('; ')}.`);
        out.success('Smoke runtime lolos.');
      });
    }
    if (smokeUi) {
      out.step('Smoke: UI dasar (jendela tersembunyi)');
      await effect(`${launchArgv(exe, null, ['--smoke-ui']).join(' ')}`, async () => {
        const result = await exec.run(launchArgv(exe, null, ['--smoke-ui']), {
          cwd: desktopDir,
          env,
        });
        const line = result.stdout
          .trim()
          .split(/\r?\n/)
          .reverse()
          .find((text) => text.includes('bridgeVersion'));
        let version: unknown = null;
        try {
          version = (JSON.parse(line ?? 'null') as { bridgeVersion?: unknown } | null)
            ?.bridgeVersion;
        } catch {
          // Biarkan null: dilaporkan sebagai gagal di bawah.
        }
        if (result.code !== 0 || typeof version !== 'number')
          throw new CliError(`Smoke UI gagal (kode keluar ${result.code}).`, [
            result.stderr.trim() ||
              'Pastikan server/dist ada (bun run build:web) dan build desktop terbaru.',
          ]);
        out.success(`UI dasar termuat; versi jembatan ${version}.`);
      });
    }
    if (dryRun) out.line('\nTidak ada yang dijalankan (--dry-run).');
    return 0;
  }

  // 6. settings.json folder data: arahkan aplikasi ke server lokal.
  out.step('Pengaturan aplikasi');
  const merged = mergeSettings(existingSettings, serverUrl);
  if (!merged.changed) out.line(`  ${settingsPath} sudah menunjuk ke ${serverUrl}.`);
  else
    await effect(`menulis ${settingsPath} (serverUrl = ${serverUrl})`, () => {
      fs.mkdirp(userDataDir);
      fs.writeFile(settingsPath, merged.text);
      out.line(`  ${settingsPath} ditulis (serverUrl = ${serverUrl}).`);
    });

  // 7. Pendaftaran qc:// (registri) hanya bila diminta.
  if (registerProtocol) {
    out.warn(
      'QC_DEV_REGISTER_PROTOCOL=1: aplikasi menulis HKCU\\Software\\Classes\\qc yang MENIMPA pendaftaran qc:// aplikasi terpasang (kembali sendiri saat aplikasi terpasang dijalankan).',
    );
    out.line('  Menghapus pendaftaran dev:');
    for (const item of REGISTRY_REMOVAL) out.line(`    ${item.shell}: ${item.command}`);
  } else {
    out.dim(
      '  Registri qc:// tidak disentuh (login tidak membutuhkannya; hanya tautan serah-terima qc://country-lock dari web: tambahkan --register-protocol).',
    );
  }

  // 8. Jalankan.
  out.step('Menjalankan aplikasi');
  const argv = launchArgv(exe, userDataDir);
  out.dim(`  ${argv.join(' ')}   (cwd: desktop/)`);
  if (dryRun) {
    const removed = Object.entries(env)
      .filter(([, value]) => value === undefined)
      .map(([name]) => name);
    out.line(`  [rencana] variabel yang dibuang dari lingkungan anak: ${removed.join(', ')}`);
    out.line('\nTidak ada yang dijalankan (--dry-run).');
    return 0;
  }
  out.line(
    '  Keluar: tutup jendela (setelah masuk, jendela hanya disembunyikan ke ikon tray: pakai tray > Keluar) atau Ctrl+C di terminal ini.',
  );
  const started = ctx.now().getTime();
  const result = await exec.run(argv, { cwd: desktopDir, env, inherit: true });
  if (result.notFound)
    throw new CliError(
      `Binari Electron tidak dapat dijalankan: ${exe}`,
      electronInstallSteps(null),
    );
  if (result.code !== 0)
    throw new CliError(`Electron berhenti dengan kode ${result.code}.`, [
      'Antivirus/SmartScreen kadang memblokir electron.exe baru; coba jalankan electron.exe --version.',
    ]);
  if (ctx.now().getTime() - started < QUICK_EXIT_MS)
    out.warn(
      'Aplikasi langsung keluar. Bila instans lain memakai folder data yang sama (kunci instans tunggal), tutup dulu atau pakai --user-data-dir lain.',
    );
  return 0;
}

const command: Command = {
  name: 'desktop:dev',
  summary: 'Membuka aplikasi desktop (Electron) yang terhubung ke server lokal.',
  usage:
    'bun run qc desktop:dev [--server-url <url>] [--user-data-dir <folder>] [--no-build | --rebuild-web] [--install-electron] [--register-protocol] [--smoke] [--smoke-ui] [--dry-run]',
  options: [
    {
      name: 'server-url',
      type: 'string',
      valueName: 'url',
      description:
        'Alamat server (bawaan: settings.json folder data bila ada, selain itu http://localhost:<PORT di server/.env, 8788>). Hanya https atau http://localhost / http://127.0.0.1.',
    },
    {
      name: 'user-data-dir',
      type: 'string',
      valueName: 'folder',
      description: `Folder data aplikasi (token login, draft, katalog, bundel Country Lock). Bawaan ${DEFAULT_USER_DATA_DIR}; relatif dihitung dari akar repo.`,
    },
    {
      name: 'no-build',
      type: 'boolean',
      description:
        'Lewati build web dan build desktop; hanya periksa bahwa hasilnya ada (server/dist/index.html, desktop/dist).',
    },
    {
      name: 'rebuild-web',
      type: 'boolean',
      description:
        'Bangun ulang web walau server/dist sudah ada (bawaan: web hanya dibangun bila belum ada; desktop selalu dibangun).',
    },
    {
      name: 'install-electron',
      type: 'boolean',
      description:
        'Bila binari Electron belum ada, jalankan skrip pemasang resmi paket electron (mengunduh sekitar 100-150 MB dari GitHub Releases).',
    },
    {
      name: 'register-protocol',
      type: 'boolean',
      description:
        'Izinkan aplikasi menulis registri HKCU\\Software\\Classes\\qc (QC_DEV_REGISTER_PROTOCOL=1); menimpa pendaftaran aplikasi terpasang. Hanya perlu untuk tautan serah-terima qc://country-lock dari web.',
    },
    {
      name: 'smoke',
      type: 'boolean',
      description:
        'Tidak membuka jendela: jalankan electron . --smoke (Node 24, ssh2, node:sqlite) lalu keluar.',
    },
    {
      name: 'smoke-ui',
      type: 'boolean',
      description:
        'Tidak membuka jendela biasa: muat UI dasar di jendela tersembunyi dan cetak versi jembatan (butuh server/dist).',
    },
    DRY_RUN_OPTION,
  ],
  examples: [
    'bun run qc desktop:dev',
    'bun run qc desktop:dev --install-electron',
    'bun run qc desktop:dev --rebuild-web',
    'bun run qc desktop:dev --no-build --server-url http://127.0.0.1:8788',
    'bun run qc desktop:dev --smoke --no-build',
    'bun run qc desktop:dev --dry-run',
  ],
  run: (ctx) => runDesktopDev(ctx, realDesktopDeps),
};

export default command;
