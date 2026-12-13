import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { DbError } from '@server/core/db';
import { baseIndexName } from '@server/core/index-names';
import { seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { backfillSerialNumbers, ensureSerialNumbersIndex } from './numbers';
import { loadSerialRowByNumber } from './repo';

setDefaultTimeout(60_000);

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  await seedSerialWorld(env);
});

// Skema tes dipakai bersama seluruh berkas di satu proses: apa pun yang dilakukan tes pada indeks dipulihkan.
afterEach(async () => {
  await env.DB.prepare('DELETE FROM serial_numbers').run();
  await ensureSerialNumbersIndex(env.DB);
});

const hasIndex = () =>
  env.DB.prepare(
    "SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'serial_numbers' AND index_name = 'serial_numbers_live'",
  )
    .first<{ n: number | string }>()
    .then((r) => Number(r?.n) > 0);

const numbersOf = (serialId: string) =>
  env.DB.prepare(
    'SELECT slot, serial, deleted_at FROM serial_numbers WHERE serial_id = ? ORDER BY slot',
  )
    .bind(serialId)
    .all<{ slot: number; serial: string; deleted_at: string }>()
    .then((r) => r.results.map((n) => ({ ...n, slot: Number(n.slot) })));

/** Sisipkan serial TANPA baris `serial_numbers` (seperti image lama). */
const rawSerial = (id: string, serial: string, deletedAt = '') =>
  env.DB.prepare(
    "INSERT INTO serials (id, client_id, bu_id, serial, item_id, created_at, updated_at, deleted_at, deleted_by) VALUES (?, ?, 'bu-a', ?, 'i-a1', '2026-11-12T00:00:00.000Z', '2026-11-12T00:00:00.000Z', ?, ?)",
  )
    .bind(id, `c-${id}`, serial, deletedAt, deletedAt ? 'seed@gmail.com' : '')
    .run();

describe('backfillSerialNumbers', () => {
  test('mengisi slot 1 untuk catatan lama (juga yang terhapus), idempoten, tanpa mengubah updated_at', async () => {
    await rawSerial('old1', 'OLD1');
    await rawSerial('old2', 'OLD2', '2026-11-13T00:00:00.000Z');
    expect(await backfillSerialNumbers(env.DB)).toBe(2);
    expect(await numbersOf('old1')).toEqual([{ slot: 1, serial: 'OLD1', deleted_at: '' }]);
    expect(await numbersOf('old2')).toEqual([
      { slot: 1, serial: 'OLD2', deleted_at: '2026-11-13T00:00:00.000Z' },
    ]);
    expect(await backfillSerialNumbers(env.DB)).toBe(0);
    const row = await env.DB.prepare("SELECT updated_at FROM serials WHERE id = 'old1'").first<{
      updated_at: string;
    }>();
    expect(row?.updated_at).toBe('2026-11-12T00:00:00.000Z');
  });

  test('tidak menimpa slot 1 yang sudah ada dan tidak menyentuh slot 2', async () => {
    await seedSerial(env, { id: 'p1', serial: 'AAA', serial2: 'BBB' });
    expect(await backfillSerialNumbers(env.DB)).toBe(0);
    expect(await numbersOf('p1')).toEqual([
      { slot: 1, serial: 'AAA', deleted_at: '' },
      { slot: 2, serial: 'BBB', deleted_at: '' },
    ]);
  });
});

describe('backfillSerialNumbers: menyelaraskan sisa image lama', () => {
  test('slot 1 mengikuti serials.serial dan status terhapus; slot 2 mengikuti terhapusnya induk; idempoten', async () => {
    await seedSerial(env, { id: 'p1', serial: 'AAA', serial2: 'BBB' });
    await seedSerial(env, { id: 'p2', serial: 'CCC', serial2: 'DDD' });
    // Image lama mengubah serial dan menghapus unit tanpa menyentuh serial_numbers.
    await env.DB.prepare("UPDATE serials SET serial = 'AAA2' WHERE id = 'p1'").run();
    await env.DB.prepare(
      "UPDATE serials SET deleted_at = '2026-11-13T00:00:00.000Z', deleted_by = 'x@gmail.com' WHERE id = 'p2'",
    ).run();
    expect(await loadSerialRowByNumber(env.DB, 'AAA2')).toBeNull();
    expect(await backfillSerialNumbers(env.DB)).toBe(3);
    expect(await numbersOf('p1')).toEqual([
      { slot: 1, serial: 'AAA2', deleted_at: '' },
      { slot: 2, serial: 'BBB', deleted_at: '' },
    ]);
    expect(await numbersOf('p2')).toEqual([
      { slot: 1, serial: 'CCC', deleted_at: '2026-11-13T00:00:00.000Z' },
      { slot: 2, serial: 'DDD', deleted_at: '2026-11-13T00:00:00.000Z' },
    ]);
    expect((await loadSerialRowByNumber(env.DB, 'AAA2'))?.id.trim()).toBe('p1');
    expect(await loadSerialRowByNumber(env.DB, 'DDD')).toBeNull();
    expect(await backfillSerialNumbers(env.DB)).toBe(0);
  });
});

describe('ensureSerialNumbersIndex', () => {
  test('idempoten: indeks sudah ada = exists', async () => {
    expect(await hasIndex()).toBe(true);
    expect(await ensureSerialNumbersIndex(env.DB)).toBe('exists');
  });

  test('indeks belum ada dan tak ada ganda = created; menolak nomor hidup ganda lintas slot', async () => {
    await env.DB.prepare('DROP INDEX serial_numbers_live ON serial_numbers').run();
    await seedSerial(env, { id: 'p1', serial: 'AAA', serial2: 'BBB' });
    expect(await ensureSerialNumbersIndex(env.DB)).toBe('created');
    let caught: unknown;
    try {
      await env.DB.prepare('INSERT INTO serial_numbers (serial_id, slot, serial) VALUES (?, 1, ?)')
        .bind('p2', 'BBB')
        .run();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DbError);
    expect(baseIndexName((caught as DbError).key ?? '')).toBe('serial_numbers');
  });

  test('ada nomor ganda = duplicates, indeks tidak dibuat dan tidak melempar', async () => {
    await env.DB.prepare('DROP INDEX serial_numbers_live ON serial_numbers').run();
    await seedSerial(env, { id: 'p1', serial: 'AAA' });
    await env.DB.prepare('INSERT INTO serial_numbers (serial_id, slot, serial) VALUES (?, 2, ?)')
      .bind('p9', 'AAA')
      .run();
    expect(await ensureSerialNumbersIndex(env.DB)).toBe('duplicates');
    expect(await hasIndex()).toBe(false);
    await env.DB.prepare("DELETE FROM serial_numbers WHERE serial_id = 'p9'").run();
  });
});

describe('loadSerialRowByNumber', () => {
  test('menemukan unit lewat nomor ke-1 maupun ke-2, memuat serial2, hanya yang hidup', async () => {
    await seedSerial(env, { id: 'p1', serial: 'AAA', serial2: 'BBB' });
    const viaFirst = await loadSerialRowByNumber(env.DB, 'AAA');
    const viaSecond = await loadSerialRowByNumber(env.DB, 'BBB');
    expect(viaFirst?.id.trim()).toBe('p1');
    expect(viaSecond?.id.trim()).toBe('p1');
    expect(viaSecond?.serial).toBe('AAA');
    expect(viaSecond?.serial2).toBe('BBB');
    expect(await loadSerialRowByNumber(env.DB, 'CCC')).toBeNull();
    await env.DB.prepare(
      "UPDATE serial_numbers SET deleted_at = '2026-11-13T00:00:00.000Z' WHERE serial_id = 'p1'",
    ).run();
    expect(await loadSerialRowByNumber(env.DB, 'BBB')).toBeNull();
  });
});
