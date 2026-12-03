// Pembantu murni untuk `bun run qc desktop:dev`: validasi alamat server, penggabungan settings.json desktop, pencarian
// binari Electron, penyusunan argumen dan lingkungan proses, serta rencana login. Tanpa I/O langsung (berkas lewat `Fs`,
// proses lewat `Exec`), jadi semuanya teruji tanpa Electron dan tanpa server.
import { isAbsolute, join, resolve } from 'node:path';
import { resolveCatalogToken } from '../../../desktop/scripts/catalog-token';
import { normalizeServerUrl } from '../../../desktop/src/main/settings';
import type { Env, Fs } from './types';

/** Port server dev bawaan (`server/src/config.ts`: PORT bawaan 8788). */
export const DEV_SERVER_PORT = 8788;

/** Folder data pengguna bawaan instans dev. Di bawah `server/data/` yang sudah di-gitignore (berisi token login dan draft). */
export const DEFAULT_USER_DATA_DIR = 'server/data/desktop-dev';

/** Server nyata (staging dan produksi): dev desktop tidak seharusnya menyasarnya tanpa disadari. */
const REAL_HOSTS = new Set(['qc.rhd.my.id', 'qc-dev.rhd.my.id']);

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

const PLACEHOLDER_OAUTH_IDS = new Set(['', 'dev-client-id']);

/** Hasil `GET <serverUrl>/api/ping`. */
export type PingResult =
  | { ok: true; version: string | null; build: string | null }
  | { ok: false; reason: string };

export function defaultDevServerUrl(serverEnv: Env): string {
  const port = Number(serverEnv.PORT);
  return `http://localhost:${Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEV_SERVER_PORT}`;
}

/** Alasan `raw` bukan alamat server yang diterima desktop, atau `null` bila sah. */
export function serverUrlProblem(raw: string): string | null {
  if (normalizeServerUrl(raw) !== null) return null;
  return 'Alamat server tidak sah: hanya https:// apa pun, atau http://localhost / http://127.0.0.1 (http://[::1] ditolak), tanpa jalur, query, atau kredensial.';
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function isLocalServerUrl(url: string): boolean {
  const host = hostnameOf(url);
  return host !== null && LOCAL_HOSTS.has(host);
}

export function isRealServerUrl(url: string): boolean {
  const host = hostnameOf(url);
  return host !== null && REAL_HOSTS.has(host);
}

/** Jalur absolut folder data. Relatif dihitung dari akar repo. */
export function resolveUserDataDir(root: string, raw: string | undefined): string {
  const value = raw === undefined || raw.trim() === '' ? DEFAULT_USER_DATA_DIR : raw.trim();
  if (value.includes('\0')) throw new Error('Jalur folder data memuat karakter NUL');
  return isAbsolute(value) ? value : resolve(root, value);
}

function parseObject(text: string | undefined): Record<string, unknown> | null {
  if (text === undefined) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** `serverUrl` sah pada settings.json yang sudah ada, atau `null` (tak ada, rusak, atau tak sah). */
export function existingServerUrl(text: string | undefined): string | null {
  return normalizeServerUrl(parseObject(text)?.serverUrl);
}

export interface SettingsMerge {
  /** Isi settings.json baru (LF, indentasi 2 spasi, akhiran baris baru). */
  text: string;
  /** `false` bila isi sudah persis sama (tidak perlu menulis ulang). */
  changed: boolean;
}

/** Menggabungkan `serverUrl` ke settings.json yang ada; kunci lain (mis. `packageDir`) dipertahankan. Berkas rusak = diganti. */
export function mergeSettings(existing: string | undefined, serverUrl: string): SettingsMerge {
  const parsed = parseObject(existing);
  const text = `${JSON.stringify({ ...(parsed ?? {}), serverUrl }, null, 2)}\n`;
  // Berkas sah yang sudah menunjuk ke alamat yang sama tidak ditulis ulang hanya karena beda format.
  return { text, changed: parsed === null || normalizeServerUrl(parsed.serverUrl) !== serverUrl };
}

export type ElectronLookup =
  | { found: true; exe: string; packageDir: string }
  | { found: false; packageDir: string | null; reason: 'no-package' | 'no-binary' };

/**
 * Letak binari Electron tanpa `require('electron')` (yang diam-diam mengunduh binari bila belum ada). Mengikuti aturan
 * paket `electron/index.js`: `path.txt` menunjuk nama berkas di `dist/`, atau `ELECTRON_OVERRIDE_DIST_PATH`.
 * Paket dicari di `desktop/node_modules` (instalasi workspace menaruhnya di sana) lalu `node_modules` akar.
 */
export function findElectron(fs: Fs, root: string, env: Env): ElectronLookup {
  const candidates = [
    join(root, 'desktop', 'node_modules', 'electron'),
    join(root, 'node_modules', 'electron'),
  ];
  const packageDir = candidates.find((dir) => fs.exists(join(dir, 'package.json'))) ?? null;
  if (packageDir === null) return { found: false, packageDir: null, reason: 'no-package' };
  const pathFile = join(packageDir, 'path.txt');
  const name = fs.exists(pathFile) ? fs.readFile(pathFile).trim() : '';
  const override = env.ELECTRON_OVERRIDE_DIST_PATH;
  const exe =
    override !== undefined && override !== ''
      ? join(override, name || 'electron')
      : name !== ''
        ? join(packageDir, 'dist', name)
        : null;
  if (exe === null || !fs.exists(exe)) return { found: false, packageDir, reason: 'no-binary' };
  return { found: true, exe, packageDir };
}

/**
 * Argumen proses Electron: `.` (WAJIB, `app.getAppPath()` harus `desktop/`) dan folder data sebagai SATU argumen utuh
 * (`null` untuk `--smoke`, yang tak memakai folder data).
 */
export function launchArgv(
  exe: string,
  userDataDir: string | null,
  extra: readonly string[] = [],
): string[] {
  return [exe, '.', ...(userDataDir === null ? [] : [`--user-data-dir=${userDataDir}`]), ...extra];
}

/**
 * Lingkungan proses Electron (nilai `undefined` = variabel DIBUANG dari lingkungan anak, `realExec` meneruskannya ke
 * `Bun.spawn`). `ELECTRON_RUN_AS_NODE` dibuang karena bila ada (mis. terminal berbasis Electron) biner berperilaku
 * seperti Node biasa. `QC_DEV_REGISTER_PROTOCOL` hanya `1` bila diminta: tanpa itu registri TIDAK ditulis, juga bila
 * variabelnya kebetulan ada di shell.
 */
export function runEnv(options: { registerProtocol: boolean }): Env {
  return {
    ELECTRON_RUN_AS_NODE: undefined,
    QC_DEV_REGISTER_PROTOCOL: options.registerProtocol ? '1' : undefined,
    UI_PUBLIC_KEY_PEM: undefined,
    DESKTOP_RELEASE_PUBLIC_KEY_PEM: undefined,
  };
}

/**
 * Lingkungan build desktop: kunci publik tanda tangan dibuang agar build lokal tak menanam kunci rilis yang kebetulan
 * ada di shell (pembaruan UI dan aplikasi mati di dev). `CATALOG_TOKEN` diisi hanya bila ada token sah.
 */
export function buildEnv(catalogToken: string | null): Env {
  return {
    UI_PUBLIC_KEY_PEM: undefined,
    DESKTOP_RELEASE_PUBLIC_KEY_PEM: undefined,
    CATALOG_TOKEN: catalogToken ?? undefined,
  };
}

export type CatalogToken =
  | { kind: 'ok'; token: string }
  | { kind: 'absent' }
  | { kind: 'invalid'; problem: string };

/** Token katalog dari `DESKTOP_CATALOG_TOKEN` di server/.env (nilai SAMA dengan yang dipegang server). Tak pernah dicetak. */
export function catalogTokenOf(serverEnv: Env): CatalogToken {
  const resolved = resolveCatalogToken({ CATALOG_TOKEN: serverEnv.DESKTOP_CATALOG_TOKEN });
  if (resolved.token !== null) return { kind: 'ok', token: resolved.token };
  if (resolved.problem !== null)
    return {
      kind: 'invalid',
      problem: resolved.problem.replace('CATALOG_TOKEN', 'DESKTOP_CATALOG_TOKEN'),
    };
  return { kind: 'absent' };
}

export type LoginPlan =
  | { kind: 'dev-login'; email: string }
  | { kind: 'remote' }
  | { kind: 'placeholder-oauth' }
  | { kind: 'google'; hostMismatch: { serverHost: string; originHost: string } | null };

/**
 * Jalur login yang akan dialami pengguna. Dev-login (`/auth/desktop/start` melewati Google) hanya berlaku bila
 * `DEV_LOGIN_EMAIL` terisi DAN server yang dituju ada di mesin ini (host lokal); selain itu login lewat Google.
 */
export function loginPlan(serverEnv: Env, serverUrl: string): LoginPlan {
  // Server di luar mesin ini: server/.env lokal tidak berlaku baginya (login lewat konfigurasi server itu sendiri).
  if (!isLocalServerUrl(serverUrl)) return { kind: 'remote' };
  const email = serverEnv.DEV_LOGIN_EMAIL?.trim() ?? '';
  if (email !== '') return { kind: 'dev-login', email };
  if (PLACEHOLDER_OAUTH_IDS.has(serverEnv.OAUTH_CLIENT_ID?.trim() ?? ''))
    return { kind: 'placeholder-oauth' };
  const serverHost = hostnameOf(serverUrl);
  const originHost = hostnameOf(serverEnv.APP_ORIGIN?.trim() ?? '');
  const hostMismatch =
    serverHost !== null && originHost !== null && serverHost !== originHost
      ? { serverHost, originHost }
      : null;
  return { kind: 'google', hostMismatch };
}

export interface SmokeReport {
  node: string;
  electron: string;
  ssh2: boolean;
  sqlite: boolean;
  updater: boolean;
}

/** Baris JSON terakhir pada keluaran `--smoke`, atau `null`. */
export function parseSmokeReport(stdout: string): SmokeReport | null {
  const lines = stdout.trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const value = JSON.parse(lines[i] as string) as Partial<SmokeReport>;
      if (typeof value === 'object' && value !== null && typeof value.node === 'string') {
        return {
          node: value.node,
          electron: typeof value.electron === 'string' ? value.electron : '',
          ssh2: value.ssh2 === true,
          sqlite: value.sqlite === true,
          updater: value.updater === true,
        };
      }
    } catch {
      // Bukan JSON (log Electron); coba baris sebelumnya.
    }
  }
  return null;
}

/**
 * Masalah pada laporan smoke. `updater` sengaja tidak dinilai: pembaruan aplikasi hanya hidup pada hasil kemas
 * (`app.isPackaged`), jadi di dev nilainya tak berarti.
 */
export function smokeProblems(report: SmokeReport): string[] {
  const problems: string[] = [];
  if (!report.node.startsWith('24.'))
    problems.push(`Node ${report.node} (diharapkan 24.x; Electron 45 membawa Node 24)`);
  if (!report.ssh2) problems.push('modul ssh2 tidak termuat');
  if (!report.sqlite) problems.push('node:sqlite tidak berfungsi');
  return problems;
}

/** Perintah menghapus pendaftaran `qc://` dev, per shell (Git Bash mengubah `/f` menjadi jalur, jadi dobel). */
export const REGISTRY_REMOVAL = [
  { shell: 'PowerShell / cmd', command: String.raw`reg delete HKCU\Software\Classes\qc /f` },
  { shell: 'Git Bash', command: String.raw`reg delete 'HKCU\Software\Classes\qc' //f` },
] as const;

/** Langkah memasang binari Electron secara manual. */
export function electronInstallSteps(packageDir: string | null): string[] {
  const target = packageDir === null ? 'desktop/node_modules/electron' : packageDir;
  return [
    'Pasang dependensi dulu bila belum: bun install',
    `Unduh binari Electron (sekitar 100-150 MB dari GitHub Releases): node "${join(target, 'install.js')}"`,
    'Atau biarkan CLI melakukannya: bun run qc desktop:dev --install-electron',
    'Jaringan terbatas: set ELECTRON_MIRROR=<alamat cermin>; atau arahkan ELECTRON_OVERRIDE_DIST_PATH ke folder dist Electron yang sudah ada.',
  ];
}
