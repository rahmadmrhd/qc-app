// Uji tulis FILES_DIR saat start (A5): gagal = fatal bila penyimpanan lokal dipakai, peringatan bila drive.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTempDirSync } from '@server-test/safe-rm';
import { checkFilesDir } from './boot';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-filesdir-'));
});
afterEach(() => removeTempDirSync(dir));

describe('checkFilesDir', () => {
  test('folder dapat ditulis: ok, tanpa sisa berkas uji', async () => {
    const result = await checkFilesDir({ filesDir: dir, filesStorageDefault: 'local' });
    expect(result).toEqual({ ok: true, fatal: true });
  });

  test('folder belum ada dibuat otomatis', async () => {
    const result = await checkFilesDir({
      filesDir: join(dir, 'baru', 'files'),
      filesStorageDefault: 'drive',
    });
    expect(result).toEqual({ ok: true, fatal: false });
  });

  test('tidak dapat ditulis + local = fatal dengan pesan Indonesia tanpa detail pustaka', async () => {
    const blocker = join(dir, 'berkas');
    writeFileSync(blocker, 'x'); // jalur induk berupa berkas: mkdir gagal (ENOTDIR/EEXIST) walau dijalankan sebagai root
    const result = await checkFilesDir({
      filesDir: join(blocker, 'files'),
      filesStorageDefault: 'local',
    });
    expect(result.ok).toBe(false);
    expect(result.fatal).toBe(true);
    expect(result.error).toContain('FILES_DIR');
    expect(result.error).toContain('tidak dapat ditulis');
  });

  test('tidak dapat ditulis + drive = tidak fatal (hanya peringatan)', async () => {
    const blocker = join(dir, 'berkas');
    writeFileSync(blocker, 'x');
    const result = await checkFilesDir({
      filesDir: join(blocker, 'files'),
      filesStorageDefault: 'drive',
    });
    expect(result).toMatchObject({ ok: false, fatal: false });
  });
});
