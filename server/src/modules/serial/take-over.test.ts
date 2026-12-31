// Mencatat lagi serial terhapus dan serial di BU lain (spek 2027-01-01 §2-3).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedUser } from '@server-test/access-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

const BOTH = SERIAL_USERS.both;
const DELETED_AT = '2026-11-12T01:00:00.000Z';
const NOT_FOUND = 'Serial Number tidak ditemukan';

let env: TestEnv;
let counter = 0;
const cid = () => `cid${String(++counter).padStart(8, '0')}-0000-4000-8000-000000000000`;
const call = async (email: string, id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;
const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  clientId: cid(),
  serial: 'AB12',
  itemId: 'i-a2',
  buId: 'bu-a',
  testDate: '2026-11-13',
  locationId: 'loc-sby',
  sample: false,
  note: '',
  stickers: [],
  ...over,
});
const save = async (rows: Record<string, unknown>[], mode?: string): Promise<Json[]> => {
  const out = await call(BOTH, 'serials.saveBatch', { rows, ...(mode ? { mode } : {}) });
  expect(out.ok).toBe(true);
  return out.data.results;
};
const one = async (over: Record<string, unknown> = {}, mode?: string): Promise<Json> =>
  (await save([row(over)], mode))[0];
const all = async (sql: string, ...binds: unknown[]): Promise<Json[]> =>
  (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
const serialOf = async (id: string): Promise<Json> =>
  (
    await all(
      'SELECT bu_id, status, custody, open_case_id, note, deleted_at FROM serials WHERE id = ?',
      id,
    )
  )[0];
const eventsOf = async (id: string): Promise<Json[]> =>
  (await all('SELECT type, data_json FROM serial_events WHERE serial_id = ? ORDER BY seq', id)).map(
    (e) => ({ type: e.type, data: JSON.parse(e.data_json) }),
  );
const liveSerials = async (): Promise<number> =>
  Number((await all("SELECT COUNT(*) AS n FROM serials WHERE deleted_at = ''"))[0].n);
const historyOf = async (id: string): Promise<[string, boolean][]> =>
  (
    await all(
      'SELECT bu_id, left_at FROM serial_business_units WHERE serial_id = ? ORDER BY bu_id',
      id,
    )
  ).map((r) => [r.bu_id, r.left_at === '']);
const stockOf = async (): Promise<number> =>
  Number(
    (
      await all("SELECT qty FROM sticker_stock WHERE sticker_id = 's1' AND location_id = 'loc-sby'")
    )[0].qty,
  );

async function seedDeleted(
  id: string,
  over: Partial<Parameters<typeof seedSerial>[1]> = {},
  deletedAt = DELETED_AT,
): Promise<void> {
  await seedSerial(env, { id, serial: 'AB12', itemId: 'i-a2', note: 'catatan lama', ...over });
  await env.DB.prepare('UPDATE serials SET deleted_at = ?, deleted_by = ? WHERE id = ?')
    .bind(deletedAt, BOTH, id)
    .run();
  await env.DB.prepare(
    'UPDATE serial_numbers SET deleted_at = ?, deleted_by = ? WHERE serial_id = ?',
  )
    .bind(deletedAt, BOTH, id)
    .run();
}
const seedCase = (serialId: string, closedOn: string) =>
  env.DB.prepare(
    "INSERT INTO serial_cases (id, number, serial_id, bu_id, opened_on, closed_on, created_at, created_by, updated_at, updated_by) VALUES ('c1', 'LP/A/2611-0001', ?, 'bu-a', '2026-11-12', ?, 't', 'x', 't', 'x')",
  )
    .bind(serialId, closedOn)
    .run();

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
  await env.DB.prepare(
    "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, '')",
  ).run();
});

describe('serial terhapus', () => {
  test.each(['new', 'recheck'])('dicatat lagi (%s): id sama, riwayat utuh, hidup', async (mode) => {
    await seedDeleted('sn1');
    await env.DB.prepare(
      "INSERT INTO serial_events (id, serial_id, case_id, seq, type, occurred_on, created_at, actor_id, actor_name, actor_team, message, changes_json, data_json) VALUES ('e1', 'sn1', '', 1, 'recorded', '2026-11-12', 't', 'u', 'U', 'qc', '', '[]', '{}')",
    ).run();
    expect(await one({}, mode)).toMatchObject({ result: 'rechecked', id: 'sn1' });
    expect(await serialOf('sn1')).toMatchObject({ deleted_at: '', note: 'catatan lama' });
    const events = await eventsOf('sn1');
    expect(events.map((e) => e.type)).toEqual(['recorded', 'recheck']);
    expect(events[1]?.data.restored).toEqual({ deletedAt: DELETED_AT });
    expect(events[1]?.data.asNew).toBe(mode === 'new' ? true : undefined);
    expect(
      await all("SELECT serial FROM serial_numbers WHERE serial_id = 'sn1' AND deleted_at = ''"),
    ).toEqual([{ serial: 'AB12' }]);
  });

  test.each(['broken', 'reported'])(
    'terhapus saat %s tanpa laporan terbuka: kembali good dan qc',
    async (status) => {
      await seedDeleted('sn1', { status, custody: 'service' });
      await env.DB.prepare("UPDATE serials SET open_case_id = 'c1' WHERE id = 'sn1'").run();
      await seedCase('sn1', '2026-11-12');
      expect(await one()).toMatchObject({ result: 'rechecked', id: 'sn1' });
      expect(await serialOf('sn1')).toMatchObject({
        status: 'good',
        custody: 'qc',
        open_case_id: '',
      });
    },
  );

  test('terhapus dengan laporan terbuka: ditolak, tak ada yang berubah', async () => {
    await seedDeleted('sn1', { status: 'reported' });
    await seedCase('sn1', '');
    expect(await one()).toMatchObject({ result: 'invalid' });
    expect(await serialOf('sn1')).toMatchObject({ deleted_at: DELETED_AT, status: 'reported' });
    expect(await eventsOf('sn1')).toEqual([]);
    expect(await liveSerials()).toBe(0);
  });

  test('dua catatan terhapus: yang terakhir dihapus yang hidup', async () => {
    await seedDeleted('sn-lama', {}, '2026-11-12T00:30:00.000Z');
    await seedDeleted('sn-baru', { clientId: 'c-baru' });
    expect(await one()).toMatchObject({ result: 'rechecked', id: 'sn-baru' });
    expect(await liveSerials()).toBe(1);
  });

  test('unit dua nomor: cocok = hidup; SN 2 beda = catatan baru; SN 2 dipakai unit lain = duplicate', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a2'").run();
    await seedDeleted('sn1', { serial2: 'CD34' });
    expect(await one({ serial2: 'EF56' })).toMatchObject({ result: 'created' });
    expect(await serialOf('sn1')).toMatchObject({ deleted_at: DELETED_AT });

    await seedDeleted('sn2', { serial: 'GH78', serial2: 'IJ90' });
    expect(await one({ serial: 'GH78', serial2: 'IJ90' })).toMatchObject({
      result: 'rechecked',
      id: 'sn2',
    });
    expect(
      await all(
        "SELECT slot, serial FROM serial_numbers WHERE serial_id = 'sn2' AND deleted_at = '' ORDER BY slot",
      ),
    ).toEqual([
      { slot: 1, serial: 'GH78' },
      { slot: 2, serial: 'IJ90' },
    ]);

    await seedDeleted('sn3', { serial: 'KL12', serial2: 'MN34' });
    await seedSerial(env, { id: 'pakai', serial: 'MN34', itemId: 'i-a2' });
    expect(await one({ serial: 'KL12', serial2: 'MN34' })).toMatchObject({ result: 'duplicate' });
    expect(await serialOf('sn3')).toMatchObject({ deleted_at: DELETED_AT });
  });

  test('dua kiriman serentak menghidupkan: satu catatan hidup, tanpa ganda', async () => {
    await seedDeleted('sn1');
    const stickers = [{ stickerId: 's1', qty: 1 }];
    const results = await Promise.all([one({ stickers }, 'new'), one({ stickers }, 'new')]);
    expect(results.map((r) => r.result).sort()).toEqual(['duplicate', 'rechecked']);
    expect(await liveSerials()).toBe(1);
    expect((await eventsOf('sn1')).length).toBe(1);
    expect(await stockOf()).toBe(9);
    expect(await historyOf('sn1')).toEqual([['bu-a', true]]);
  });

  test('replay clientId (catat maupun cek ulang) sesudah dihapus: tetap terhapus', async () => {
    const created = row({ serial: 'BARU-1' });
    const [made] = await save([created]);
    await seedSerial(env, { id: 'sn1', serial: 'AB12', itemId: 'i-a2' });
    const checked = row();
    await save([checked]);
    for (const id of [made.id, 'sn1']) {
      expect((await call(BOTH, 'serials.remove', { id })).ok).toBe(true);
    }
    for (const input of [created, checked]) {
      for (const mode of [undefined, 'new']) {
        expect((await save([input], mode))[0]).toMatchObject({
          result: 'invalid',
          message: NOT_FOUND,
        });
      }
    }
    expect(await liveSerials()).toBe(0);
  });
});

describe('BU lain', () => {
  beforeEach(async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12', itemId: 'i-a2' });
  });

  test('Catat Baru: BU beda = pindah; BU sama = duplicate', async () => {
    expect(await one({}, 'new')).toMatchObject({ result: 'duplicate' });
    expect(await one({ buId: 'bu-b' }, 'new')).toMatchObject({ result: 'rechecked', id: 'sn1' });
    expect((await serialOf('sn1')).bu_id).toBe('bu-b');
    expect((await eventsOf('sn1'))[0]?.data.asNew).toBe(true);
  });

  test('satu kiriman Catat Baru memuat serial sama di dua BU: hanya baris pertama', async () => {
    const stickers = [{ stickerId: 's1', qty: 1 }];
    const results = await save(
      [row({ buId: 'bu-b', stickers }), row({ buId: 'bu-a', stickers })],
      'new',
    );
    expect(results.map((r) => r.result)).toEqual(['rechecked', 'duplicate']);
    expect((await serialOf('sn1')).bu_id).toBe('bu-b');
    expect(await stockOf()).toBe(9);
  });

  test('A ke B ke A: bu_id A, left_at A kosong, left_at B terisi, dua kejadian ber-data.bu', async () => {
    await one({ buId: 'bu-b' });
    await one({ buId: 'bu-a' });
    expect((await serialOf('sn1')).bu_id).toBe('bu-a');
    expect(await historyOf('sn1')).toEqual([
      ['bu-a', true],
      ['bu-b', false],
    ]);
    expect((await eventsOf('sn1')).filter((e) => e.data.bu).length).toBe(2);
  });

  test('Rusak di A: di A ditolak, dicatat di B menjadi good', async () => {
    await env.DB.prepare("UPDATE serials SET status = 'broken' WHERE id = 'sn1'").run();
    expect(await one()).toMatchObject({ result: 'invalid' });
    expect(await one({ buId: 'bu-b' })).toMatchObject({ result: 'rechecked' });
    expect(await serialOf('sn1')).toMatchObject({ bu_id: 'bu-b', status: 'good', custody: 'qc' });
  });

  test.each(['new', 'recheck'])('laporan aktif: ditolak (%s)', async (mode) => {
    await env.DB.prepare(
      "UPDATE serials SET status = 'reported', open_case_id = 'c1' WHERE id = 'sn1'",
    ).run();
    expect(await one({ buId: 'bu-b' }, mode)).toMatchObject({ result: 'invalid' });
    expect((await serialOf('sn1')).bu_id).toBe('bu-a');
  });

  test('dua BU mencatat serentak: tepat satu BU sekarang dan dua kejadian', async () => {
    await seedUser(env, {
      id: 'u-b-only',
      email: 'hanya-b@gmail.com',
      buAssignments: [{ buId: 'bu-b', roleIds: ['r-edit'] }],
    });
    const stickers = [{ stickerId: 's1', qty: 1 }];
    const results = await Promise.all([
      one({ buId: 'bu-b', stickers }),
      one({ buId: 'bu-a', stickers }),
    ]);
    expect(results.map((r) => r.result)).toEqual(['rechecked', 'rechecked']);
    expect((await historyOf('sn1')).filter(([, current]) => current).length).toBe(1);
    expect((await eventsOf('sn1')).length).toBe(2);
    expect(await stockOf()).toBe(8);
  });
});
