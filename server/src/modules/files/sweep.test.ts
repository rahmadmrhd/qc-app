import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@server/core/id';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { insertFileStmt } from './repo';
import {
  LOCAL_ORPHAN_GRACE_MS,
  ORPHAN_OBJECT_GRACE_MS,
  SWEEP_UNATTACHED_ACTION,
  sweepOrphanDerived,
  sweepOrphanObjects,
  sweepUnattachedUploads,
  UNATTACHED_UPLOAD_MAX_AGE_MS,
} from './sweep';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
});

afterEach(() => {
  spyOn(console, 'error').mockRestore();
});

async function seedFile(ownerType: string, ageMs: number, status = 'active'): Promise<string> {
  const id = newId();
  await env.DB.batch([
    insertFileStmt(env.DB, {
      id,
      driveId: 'drive-1234567890',
      storage: 'drive',
      mime: 'image/png',
      size: 1,
      width: 1,
      height: 1,
      ownerType,
      ownerId: ownerType === '' ? '' : 'pemilik',
      createdAt: new Date(env.clock.now() - ageMs).toISOString(),
      createdBy: 'a@gmail.com',
      status: status === 'pending_delete' ? 'pending_delete' : 'active',
    }),
  ]);
  return id;
}

async function statusOf(id: string): Promise<string | undefined> {
  const row = await env.DB.prepare('SELECT status FROM files WHERE id = ?')
    .bind(id)
    .first<{ status: string }>();
  return row?.status;
}

async function audits() {
  return (
    await env.DB.prepare(
      'SELECT actor, action, target, `after` FROM audit_log WHERE action = ? ORDER BY id',
    )
      .bind(SWEEP_UNATTACHED_ACTION)
      .all<{ actor: string; action: string; target: string; after: string }>()
  ).results;
}

describe('sweepUnattachedUploads', () => {
  test('menandai unggahan yatim > 7 hari saja, dengan satu audit ringkasan', async () => {
    const old = await seedFile('', UNATTACHED_UPLOAD_MAX_AGE_MS + HOUR);
    const old2 = await seedFile('', 8 * DAY);
    const fresh = await seedFile('', 6 * DAY);
    const attached = await seedFile('item', 30 * DAY);

    expect(await sweepUnattachedUploads(env)).toBe(2);

    expect(await statusOf(old)).toBe('pending_delete');
    expect(await statusOf(old2)).toBe('pending_delete');
    expect(await statusOf(fresh)).toBe('active');
    expect(await statusOf(attached)).toBe('active');
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor).toBe('system');
    expect(JSON.parse(rows[0]?.after ?? '{}')).toEqual({ marked: 2, olderThanDays: 7 });
  });

  test('idempoten: putaran kedua tidak menandai atau mengaudit lagi', async () => {
    await seedFile('', 9 * DAY);
    expect(await sweepUnattachedUploads(env)).toBe(1);
    expect(await sweepUnattachedUploads(env)).toBe(0);
    expect(await audits()).toHaveLength(1);
  });

  test('tanpa yang perlu disapu = tanpa audit', async () => {
    await seedFile('', DAY);
    expect(await sweepUnattachedUploads(env)).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  test('serentak: tiap berkas ditandai tepat sekali', async () => {
    await seedFile('', 9 * DAY);
    await seedFile('', 10 * DAY);
    const counts = await Promise.all([
      sweepUnattachedUploads(env),
      sweepUnattachedUploads(env),
      sweepUnattachedUploads(env),
    ]);
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(2);
    const marked = (await audits()).reduce(
      (sum, row) => sum + (JSON.parse(row.after) as { marked: number }).marked,
      0,
    );
    expect(marked).toBe(2);
  });
});

describe('sweepOrphanDerived', () => {
  const root = () => env.FILES_DIR as string;

  /** Atur mtime relatif terhadap jam env (jam uji bukan jam dinding). */
  async function age(path: string, ageMs: number) {
    const at = new Date(env.clock.now() - ageMs);
    await utimes(path, at, at);
  }

  async function seedDerived(id: string, ageMs: number): Promise<string> {
    const dir = join(root(), 'derived', id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '320.webp'), 'x');
    await age(dir, ageMs);
    return dir;
  }

  test('derived tanpa baris files dan lebih tua dari 1 jam dibuang', async () => {
    const orphan = await seedDerived(newId(), LOCAL_ORPHAN_GRACE_MS + 60_000);
    expect(await sweepOrphanDerived(env)).toBe(1);
    expect(existsSync(orphan)).toBe(false);
  });

  test('derived milik berkas yang ada (apa pun statusnya) tidak dibuang', async () => {
    const active = await seedFile('item', DAY);
    const pending = await seedFile('', DAY, 'pending_delete');
    const a = await seedDerived(active, 5 * HOUR);
    const b = await seedDerived(pending, 5 * HOUR);
    expect(await sweepOrphanDerived(env)).toBe(0);
    expect(existsSync(a)).toBe(true);
    expect(existsSync(b)).toBe(true);
  });

  test('derived yatim yang baru (< 1 jam) tidak dibuang', async () => {
    const fresh = await seedDerived(newId(), 10 * 60_000);
    expect(await sweepOrphanDerived(env)).toBe(0);
    expect(existsSync(fresh)).toBe(true);
  });

  test('nama folder bukan ULID diabaikan', async () => {
    const dir = join(root(), 'derived', '..lain');
    await mkdir(dir, { recursive: true });
    const odd = join(root(), 'derived', 'bukan-ulid');
    await mkdir(odd, { recursive: true });
    await age(odd, 5 * HOUR);
    expect(await sweepOrphanDerived(env)).toBe(0);
    expect(existsSync(odd)).toBe(true);
  });

  test('.partial lama dibuang, yang baru dan bukan .partial tidak', async () => {
    const tmp = join(root(), 'tmp');
    await mkdir(tmp, { recursive: true });
    const oldPartial = join(tmp, `${newId()}.aaa.partial`);
    const newPartial = join(tmp, `${newId()}.bbb.partial`);
    const other = join(tmp, 'catatan.txt');
    for (const file of [oldPartial, newPartial, other]) await writeFile(file, 'x');
    await age(oldPartial, 2 * HOUR);
    await age(other, 2 * HOUR);
    await age(newPartial, 5 * 60_000);
    expect(await sweepOrphanDerived(env)).toBe(1);
    expect(existsSync(oldPartial)).toBe(false);
    expect(existsSync(newPartial)).toBe(true);
    expect(existsSync(other)).toBe(true);
  });

  test('tanpa FILES_DIR atau folder belum ada = tidak melakukan apa-apa dan tidak melempar', async () => {
    expect(await sweepOrphanDerived(env)).toBe(0);
    expect(await sweepOrphanDerived({ ...env, FILES_DIR: undefined })).toBe(0);
  });
});

describe('sweepOrphanObjects', () => {
  const root = () => env.FILES_DIR as string;

  async function seedObject(id: string, ageMs: number, bucket = id.slice(-2)): Promise<string> {
    const dir = join(root(), 'objects', bucket);
    await mkdir(dir, { recursive: true });
    const path = join(dir, id);
    await writeFile(path, 'x');
    const at = new Date(env.clock.now() - ageMs);
    await utimes(path, at, at);
    return path;
  }

  test('berkas asli tanpa baris files dan lebih tua dari 24 jam dibuang', async () => {
    const orphan = await seedObject(newId(), ORPHAN_OBJECT_GRACE_MS + 60_000);
    expect(await sweepOrphanObjects(env)).toBe(1);
    expect(existsSync(orphan)).toBe(false);
  });

  test('berkas dengan baris files (apa pun statusnya) dan berkas baru tidak dibuang', async () => {
    const active = await seedFile('item', DAY);
    const pending = await seedFile('', DAY, 'pending_delete');
    const a = await seedObject(active, 5 * DAY);
    const b = await seedObject(pending, 5 * DAY);
    const fresh = await seedObject(newId(), 2 * HOUR);
    expect(await sweepOrphanObjects(env)).toBe(0);
    for (const path of [a, b, fresh]) expect(existsSync(path)).toBe(true);
  });

  test('nama bukan ULID atau folder bucket tak sesuai id diabaikan', async () => {
    const odd = join(root(), 'objects', 'zz', 'catatan.txt');
    await mkdir(join(root(), 'objects', 'zz'), { recursive: true });
    await writeFile(odd, 'x');
    const at = new Date(env.clock.now() - 5 * DAY);
    await utimes(odd, at, at);
    const id = newId();
    const wrongBucket = await seedObject(id, 5 * DAY, id.slice(-2) === '00' ? '01' : '00');
    expect(await sweepOrphanObjects(env)).toBe(0);
    expect(existsSync(odd)).toBe(true);
    expect(existsSync(wrongBucket)).toBe(true);
  });

  test('tanpa FILES_DIR atau folder belum ada = tidak melakukan apa-apa dan tidak melempar', async () => {
    expect(await sweepOrphanObjects(env)).toBe(0);
    expect(await sweepOrphanObjects({ ...env, FILES_DIR: undefined })).toBe(0);
  });
});
