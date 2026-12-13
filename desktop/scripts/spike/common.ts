// Konteks bersama tahap A/B/C: klien REST, sesi SSH/SFTP (lazy, satu per run), pendaftaran pembersihan,
// pemindaian sisa `qcspike*`, dan cadangan konfigurasi (wajib sebelum penulisan apa pun).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseIpv4, type SpikeArgs, type StageId } from './args';
import type { Cleanup } from './cleanup';
import type { Report } from './report';
import { describeRestError, type RestClient } from './rest';
import {
  connectSsh,
  execFailure,
  openSftp,
  type SftpApi,
  type SshSession,
  type SshTarget,
  sftpApi,
  sshExec,
} from './ssh';

export const PREFIX = 'qcspike';

export interface Io {
  out(message: string): void;
  err(message: string): void;
  /** Meminta ketikan `YA`; true bila persis YA. */
  confirm(question: string): Promise<boolean>;
  promptSecret(question: string): Promise<string>;
}

export interface Timing {
  /** Jeda sebelum membaca ulang tabel host bridge (bawaan 2000 ms). */
  retryDelayMs: number;
  /** Macet tanpa kemajuan pada SFTP (bawaan 30000 ms). */
  sftpStallMs: number;
  /** Tunggu REST /file mengikuti perubahan SFTP (kali coba x jeda). */
  settleTries: number;
  settleDelayMs: number;
}

export const DEFAULT_TIMING: Timing = {
  retryDelayMs: 2000,
  sftpStallMs: 30_000,
  settleTries: 10,
  settleDelayMs: 500,
};

export interface Ctx {
  args: SpikeArgs;
  report: Report;
  rest: RestClient;
  cleanup: Cleanup;
  runId: string;
  io: Io;
  timing: Timing;
  sshTarget: SshTarget;
  /** Sidik jari host key dari tahap A pada run yang sama (dipakai untuk menolak host key yang berbeda). */
  pinnedFingerprint?: string;
  /** Hasil deteksi MAC adapter (tahap A), opsional. */
  getAdapterMac?: (name: string) => Promise<string | undefined>;
  sleep: (ms: number) => Promise<void>;
  ssh(): Promise<SshSession>;
  sftp(): Promise<SftpApi>;
  closeSsh(): void;
  /** Memutus paksa sesi SSH/SFTP (membatalkan unggahan yang sedang berjalan). */
  abortSsh(): void;
  backup?: Promise<boolean>;
  log(message: string): void;
}

export function makeSshAccess(
  get: () => Pick<Ctx, 'sshTarget' | 'pinnedFingerprint' | 'timing'>,
): Pick<Ctx, 'ssh' | 'sftp' | 'closeSsh' | 'abortSsh'> {
  let session: Promise<SshSession> | undefined;
  let sftp: Promise<SftpApi> | undefined;
  let aborted = false;
  const open = (): Promise<SshSession> => {
    if (aborted) return Promise.reject(new Error('sesi SSH dibatalkan oleh sinyal'));
    session ??= connectSsh(get().sshTarget, get().pinnedFingerprint);
    return session;
  };
  return {
    ssh: open,
    sftp: () => {
      sftp ??= (async () => sftpApi(await openSftp(await open()), get().timing.sftpStallMs))();
      return sftp;
    },
    abortSsh: () => {
      aborted = true;
      void session?.then((s) => s.destroy()).catch(() => {});
      session = undefined;
      sftp = undefined;
    },
    closeSsh: () => {
      void session?.then((s) => s.close()).catch(() => {});
      session = undefined;
      sftp = undefined;
    },
  };
}

export interface Leftover {
  kind: 'nat' | 'address' | 'pool' | 'script' | 'bridge' | 'file';
  path: string;
  id: string;
  label: string;
  /** Perintah RouterOS dengan nama persis (bukan pola luas) untuk menghapus manual. */
  manual: string;
}

const startsSpike = (value: unknown): boolean =>
  typeof value === 'string' && value.startsWith(PREFIX);

/** Berkas/folder yang salah satu segmen jalurnya berawalan qcspike. */
export const fileMatches = (name: unknown): boolean =>
  typeof name === 'string' && name.split('/').some((segment) => segment.startsWith(PREFIX));

const quote = (value: string): string => `"${value.replace(/["\\$]/g, '')}"`;

export interface ScanResult {
  leftovers: Leftover[];
  /** Koleksi yang gagal dibaca: pemeriksaan tak lengkap. */
  unreadable: string[];
}

export async function scanLeftovers(rest: RestClient): Promise<ScanResult> {
  const leftovers: Leftover[] = [];
  const unreadable: string[] = [];
  const read = async (path: string): Promise<Record<string, unknown>[]> => {
    const { rows, result } = await rest.list(path);
    if (!result.ok) unreadable.push(`${path} (${describeRestError(result)})`);
    return rows;
  };
  const idOf = (row: Record<string, unknown>): string | undefined =>
    typeof row['.id'] === 'string' ? (row['.id'] as string) : undefined;

  for (const row of await read('/rest/ip/firewall/nat')) {
    const id = idOf(row);
    if (id && startsSpike(row.comment)) {
      leftovers.push({
        kind: 'nat',
        path: '/rest/ip/firewall/nat',
        id,
        label: `nat ${String(row.comment)}`,
        manual: `/ip firewall nat remove [find comment=${quote(String(row.comment))}]`,
      });
    }
  }
  for (const row of await read('/rest/ip/address')) {
    const id = idOf(row);
    if (id && (startsSpike(row.comment) || startsSpike(row.interface))) {
      leftovers.push({
        kind: 'address',
        path: '/rest/ip/address',
        id,
        label: `address ${String(row.address)} (${String(row.comment ?? row.interface)})`,
        manual: `/ip address remove [find address=${quote(String(row.address))} interface=${quote(String(row.interface))}]`,
      });
    }
  }
  for (const row of await read('/rest/ip/pool')) {
    const id = idOf(row);
    if (id && (startsSpike(row.name) || startsSpike(row.comment))) {
      leftovers.push({
        kind: 'pool',
        path: '/rest/ip/pool',
        id,
        label: `pool ${String(row.name)}`,
        manual: `/ip pool remove [find name=${quote(String(row.name))}]`,
      });
    }
  }
  for (const row of await read('/rest/system/script')) {
    const id = idOf(row);
    if (id && (startsSpike(row.name) || startsSpike(row.comment))) {
      leftovers.push({
        kind: 'script',
        path: '/rest/system/script',
        id,
        label: `script ${String(row.name)}`,
        manual: `/system script remove [find name=${quote(String(row.name))}]`,
      });
    }
  }
  for (const row of await read('/rest/interface/bridge')) {
    const id = idOf(row);
    if (id && (startsSpike(row.name) || startsSpike(row.comment))) {
      leftovers.push({
        kind: 'bridge',
        path: '/rest/interface/bridge',
        id,
        label: `bridge ${String(row.name)}`,
        manual: `/interface bridge remove [find name=${quote(String(row.name))}]`,
      });
    }
  }
  const files = (await read('/rest/file'))
    .filter((row) => fileMatches(row.name))
    .sort((a, b) => String(b.name).length - String(a.name).length);
  for (const row of files) {
    const id = idOf(row);
    if (id) {
      leftovers.push({
        kind: 'file',
        path: '/rest/file',
        id,
        label: `file ${String(row.name)}`,
        manual: `/file remove [find name=${quote(String(row.name))}]`,
      });
    }
  }
  return { leftovers, unreadable };
}

export const TEST_SUBNET = '10.255.254.0/30';

/** `a.b.c.d/len` -> [awal, akhir] sebagai bilangan; alamat tanpa panjang dianggap /32. Rusak = undefined. */
function cidrRange(cidr: string): [number, number] | undefined {
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?$/.exec(cidr.trim());
  const ip = m?.[1] ? parseIpv4(m[1]) : undefined;
  const len = m?.[2] === undefined ? 32 : Number(m[2]);
  if (!ip || len > 32) return undefined;
  const value = ((ip[0] << 24) | (ip[1] << 16) | (ip[2] << 8) | ip[3]) >>> 0;
  const size = 2 ** (32 - len);
  const start = Math.floor(value / size) * size;
  return [start, start + size - 1];
}

/** Apakah dua blok CIDR saling menumpang (satu berisi sebagian/seluruh yang lain). */
export function cidrOverlaps(a: string, b: string): boolean {
  const ra = cidrRange(a);
  const rb = cidrRange(b);
  return ra !== undefined && rb !== undefined && ra[0] <= rb[1] && rb[0] <= ra[1];
}

/**
 * Alamat atau rute yang menumpang 10.255.254.0/30 (termasuk prefix lebih lebar pada interface lain dan rute statis)
 * membuat tahap B berhenti. Rute default (0.0.0.0/0) bukan konflik. Koleksi yang tak terbaca = tidak bisa memastikan.
 */
export async function findTestSubnetConflicts(
  rest: RestClient,
): Promise<{ conflicts: string[]; unreadable: string[] }> {
  const conflicts: string[] = [];
  const unreadable: string[] = [];
  const addresses = await rest.list('/rest/ip/address');
  if (!addresses.result.ok) unreadable.push('/ip/address');
  for (const row of addresses.rows) {
    const address = String(row.address ?? '');
    if (cidrOverlaps(address, TEST_SUBNET)) conflicts.push(`alamat ${address}`);
  }
  const routes = await rest.list('/rest/ip/route');
  if (!routes.result.ok) unreadable.push('/ip/route');
  for (const row of routes.rows) {
    const dst = String(row['dst-address'] ?? '');
    if (dst === '' || dst.endsWith('/0')) continue;
    if (cidrOverlaps(dst, TEST_SUBNET)) conflicts.push(`rute ${dst}`);
  }
  return { conflicts, unreadable };
}

/**
 * Sapuan cadangan lewat REST: hapus objek/berkas yang labelnya memuat `qcspike-<runid>` (run ini saja, bukan
 * run lain), kecuali berkas cadangan bila `includeBackup` tidak diminta. Dipakai di `finally` tahap dan jalur
 * sinyal, juga untuk objek yang ter-PUT tetapi responsnya hilang sehingga tak sempat terdaftar.
 */
export async function sweepRun(
  rest: RestClient,
  runId: string,
  options: { includeBackup?: boolean; log?: (message: string) => void } = {},
): Promise<ScanResult> {
  const mine = new RegExp(`qcspike-${runId}(?![0-9a-z])`);
  const pick = (l: Leftover): boolean =>
    mine.test(l.label) && (options.includeBackup === true || !l.label.includes('-backup.rsc'));
  const first = await scanLeftovers(rest);
  for (const item of first.leftovers.filter(pick)) {
    // `await` DULU: `options.log?.(await ...)` tidak mengevaluasi argumennya bila log tak diberikan (penghapusan terlewat).
    const line = await tryDelete(rest, item, 'disapu', 'menyapu');
    options.log?.(line);
  }
  const after = await scanLeftovers(rest);
  return { leftovers: after.leftovers.filter(pick), unreadable: after.unreadable };
}

/**
 * Hapus semua sisa qcspike* yang ditemukan lewat id dari router (hanya nama/komentar/segmen berawalan qcspike).
 * Urutan pemindaian sudah ketergantungan-aman: nat, address, pool, script, bridge, lalu berkas terdalam dulu.
 */
export async function sweepLeftovers(
  ctx: Pick<Ctx, 'rest' | 'log'>,
  only?: (l: Leftover) => boolean,
): Promise<ScanResult> {
  const first = await scanLeftovers(ctx.rest);
  for (const item of first.leftovers) {
    if (only && !only(item)) continue;
    ctx.log(await tryDelete(ctx.rest, item, 'dihapus', 'menghapus'));
  }
  return scanLeftovers(ctx.rest);
}

/**
 * Hapus satu sisa dan kembalikan baris log. Galat (termasuk id yang ditolak validasi) TIDAK dilempar: satu butir yang
 * gagal tidak boleh menghentikan penghapusan butir lain (kegagalan spike 2026-12-06: id berkas `**...` melempar dan
 * membatalkan seluruh pembersihan).
 */
async function tryDelete(
  rest: RestClient,
  item: Leftover,
  doneWord: string,
  failVerb: string,
): Promise<string> {
  try {
    const result = await rest.delete(item.path, item.id);
    return result.ok || result.status === 404
      ? `  ${doneWord}: ${item.label}`
      : `  GAGAL ${failVerb} ${item.label}: ${describeRestError(result)}`;
  } catch (error) {
    return `  GAGAL ${failVerb} ${item.label}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Hapus satu objek berdasarkan id; 404 dianggap sudah hilang. */
export async function deleteById(rest: RestClient, path: string, id: string): Promise<void> {
  const result = await rest.delete(path, id);
  if (!result.ok && result.status !== 404) {
    throw new Error(`hapus ${path}/${id}: ${describeRestError(result)}`);
  }
}

/** Hapus berkas/folder di router berdasarkan nama (cocok persis atau berakhiran /nama); tak ada = sudah bersih. */
export async function deleteFileByName(rest: RestClient, name: string): Promise<void> {
  const { rows, result } = await rest.list('/rest/file');
  if (!result.ok) throw new Error(`baca /file: ${describeRestError(result)}`);
  const hit = rows.find((row) => {
    const n = String(row.name ?? '');
    return n === name || n.endsWith(`/${name}`);
  });
  const id = hit?.['.id'];
  if (typeof id === 'string') await deleteById(rest, '/rest/file', id);
}

const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export { sleepMs };

/**
 * Cadangan konfigurasi (WAJIB sebelum tahap B/C menulis apa pun). Dijalankan sekali per run.
 * `/export` tanpa show-sensitive, tetapi TETAP dapat memuat rahasia yang tertanam di skrip, scheduler, atau SNMP community.
 * Berkas cadangan hanya untuk pemulihan lokal: jangan dibagikan. Berkas di router dihapus di akhir run (scope "run").
 */
export function ensureBackup(ctx: Ctx, stage: StageId): Promise<boolean> {
  ctx.backup ??= doBackup(ctx, stage);
  return ctx.backup;
}

async function doBackup(ctx: Ctx, stage: StageId): Promise<boolean> {
  const { report, rest, cleanup, runId } = ctx;
  const base = `${PREFIX}-${runId}-backup`;
  const fileName = `${base}.rsc`;
  const outDir = report.outDir;
  let ok = false;

  const exported = await report.step(
    stage,
    'cadangan: ekspor konfigurasi lewat SSH exec',
    async () => {
      const session = await ctx.ssh();
      cleanup.add('run', `berkas cadangan ${fileName} di router`, () =>
        deleteFileByName(rest, fileName),
      );
      const run = await sshExec(session, `/export file=${base}`, 30_000);
      const failure = execFailure(`${run.stdout}\n${run.stderr}`);
      return {
        ok: failure === undefined,
        note: failure ?? `exec selesai ${run.ms} ms`,
        sample: { stdout: run.stdout, code: run.code },
      };
    },
  );
  if (!exported.ok) {
    report.setFinding('ekspor-cadangan', 'gagal', `ekspor gagal: ${exported.note ?? ''}`);
    return false;
  }

  let routerName: string | undefined;
  await report.step(stage, 'cadangan: berkas muncul di REST /file', async () => {
    for (let i = 0; i < ctx.timing.settleTries; i += 1) {
      const { rows } = await rest.list('/rest/file');
      const hit = rows.find((row) => {
        const n = String(row.name ?? '');
        return n === fileName || n.endsWith(`/${fileName}`);
      });
      if (hit) {
        routerName = String(hit.name);
        return { ok: true, note: `nama di REST: ${routerName}, ukuran ${String(hit.size)}` };
      }
      await ctx.sleep(ctx.timing.settleDelayMs);
    }
    return { ok: false, note: 'berkas ekspor tidak muncul di /file' };
  });
  if (!routerName) {
    report.setFinding(
      'ekspor-cadangan',
      'gagal',
      'perintah /export selesai tetapi berkas tidak terlihat',
    );
    return false;
  }

  const downloaded = await report.step(stage, 'cadangan: unduh lewat SFTP', async () => {
    const sftp = await ctx.sftp();
    const tried: string[] = [];
    const bare = (routerName as string).replace(/^flash\//, '');
    for (const candidate of [
      ...new Set([`/${routerName}`, routerName as string, `/${bare}`, bare]),
    ]) {
      try {
        const data = await sftp.readFile(candidate);
        if (outDir) {
          const dir = join(outDir, 'backup');
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, fileName), data);
        }
        return { ok: data.length > 0, note: `jalur SFTP ${candidate}, ${data.length} byte` };
      } catch (error) {
        tried.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { ok: false, note: tried.join('; ') };
  });
  ok = downloaded.ok;
  if (ok) {
    report.note(
      'Folder backup/ berisi ekspor konfigurasi untuk pemulihan LOKAL: dapat memuat rahasia yang tertanam di skrip/scheduler/SNMP community. Jangan dibagikan atau dikirim balik.',
    );
  }
  report.setFinding(
    'ekspor-cadangan',
    ok ? 'terbukti' : 'gagal',
    ok
      ? `/export lewat SSH exec membuat ${routerName}; terunduh lewat SFTP ke folder backup/ (untuk pemulihan lokal; dapat memuat rahasia tertanam di skrip/scheduler, jangan dibagikan)`
      : `berkas ada di router tetapi unduhan SFTP gagal: ${downloaded.note ?? ''}`,
  );
  return ok;
}
