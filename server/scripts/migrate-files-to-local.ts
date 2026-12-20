// Memindahkan berkas dari Google Drive ke penyimpanan lokal (`FILES_DIR`); spek penyimpanan berkas lokal 2026-12-20 §3.8.
//
//   bun run --cwd server scripts/migrate-files-to-local.ts [opsi]
//
// BAWAAN = DRY-RUN: hanya membaca basis data dan mencetak laporan; tidak mengunduh dari Drive, tidak menulis berkas, tidak
// mengubah baris.
//   --apply                      memindahkan (wajib bersama --confirm-database)
//   --confirm-database <nama>    harus sama dengan nama skema pada DATABASE_URL (pengaman salah sasaran)
//   --limit <n>                  berhenti setelah n baris diperiksa (bawaan: semua)
//   --include-blobs              pindahkan juga blob Country Lock (`cl_blobs`)
//
// Per baris `files` yang `storage = 'drive'` dan `status = 'active'` (urut id): unduh dari Drive, tulis ke LocalFileStore
// (ukuran harus sama dengan ukuran dari Drive; MD5 dihitung dari byte yang dialirkan dan dibandingkan dengan MD5 Drive),
// lalu `UPDATE files SET storage = 'local', drive_id = '' WHERE id = ? AND storage = 'drive'` (bersyarat). Berkas Drive
// TIDAK dihapus: operator menghapusnya manual setelah memverifikasi. Boleh diulang: berkas lokal yang sudah ada dengan
// ukuran sama dengan catatan di basis data langsung dianggap selesai (hanya barisnya yang diubah). Blob (`cl_blobs`)
// diperlakukan sama, kuncinya sha256 yang diverifikasi dari isi dan MD5/ukurannya dari catatan; `drive_file_id` blob SENGAJA
// tidak dikosongkan (berkas Drive-nya tetap terlindung dari penyapu blob yatim sampai operator menghapusnya).
// Kode keluar 1 bila ada yang gagal.

import { createHash } from 'node:crypto';
import { loadConfig } from '@server/config';
import { getBridge, viaBridge } from '@server/core/bridge-client';
import { createDb } from '@server/core/db';
import type { Env } from '@server/core/env';
import { createLocalFileStore } from '@server/core/file-store';
import type { LocalFileStore } from '@server/core/file-store/types';
import { folderIdOf, SETTING_DRIVE_FOLDER_ID } from '@server/core/settings';
import { parseDatabaseUrl } from '@server/modules/backup/dump';
import { BLOB_FOLDER_SETTING } from '@server/modules/countrylock/blob-store';
import { QC_FORMS_FOLDER_SETTING } from '@server/modules/serial/qc-pdf/store';
import { envFromConfig } from '@server/server';

const PAGE_SIZE = 100;
const DRIVE_LIST_PAGE_SIZE = 1000;

/** Apa yang dipindahkan: baris `files` (jenis pemiliknya menentukan folder Drive) atau blob Country Lock. */
export type MigrateTarget = { kind: 'file'; ownerType: string } | { kind: 'blob' };

/** Sisi Drive; dipisah dari `main()` agar dapat diganti di tes. */
export interface DriveSource {
  /** Id folder Drive tempat berkas jenis ini berada; '' = tak dapat ditentukan (berkas dilewati). */
  folderFor(target: MigrateTarget): Promise<string>;
  /** `null` bila berkas tak ada di Drive. */
  download(
    driveId: string,
    folderId: string,
  ): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  /** MD5 heksadesimal menurut Drive; `undefined` bila tidak diketahui. */
  md5Of(folderId: string, driveId: string): Promise<string | undefined>;
}

export interface MigrateOptions {
  apply: boolean;
  /** Berhenti setelah sekian baris diperiksa (berkas lalu blob dihitung bersama). */
  limit?: number;
  includeBlobs: boolean;
}

export interface MigrateItem {
  /** id berkas atau sha256 blob. */
  id: string;
  outcome: 'moved' | 'skipped' | 'failed';
  reason?: string;
  /** Berhasil dipindah tetapi verifikasi tidak penuh (mis. Drive tak memberi MD5). */
  warning?: string;
}

export interface MigrateReport {
  dryRun: boolean;
  /** Dry-run: jumlah yang AKAN dipindah. */
  moved: number;
  skipped: number;
  failed: number;
  /** Jumlah yang terpindah dengan peringatan verifikasi. */
  warnings: number;
  /** Total byte yang dipindah (dry-run: menurut ukuran di basis data). */
  bytes: number;
  items: MigrateItem[];
}

/**
 * Sumber Drive nyata: folder menurut jenis berkas (sama dengan kode pembacanya), `downloadFile` klien Google, dan MD5
 * dari daftar folder (dibaca sekali per folder, lalu di-cache).
 */
export function createDriveSource(env: Env): DriveSource {
  const md5ByFolder = new Map<string, Map<string, string>>();
  return {
    async folderFor(target) {
      // Foto bukti, gambar, lampiran, dan pratinjau Manual Book di folder lampiran; PDF hasil Form QC di `qc-forms`.
      if (target.kind === 'blob') return folderIdOf(env, BLOB_FOLDER_SETTING);
      if (target.ownerType === 'serialqc') return folderIdOf(env, QC_FORMS_FOLDER_SETTING);
      return folderIdOf(env, SETTING_DRIVE_FOLDER_ID);
    },
    async download(driveId, folderId) {
      return viaBridge(() => getBridge(env).downloadFile(driveId, folderId));
    },
    async md5Of(folderId, driveId) {
      let known = md5ByFolder.get(folderId);
      if (known === undefined) {
        known = new Map();
        let pageToken: string | undefined;
        do {
          const token = pageToken;
          const page = await viaBridge(() =>
            getBridge(env).listFolder(folderId, {
              pageSize: DRIVE_LIST_PAGE_SIZE,
              ...(token === undefined ? {} : { pageToken: token }),
            }),
          );
          for (const entry of page.files) {
            if (entry.md5Checksum !== undefined) known.set(entry.id, entry.md5Checksum);
          }
          pageToken = page.nextPageToken;
        } while (pageToken !== undefined);
        md5ByFolder.set(folderId, known);
      }
      return known.get(driveId);
    },
  };
}

interface Candidate {
  id: string;
  driveId: string;
  size: number;
  target: MigrateTarget;
  /** MD5 yang diketahui dari basis data (blob); `undefined` = tanya Drive. */
  md5?: string;
}

async function pageOfFiles(env: Env, afterId: string): Promise<Candidate[]> {
  const rows = await env.DB.prepare(
    "SELECT id, drive_id, size, owner_type FROM files WHERE storage = 'drive' AND status = 'active' AND id > ? ORDER BY id LIMIT ?",
  )
    .bind(afterId, PAGE_SIZE)
    .all<{ id: string; drive_id: string; size: number | string; owner_type: string }>();
  return rows.results.map((row) => ({
    id: row.id.trim(),
    driveId: row.drive_id.trim(),
    size: Number(row.size) || 0,
    target: { kind: 'file', ownerType: row.owner_type.trim() },
  }));
}

async function pageOfBlobs(env: Env, afterSha: string): Promise<Candidate[]> {
  const rows = await env.DB.prepare(
    "SELECT sha256, drive_file_id, size, md5 FROM cl_blobs WHERE storage = 'drive' AND sha256 > ? ORDER BY sha256 LIMIT ?",
  )
    .bind(afterSha, PAGE_SIZE)
    .all<{ sha256: string; drive_file_id: string; size: number | string; md5: string }>();
  return rows.results.map((row) => ({
    id: row.sha256.trim(),
    driveId: row.drive_file_id.trim(),
    size: Number(row.size) || 0,
    target: { kind: 'blob' },
    md5: row.md5.trim(),
  }));
}

async function flipRow(env: Env, candidate: Candidate): Promise<boolean> {
  const result =
    candidate.target.kind === 'blob'
      ? await env.DB.prepare(
          "UPDATE cl_blobs SET storage = 'local' WHERE sha256 = ? AND storage = 'drive'",
        )
          .bind(candidate.id)
          .run()
      : await env.DB.prepare(
          "UPDATE files SET storage = 'local', drive_id = '' WHERE id = ? AND storage = 'drive'",
        )
          .bind(candidate.id)
          .run();
  return (result.meta?.changes ?? 0) > 0;
}

async function rowStillExists(env: Env, candidate: Candidate): Promise<boolean> {
  const row =
    candidate.target.kind === 'blob'
      ? await env.DB.prepare('SELECT sha256 FROM cl_blobs WHERE sha256 = ?')
          .bind(candidate.id)
          .first()
      : await env.DB.prepare('SELECT id FROM files WHERE id = ?').bind(candidate.id).first();
  return row !== null;
}

/** Memindahkan satu berkas; mengembalikan hasilnya dan byte yang dipindah. Tidak pernah melempar. */
async function migrateOne(
  env: Env,
  store: LocalFileStore,
  source: DriveSource,
  candidate: Candidate,
  apply: boolean,
): Promise<{ item: MigrateItem; bytes: number }> {
  const skip = (reason: string) => ({
    item: { id: candidate.id, outcome: 'skipped' as const, reason },
    bytes: 0,
  });
  const fail = (reason: string) => ({
    item: { id: candidate.id, outcome: 'failed' as const, reason },
    bytes: 0,
  });
  try {
    if (candidate.driveId === '') return skip('id Drive kosong');
    const folderId = await source.folderFor(candidate.target);
    if (folderId === '') return skip('folder Drive tidak dapat ditentukan');
    if (!apply) return { item: { id: candidate.id, outcome: 'moved' }, bytes: candidate.size };

    // MD5 yang diharapkan diambil SEBELUM menulis apa pun (blob: dari basis data, berkas: dari Drive).
    const expectedMd5 = (candidate.md5 ?? (await source.md5Of(folderId, candidate.driveId)) ?? '')
      .trim()
      .toLowerCase();
    let warning: string | undefined;
    if (expectedMd5 === '') {
      warning = 'MD5 Drive tidak tersedia: hanya ukuran yang diverifikasi';
    }

    // Sudah ada di lokal: dianggap selesai HANYA bila ukuran sama DAN (bila MD5 diketahui) isinya sama.
    let moved = candidate.size;
    let present = false;
    const existing = await store.get(candidate.id);
    if (existing !== null) {
      if (existing.size === candidate.size) {
        if (expectedMd5 === '') {
          await existing.body.cancel();
          present = true;
        } else {
          const hash = createHash('md5');
          for await (const chunk of existing.body as unknown as AsyncIterable<Uint8Array>) {
            hash.update(chunk);
          }
          present = hash.digest('hex') === expectedMd5;
        }
      } else await existing.body.cancel();
    }
    if (!present) {
      const download = await source.download(candidate.driveId, folderId);
      if (download === null) return skip('berkas tidak ada di Drive');
      let stored: { size: number };
      try {
        // MD5 dan ukuran diperiksa DI DALAM put, sebelum berkas diberi nama akhir: gagal = tak ada berkas tersisa.
        stored = await store.put(candidate.id, download.body, {
          size: download.size,
          ...(expectedMd5 === '' ? {} : { md5: expectedMd5 }),
        });
      } catch (error) {
        return fail(`tulis lokal gagal: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (
        candidate.target.kind === 'blob' &&
        candidate.size > 0 &&
        stored.size !== candidate.size
      ) {
        await store.delete(candidate.id);
        return fail('ukuran blob tidak sama dengan catatan');
      }
      moved = stored.size;
    }

    if (!(await flipRow(env, candidate))) {
      // Baris berubah di tengah jalan (dihapus atau sudah dipindah proses lain): salinan lokal yatim dibuang bila barisnya hilang.
      if (!(await rowStillExists(env, candidate))) await store.delete(candidate.id);
      return skip('baris sudah berubah selama dipindah');
    }
    return {
      item: { id: candidate.id, outcome: 'moved', ...(warning === undefined ? {} : { warning }) },
      bytes: moved,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Memindahkan berkas Drive ke `store`. `apply = false` = dry-run (hanya membaca basis data). Berkas dan blob diproses
 * berurutan dengan penomoran kunci (`id > ?`), jadi baris yang dilewati atau gagal tidak diperiksa dua kali dalam satu
 * putaran dan `limit` tidak macet pada baris yang sama.
 */
export async function migrateFilesToLocal(
  env: Env,
  store: LocalFileStore,
  source: DriveSource,
  options: MigrateOptions,
): Promise<MigrateReport> {
  const report: MigrateReport = {
    dryRun: !options.apply,
    moved: 0,
    skipped: 0,
    failed: 0,
    warnings: 0,
    bytes: 0,
    items: [],
  };
  let examined = 0;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const passes: Array<(cursor: string) => Promise<Candidate[]>> = [(c) => pageOfFiles(env, c)];
  if (options.includeBlobs) passes.push((c) => pageOfBlobs(env, c));
  for (const next of passes) {
    let cursor = '';
    while (examined < limit) {
      const page = await next(cursor);
      if (page.length === 0) break;
      for (const candidate of page) {
        if (examined >= limit) break;
        examined++;
        const { item, bytes } = await migrateOne(env, store, source, candidate, options.apply);
        report.items.push(item);
        report[item.outcome]++;
        if (item.warning !== undefined) report.warnings++;
        report.bytes += bytes;
      }
      cursor = (page[page.length - 1] as Candidate).id;
      if (page.length < PAGE_SIZE) break;
    }
  }
  return report;
}

export interface Args {
  apply: boolean;
  confirmDatabase: string;
  includeBlobs: boolean;
  limit?: number;
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { apply: false, confirmDatabase: '', includeBlobs: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${flag} butuh nilai`);
      return next;
    };
    if (flag === '--apply') args.apply = true;
    else if (flag === '--include-blobs') args.includeBlobs = true;
    else if (flag === '--confirm-database') args.confirmDatabase = value();
    else if (flag === '--limit') {
      const raw = value();
      const limit = Number(raw);
      if (!Number.isInteger(limit) || limit <= 0)
        throw new Error('--limit harus bilangan bulat > 0');
      args.limit = limit;
    } else throw new Error(`Argumen tak dikenal: ${flag}`);
  }
  return args;
}

export function formatReport(report: MigrateReport): string {
  const lines: string[] = [];
  for (const item of report.items) {
    if (item.outcome !== 'moved') lines.push(`${item.outcome} ${item.id}: ${item.reason ?? ''}`);
    else if (item.warning !== undefined) lines.push(`peringatan ${item.id}: ${item.warning}`);
  }
  lines.push(
    `${report.dryRun ? 'Akan dipindah' : 'Dipindah'}: ${report.moved}, dilewati: ${report.skipped}, gagal: ${report.failed}, peringatan: ${report.warnings}, total ${report.bytes} byte`,
  );
  return lines.join('\n');
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig(process.env);
  const databaseName = parseDatabaseUrl(config.databaseUrl).database;
  console.log(
    `Tujuan: ${new URL(config.databaseUrl).host}/${databaseName}; berkas lokal: folder "${config.filesDir.split('/').pop()}"`,
  );
  if (args.apply && args.confirmDatabase !== databaseName) {
    throw new Error(
      `--confirm-database "${args.confirmDatabase}" tidak sama dengan skema tujuan "${databaseName}"; dibatalkan`,
    );
  }
  const db = createDb({ url: config.databaseUrl, connectionLimit: 2 });
  try {
    const env = envFromConfig(config, db);
    const report = await migrateFilesToLocal(
      env,
      createLocalFileStore(config.filesDir),
      createDriveSource(env),
      {
        apply: args.apply,
        includeBlobs: args.includeBlobs,
        ...(args.limit === undefined ? {} : { limit: args.limit }),
      },
    );
    console.log(formatReport(report));
    if (report.dryRun) {
      console.log(
        '\nDRY-RUN selesai: tidak ada yang ditulis. Tambahkan --apply --confirm-database <nama> untuk memindahkan.',
      );
    } else {
      console.log('Berkas di Drive tidak dihapus: hapus manual setelah memverifikasi.');
    }
    return report.failed > 0 ? 1 : 0;
  } finally {
    await db.close();
  }
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
