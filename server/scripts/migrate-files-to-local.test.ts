import { beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { createLocalFileStore } from '@server/core/file-store';
import { newId } from '@server/core/id';
import { insertFileStmt } from '@server/modules/files/repo';
import { ensureDriveFolder } from '@server/modules/files/service';
import { ensureQcFormsFolder } from '@server/modules/serial/qc-pdf/store';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import {
  createDriveSource,
  type DriveSource,
  formatReport,
  migrateFilesToLocal,
  parseArgs,
} from './migrate-files-to-local';

let env: TestEnv;
let store: ReturnType<typeof createLocalFileStore>;

beforeEach(async () => {
  env = await createTestEnv();
  store = createLocalFileStore(env.FILES_DIR as string);
});

const text = (value: string) => new TextEncoder().encode(value);

/** Berkas di Drive + barisnya di `files` (storage drive). */
async function seedDriveFile(
  content: string,
  options: {
    ownerType?: string;
    status?: 'active' | 'pending_delete';
    folder?: 'files' | 'qc';
  } = {},
): Promise<{ id: string; driveId: string }> {
  const folderId =
    options.folder === 'qc' ? await ensureQcFormsFolder(env) : await ensureDriveFolder(env);
  const bytes = text(content);
  const uploaded = await env.BRIDGE.uploadFile(folderId, `${newId()}.bin`, 'image/png', bytes);
  const id = newId();
  await env.DB.batch([
    insertFileStmt(env.DB, {
      id,
      driveId: uploaded.id,
      mime: 'image/png',
      size: bytes.length,
      width: 1,
      height: 1,
      ownerType: options.ownerType ?? 'item',
      ownerId: 'pemilik',
      createdAt: new Date(env.clock.now()).toISOString(),
      createdBy: 'a@gmail.com',
      status: options.status ?? 'active',
      storage: 'drive',
    }),
  ]);
  return { id, driveId: uploaded.id };
}

async function rowOf(id: string) {
  return env.DB.prepare('SELECT drive_id, storage, status FROM files WHERE id = ?')
    .bind(id)
    .first<{ drive_id: string; storage: string; status: string }>();
}

async function localText(id: string): Promise<string | null> {
  const read = await store.get(id);
  return read === null ? null : await new Response(read.body).text();
}

const run = (
  apply: boolean,
  options: { limit?: number; includeBlobs?: boolean; source?: DriveSource } = {},
) =>
  migrateFilesToLocal(env, store, options.source ?? createDriveSource(env), {
    apply,
    includeBlobs: options.includeBlobs ?? false,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  });

describe('migrateFilesToLocal: berkas', () => {
  test('dry-run tidak menulis apa pun dan tidak mengunduh dari Drive', async () => {
    const file = await seedDriveFile('isi-berkas');
    const downloads: string[] = [];
    const source = createDriveSource(env);
    const report = await run(false, {
      source: {
        ...source,
        download: async (...args) => {
          downloads.push(args[0]);
          return source.download(...args);
        },
      },
    });
    expect(report).toMatchObject({ dryRun: true, moved: 1, skipped: 0, failed: 0, bytes: 10 });
    expect(downloads).toEqual([]);
    expect(await localText(file.id)).toBeNull();
    expect(await rowOf(file.id)).toMatchObject({ storage: 'drive', drive_id: file.driveId });
  });

  test('apply memindahkan: isi lokal sama, baris lokal tanpa drive_id, berkas Drive tetap ada', async () => {
    const file = await seedDriveFile('isi-berkas');
    const report = await run(true);
    expect(report).toMatchObject({ dryRun: false, moved: 1, skipped: 0, failed: 0, bytes: 10 });
    expect(await localText(file.id)).toBe('isi-berkas');
    expect(await rowOf(file.id)).toMatchObject({ storage: 'local', drive_id: '' });
    expect(env.BRIDGE.state.files.has(file.driveId)).toBe(true);
  });

  test('dapat diulang: putaran kedua tidak memindahkan apa pun', async () => {
    await seedDriveFile('satu');
    await seedDriveFile('dua');
    expect((await run(true)).moved).toBe(2);
    expect(await run(true)).toMatchObject({ moved: 0, skipped: 0, failed: 0 });
  });

  test('berkas lokal yang sudah ada dengan ukuran sama dianggap selesai tanpa mengunduh', async () => {
    const file = await seedDriveFile('abcdef');
    await store.put(file.id, text('abcdef'));
    const source = createDriveSource(env);
    const report = await run(true, {
      source: {
        ...source,
        download: async () => {
          throw new Error('tidak boleh mengunduh');
        },
      },
    });
    expect(report).toMatchObject({ moved: 1, failed: 0 });
    expect(await rowOf(file.id)).toMatchObject({ storage: 'local', drive_id: '' });
  });

  test('berkas lokal berukuran beda ditimpa dari Drive', async () => {
    const file = await seedDriveFile('benar-benar');
    await store.put(file.id, text('rusak'));
    expect((await run(true)).moved).toBe(1);
    expect(await localText(file.id)).toBe('benar-benar');
  });

  test('PDF Form QC dibaca dari folder qc-forms, bukan folder lampiran', async () => {
    const qc = await seedDriveFile('%PDF-1', { ownerType: 'serialqc', folder: 'qc' });
    expect((await run(true)).moved).toBe(1);
    expect(await localText(qc.id)).toBe('%PDF-1');
  });

  test('folder Drive tidak dapat ditentukan = dilewati dengan alasan, bukan gagal', async () => {
    const file = await seedDriveFile('x');
    const source = createDriveSource(env);
    const report = await run(true, { source: { ...source, folderFor: async () => '' } });
    expect(report).toMatchObject({ moved: 0, skipped: 1, failed: 0 });
    expect(report.items[0]?.reason).toContain('folder Drive');
    expect(await rowOf(file.id)).toMatchObject({ storage: 'drive' });
  });

  test('berkas tak ada di Drive = dilewati', async () => {
    const file = await seedDriveFile('x');
    env.BRIDGE.state.files.delete(file.driveId);
    const report = await run(true);
    expect(report).toMatchObject({ moved: 0, skipped: 1, failed: 0 });
    expect(await localText(file.id)).toBeNull();
  });

  test('MD5 tidak cocok = gagal, salinan lokal dibuang, baris tidak berubah', async () => {
    const file = await seedDriveFile('isi');
    const source = createDriveSource(env);
    const report = await run(true, {
      source: { ...source, md5Of: async () => createHash('md5').update('lain').digest('hex') },
    });
    expect(report).toMatchObject({ moved: 0, failed: 1 });
    expect(await localText(file.id)).toBeNull();
    expect(await rowOf(file.id)).toMatchObject({ storage: 'drive', drive_id: file.driveId });
  });

  test('MD5 salah lalu dijalankan ulang dengan MD5 benar: berhasil, tanpa sisa berkas rusak', async () => {
    const file = await seedDriveFile('isi-benar');
    const source = createDriveSource(env);
    const bad = await run(true, {
      source: { ...source, md5Of: async () => createHash('md5').update('lain').digest('hex') },
    });
    expect(bad).toMatchObject({ moved: 0, failed: 1 });
    expect(await localText(file.id)).toBeNull();
    const again = await run(true);
    expect(again).toMatchObject({ moved: 1, failed: 0, warnings: 0 });
    expect(await localText(file.id)).toBe('isi-benar');
  });

  test('berkas lokal berukuran sama tetapi isi beda tidak dianggap selesai (MD5 dibandingkan)', async () => {
    const file = await seedDriveFile('abcdef');
    await store.put(file.id, text('ghijkl'));
    const report = await run(true);
    expect(report).toMatchObject({ moved: 1, failed: 0 });
    expect(await localText(file.id)).toBe('abcdef');
  });

  test('berkas lokal berisi sama dianggap selesai tanpa mengunduh ulang', async () => {
    const file = await seedDriveFile('abcdef');
    await store.put(file.id, text('abcdef'));
    const source = createDriveSource(env);
    let downloads = 0;
    const report = await run(true, {
      source: {
        ...source,
        download: async (...args) => {
          downloads++;
          return source.download(...args);
        },
      },
    });
    expect(report.moved).toBe(1);
    expect(downloads).toBe(0);
  });

  test('Drive tidak memberi MD5 = tetap pindah tetapi dilaporkan sebagai peringatan', async () => {
    const file = await seedDriveFile('isi');
    const source = createDriveSource(env);
    const report = await run(true, { source: { ...source, md5Of: async () => undefined } });
    expect(report).toMatchObject({ moved: 1, failed: 0, warnings: 1 });
    expect(formatReport(report)).toContain(`peringatan ${file.id}`);
  });

  test('ukuran dari Drive tidak sama dengan byte yang tertulis = gagal', async () => {
    const file = await seedDriveFile('isi-lengkap');
    const source = createDriveSource(env);
    const report = await run(true, {
      source: {
        ...source,
        download: async (...args) => {
          const read = await source.download(...args);
          return read === null ? null : { ...read, size: read.size + 5 };
        },
      },
    });
    expect(report).toMatchObject({ moved: 0, failed: 1 });
    expect(await localText(file.id)).toBeNull();
    expect(await rowOf(file.id)).toMatchObject({ storage: 'drive' });
  });

  test('berkas pending_delete dan yang sudah lokal tidak disentuh', async () => {
    const pending = await seedDriveFile('x', { status: 'pending_delete' });
    const done = await seedDriveFile('y');
    await env.DB.prepare("UPDATE files SET storage = 'local', drive_id = '' WHERE id = ?")
      .bind(done.id)
      .run();
    expect(await run(true)).toMatchObject({ moved: 0, skipped: 0, failed: 0, items: [] });
    expect(await rowOf(pending.id)).toMatchObject({ storage: 'drive' });
  });

  test('baris dihapus selagi dipindah = dilewati dan salinan lokal yatim dibuang', async () => {
    const file = await seedDriveFile('x');
    const source = createDriveSource(env);
    const report = await run(true, {
      source: {
        ...source,
        download: async (...args) => {
          const read = await source.download(...args);
          await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(file.id).run();
          return read;
        },
      },
    });
    expect(report).toMatchObject({ moved: 0, skipped: 1, failed: 0 });
    expect(await localText(file.id)).toBeNull();
  });

  test('--limit membatasi jumlah baris yang diperiksa', async () => {
    for (const name of ['a', 'b', 'c']) await seedDriveFile(name);
    expect(await run(true, { limit: 2 })).toMatchObject({ moved: 2 });
    expect(await run(true)).toMatchObject({ moved: 1 });
  });

  test('lebih dari satu halaman (100) tetap terpindah semua', async () => {
    for (let i = 0; i < 103; i++) await seedDriveFile(`n${i}`);
    expect(await run(true)).toMatchObject({ moved: 103, failed: 0 });
  });
});

describe('migrateFilesToLocal: blob Country Lock', () => {
  async function seedBlob(content: string): Promise<{ sha: string; driveId: string; md5: string }> {
    const bytes = text(content);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const md5 = createHash('md5').update(bytes).digest('hex');
    const folderId = await env.BRIDGE.createFolder('QC App Country Lock');
    await env.DB.prepare("INSERT INTO settings (`key`, value) VALUES ('COUNTRYLOCK_FOLDER_ID', ?)")
      .bind(folderId)
      .run();
    const uploaded = await env.BRIDGE.uploadFile(folderId, sha, 'application/octet-stream', bytes);
    await env.DB.prepare(
      "INSERT INTO cl_blobs (sha256, size, drive_file_id, md5, created_at, storage) VALUES (?, ?, ?, ?, ?, 'drive')",
    )
      .bind(sha, bytes.length, uploaded.id, md5, new Date(env.clock.now()).toISOString())
      .run();
    return { sha, driveId: uploaded.id, md5 };
  }

  test('tanpa --include-blobs blob tidak disentuh', async () => {
    const blob = await seedBlob('biner');
    expect(await run(true)).toMatchObject({ moved: 0 });
    expect(await store.get(blob.sha)).toBeNull();
  });

  test('--include-blobs: isi diverifikasi sha256, baris lokal, drive_file_id dibiarkan', async () => {
    const blob = await seedBlob('biner-bundel');
    expect(await run(true, { includeBlobs: true })).toMatchObject({ moved: 1, failed: 0 });
    expect(await localText(blob.sha)).toBe('biner-bundel');
    const row = await env.DB.prepare('SELECT storage, drive_file_id FROM cl_blobs WHERE sha256 = ?')
      .bind(blob.sha)
      .first<{ storage: string; drive_file_id: string }>();
    expect(row).toEqual({ storage: 'local', drive_file_id: blob.driveId });
    expect(await run(true, { includeBlobs: true })).toMatchObject({ moved: 0 });
  });

  test('isi Drive tidak cocok dengan sha256 = gagal tanpa berkas lokal', async () => {
    const blob = await seedBlob('asli');
    const file = env.BRIDGE.state.files.get(blob.driveId);
    if (file) file.base64 = Buffer.from('palsu!').toString('base64');
    const report = await run(true, { includeBlobs: true });
    expect(report).toMatchObject({ moved: 0, failed: 1 });
    expect(await store.get(blob.sha)).toBeNull();
    const row = await env.DB.prepare('SELECT storage FROM cl_blobs WHERE sha256 = ?')
      .bind(blob.sha)
      .first<{ storage: string }>();
    expect(row?.storage).toBe('drive');
  });
});

describe('antarmuka CLI', () => {
  test('parseArgs', () => {
    expect(parseArgs([])).toEqual({ apply: false, confirmDatabase: '', includeBlobs: false });
    expect(
      parseArgs(['--apply', '--confirm-database', 'qc', '--limit', '5', '--include-blobs']),
    ).toEqual({ apply: true, confirmDatabase: 'qc', includeBlobs: true, limit: 5 });
    expect(() => parseArgs(['--limit', '0'])).toThrow();
    expect(() => parseArgs(['--confirm-database'])).toThrow();
    expect(() => parseArgs(['--hapus'])).toThrow('Argumen tak dikenal');
  });

  test('formatReport memuat alasan dan ringkasan', () => {
    const text = formatReport({
      dryRun: false,
      moved: 1,
      skipped: 1,
      failed: 1,
      warnings: 0,
      bytes: 7,
      items: [
        { id: 'a', outcome: 'moved' },
        { id: 'b', outcome: 'skipped', reason: 'folder' },
        { id: 'c', outcome: 'failed', reason: 'md5' },
      ],
    });
    expect(text).toContain('skipped b: folder');
    expect(text).toContain('failed c: md5');
    expect(text).toContain('Dipindah: 1, dilewati: 1, gagal: 1, peringatan: 0, total 7 byte');
  });
});
