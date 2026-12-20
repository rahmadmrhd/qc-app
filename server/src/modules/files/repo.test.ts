import { describe, expect, test } from 'bun:test';
import { newId } from '@server/core/id';
import { createTestEnv } from '@server-test/test-env';
import { type FileRecord, findActiveFile, findActiveFiles, insertFileStmt } from './repo';

const base = (over: Partial<FileRecord> = {}): FileRecord => ({
  id: newId(),
  driveId: 'drive-1',
  storage: 'drive',
  mime: 'image/png',
  size: 10,
  width: 1,
  height: 1,
  ownerType: '',
  ownerId: '',
  createdAt: '2026-01-15T03:00:00.000Z',
  createdBy: 'a@b.test',
  status: 'active',
  ...over,
});

describe('files/repo: kolom storage', () => {
  test('baris tanpa storage tersimpan dan terbaca sebagai drive', async () => {
    const env = await createTestEnv();
    const record = base();
    await insertFileStmt(env.DB, record).run();
    expect((await findActiveFile(env, record.id))?.storage).toBe('drive');
    const row = await env.DB.prepare('SELECT storage FROM files WHERE id = ?')
      .bind(record.id)
      .first<{ storage: string }>();
    expect(row?.storage).toBe('drive');
  });

  test('baris lama (disisipkan tanpa kolom storage, seperti image sebelumnya) terbaca drive', async () => {
    const env = await createTestEnv();
    const id = newId();
    await env.DB.prepare(
      `INSERT INTO files (id, drive_id, mime, size, width, height, owner_type, owner_id, created_at, created_by, status)
       VALUES (?, 'drive-lama', 'image/png', 1, 1, 1, '', '', '2026-01-15T03:00:00.000Z', 'a@b.test', 'active')`,
    )
      .bind(id)
      .run();
    expect((await findActiveFile(env, id))?.storage).toBe('drive');
  });

  test('baris lokal ber-drive_id kosong terbaca; baris drive ber-drive_id kosong tetap ditolak', async () => {
    const env = await createTestEnv();
    const local = base({ driveId: '', storage: 'local' });
    const brokenDrive = base({ driveId: '' });
    await env.DB.batch([insertFileStmt(env.DB, local), insertFileStmt(env.DB, brokenDrive)]);
    const found = await findActiveFile(env, local.id);
    expect(found?.storage).toBe('local');
    expect(found?.driveId).toBe('');
    expect(await findActiveFile(env, brokenDrive.id)).toBeNull();
    const many = await findActiveFiles(env, [local.id, brokenDrive.id]);
    expect(many.map((file) => file.storage).sort()).toEqual(['drive', 'local']);
  });
});
