// Mengirim berkas router bundel ke `/temp` router jump lewat SFTP (spek induk §5.8 butir 2). Urutannya menjaga agar sinkron
// yang putus tak pernah terbaca selesai: catatan `qc-files` dikosongkan untuk berkas yang akan disentuh, berkas lama yang tak
// dikelola lagi dihapus, tiap berkas dikirim ke nama sementara, diperiksa ukurannya, lalu diganti namanya (RouterOS menimpa),
// dan catatan lengkap ditulis terakhir. Pemanggil memegang klaim tulis router dan menulis penanda sesudahnya.

import { createHash } from 'node:crypto';
import {
  type BundleRouterFile,
  FILES_RECORD_MAX,
  FILES_SCRIPT_NAME,
  parseFilesRecord,
  peakExtraBytes,
  pendingFilesRecord,
  planRouterFiles,
  ROUTER_FILES_DIR,
  ROUTER_PART_SUFFIX,
  type RouterFilePlan,
  type RouterFileSyncFailure,
  type RouterFileSyncProgress,
  type RouterFileSyncResult,
  serializeFilesRecord,
} from '@countrylock/router';
import { Client } from 'ssh2';
import { ROUTER_HOST_KEY_ALGORITHMS } from '../ssh/host-key';
import { answerLoginPrompts } from '../ssh/login-prompt';
import { type SftpApi, sftpApi } from '../ssh/sftp';
import { writeScript } from './apply-client';
import { type ProbeRouterOptions, probeRouter, readFreeBytes } from './rest-client';

export interface SyncRouterFilesOptions extends ProbeRouterOptions {
  /** Berkas router di bundel yang ditinjau. */
  files: readonly BundleRouterFile[];
  /** Rencana yang disetujui operator; router yang sudah berubah sejak itu = `drift`, tanpa menulis apa pun. */
  approved: RouterFilePlan;
  readBlob: (sha256: string) => Buffer | null;
  onProgress?: (progress: RouterFileSyncProgress) => void;
  /** Hanya tes. */
  sshPort?: number;
  /** Batas tanpa kemajuan per operasi SFTP dan waktu login; bawaan 30 detik. */
  stallMs?: number;
}

const DEFAULT_STALL_MS = 30_000;
/** Sisa ruang yang selalu disisakan di router (cadangan, log, dan catatan). */
const FREE_MARGIN_BYTES = 2 * 1024 * 1024;

class SyncError extends Error {
  constructor(
    readonly reason: RouterFileSyncFailure,
    readonly path: string | null = null,
  ) {
    super(reason);
  }
}

function connect(options: SyncRouterFilesOptions, stallMs: number): Promise<Client> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let settled = false;
    const fail = (reason: RouterFileSyncFailure): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.destroy();
      reject(new SyncError(reason));
    };
    const timer = setTimeout(() => fail('unreachable'), stallMs);
    client.on('ready', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(client);
    });
    // Pendengar tetap terpasang sesudah tersambung: galat susulan tak boleh menjatuhkan proses utama.
    client.on('error', (error: Error & { level?: string }) =>
      fail(error.level === 'client-authentication' ? 'login' : 'unreachable'),
    );
    client.on('close', () => fail('unreachable'));
    answerLoginPrompts(client, options.password, () => fail('login'));
    client.connect({
      host: options.host,
      port: options.sshPort ?? 22,
      username: options.username,
      password: options.password,
      tryKeyboard: true,
      readyTimeout: stallMs,
      algorithms: { serverHostKey: ROUTER_HOST_KEY_ALGORITHMS },
    });
  });
}

function openSftp(client: Client, stallMs: number): Promise<SftpApi> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new SyncError('transfer')), stallMs);
    client.sftp((error, sftp) => {
      clearTimeout(timer);
      if (error) reject(new SyncError('transfer'));
      else resolve(sftpApi(sftp, stallMs));
    });
  });
}

/** Folder induk `path` dari yang teratas, mis. `a/b/c.bin` -> `a`, `a/b`. */
function parentsOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

const remote = (path: string): string => `/${ROUTER_FILES_DIR}/${path}`;

const samePlan = (a: RouterFilePlan, b: RouterFilePlan): boolean =>
  JSON.stringify([a.send, a.remove]) === JSON.stringify([b.send, b.remove]);

/** Tidak pernah melempar; pada kegagalan, `sent`/`removed` = yang sudah benar-benar terjadi. */
export async function syncRouterFiles(
  options: SyncRouterFilesOptions,
): Promise<RouterFileSyncResult> {
  const stallMs = options.stallMs ?? DEFAULT_STALL_MS;
  let sent = 0;
  let removed = 0;
  let client: Client | null = null;
  try {
    const probe = await probeRouter(options);
    if (!probe.ok) {
      throw new SyncError(probe.outcome === 'auth-failed' ? 'login' : 'unreachable');
    }
    if (probe.facts.files === null) throw new SyncError('record');
    const { listing } = probe.facts.files;
    const plan = planRouterFiles(options.files, probe.facts.files);
    if (!samePlan(plan, options.approved)) throw new SyncError('drift');
    if (plan.clean) return { ok: true, sent, removed };

    const finalRecord = serializeFilesRecord(
      new Map(options.files.map((file) => [file.path, file.sha256])),
    );
    const pending = serializeFilesRecord(
      pendingFilesRecord(parseFilesRecord(probe.facts.files.record), plan),
    );
    if (Math.max(finalRecord.length, pending.length) > FILES_RECORD_MAX) {
      throw new SyncError('too-many');
    }
    const prefix = `${ROUTER_FILES_DIR}/`;
    const sizes = new Map(listing.map((entry) => [entry.name, entry.size]));
    const isFolder = (path: string): boolean => sizes.get(prefix + path) === null;
    const isFile = (path: string): boolean =>
      typeof sizes.get(prefix + path) === 'number' && !plan.remove.includes(path);
    const taken =
      plan.remove.find(isFolder) ??
      plan.send.find((file) => isFolder(file.path) || parentsOf(file.path).some(isFile))?.path;
    if (taken !== undefined) throw new SyncError('path-taken', taken);
    // Isi diperiksa sebelum router disentuh: berkas lokal yang rusak tak boleh meninggalkan router separuh jadi.
    for (const file of plan.send) readVerified(options, file);
    const free = await readFreeBytes(options);
    if (free === null) throw new SyncError('unreachable');
    if (free < peakExtraBytes(plan) + FREE_MARGIN_BYTES) throw new SyncError('no-space');

    client = await connect(options, stallMs);
    const sftp = await openSftp(client, stallMs);
    if (!(await writeScript(options, FILES_SCRIPT_NAME, pending)).ok) throw new SyncError('record');

    const run = async <T>(path: string, action: Promise<T>): Promise<T> => {
      try {
        return await action;
      } catch {
        throw new SyncError('transfer', path);
      }
    };

    const wanted = new Set(options.files.map((file) => file.path));
    for (const entry of listing) {
      if (!entry.name.startsWith(prefix) || !entry.name.endsWith(ROUTER_PART_SUFFIX)) continue;
      const path = entry.name.slice(prefix.length);
      // Berkas bundel yang memang bernama begitu bukan sisa unggahan; yang di `remove` dihapus di bawah.
      if (wanted.has(path) || plan.remove.includes(path)) continue;
      await run(path, sftp.unlink(remote(path)));
    }
    for (const path of plan.remove) {
      await run(path, sftp.unlink(remote(path)));
      removed += 1;
    }

    const known = new Set(listing.map((entry) => entry.name));
    for (const path of plan.remove) known.delete(prefix + path);
    if (!known.has(ROUTER_FILES_DIR)) await run('', sftp.mkdir(`/${ROUTER_FILES_DIR}`));
    for (const [index, file] of plan.send.entries()) {
      for (const folder of parentsOf(file.path)) {
        if (known.has(prefix + folder)) continue;
        await run(folder, sftp.mkdir(remote(folder)));
        known.add(prefix + folder);
      }
      const data = readVerified(options, file);
      const part = `${remote(file.path)}${ROUTER_PART_SUFFIX}`;
      let reportedAt = 0;
      const report = (bytes: number): void => {
        // Potongan 32 KB: cukup diumumkan beberapa kali per detik, selain awal dan akhir.
        if (bytes !== 0 && bytes !== file.size && Date.now() - reportedAt < 200) return;
        reportedAt = Date.now();
        options.onProgress?.({
          path: file.path,
          index,
          total: plan.send.length,
          sentBytes: bytes,
          size: file.size,
        });
      };
      report(0);
      await run(file.path, sftp.upload(part, data, report));
      const stat = await run(file.path, sftp.stat(part));
      if (stat.size !== file.size) throw new SyncError('size-mismatch', file.path);
      await run(file.path, sftp.rename(part, remote(file.path)));
      sent += 1;
    }
    if (!(await writeScript(options, FILES_SCRIPT_NAME, finalRecord)).ok) {
      throw new SyncError('record');
    }
    return { ok: true, sent, removed };
  } catch (error) {
    const known = error instanceof SyncError ? error : new SyncError('transfer');
    return { ok: false, sent, removed, reason: known.reason, path: known.path };
  } finally {
    client?.destroy();
  }
}

function readVerified(
  options: SyncRouterFilesOptions,
  file: { path: string; sha256: string; size: number },
): Buffer {
  let data: Buffer | null;
  try {
    data = options.readBlob(file.sha256);
  } catch {
    data = null;
  }
  if (
    data === null ||
    data.length !== file.size ||
    createHash('sha256').update(data).digest('hex') !== file.sha256
  ) {
    throw new SyncError('local-file', file.path);
  }
  return data;
}
