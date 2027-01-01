// Impor menurut tanggal catat, pratinjau, dan riwayat urut tanggal kejadian (spek 2027-01-01 §4-5).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext, type UserContext } from '@server/modules/access/context';
import { saveQcForm } from '@server/modules/qcform/service';
import { seedBusinessUnit, seedUser } from '@server-test/access-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { backfillSerialBusinessUnits } from './bu-history';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

const ABC = 'tiga-bu@gmail.com';
const W = SERIAL_USERS.writer;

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
const one = async (over: Record<string, unknown> = {}, mode = 'import'): Promise<Json> => {
  const out = await call(ABC, 'serials.saveBatch', { rows: [row(over)], mode });
  expect(out.error).toBeUndefined();
  return out.data.results[0];
};
const preview = (rows: Record<string, unknown>[], buId = 'bu-a', email = ABC): Promise<CallOut> =>
  call(email, 'serials.importPreview', { buId, rows });
const all = async (sql: string, ...binds: unknown[]): Promise<Json[]> =>
  (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
const serialRow = async (serial = 'AB12'): Promise<Json> =>
  (
    await all(
      "SELECT id, bu_id, item_id, location_id, status, updated_at FROM serials WHERE serial = ? AND deleted_at = ''",
      serial,
    )
  )[0];
const buRows = (): Promise<Json[]> =>
  all('SELECT bu_id, first_at, left_at FROM serial_business_units ORDER BY serial_id, bu_id');
const everBu = async (): Promise<[string, boolean][]> =>
  (await buRows()).map((r) => [r.bu_id, r.left_at === '']);
const eventCount = async (): Promise<number> =>
  Number((await all('SELECT COUNT(*) AS n FROM serial_events'))[0].n);
const history = async (id: string, extra: Record<string, unknown> = {}): Promise<Json> => {
  const out = await call(ABC, 'serials.history', { id, ...extra });
  expect(out.error).toBeUndefined();
  return out.data;
};

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
  await seedBusinessUnit(env, { id: 'bu-c', code: 'C' });
  await env.DB.prepare(
    "INSERT INTO item_business_units (item_id, bu_id) VALUES ('i-a2', 'bu-c')",
  ).run();
  await seedUser(env, {
    id: 'u-abc',
    email: ABC,
    buAssignments: ['bu-a', 'bu-b', 'bu-c'].map((buId) => ({ buId, roleIds: ['r-edit'] })),
  });
  await env.DB.prepare(
    "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, '')",
  ).run();
});

const A = { buId: 'bu-a', testDate: '2026-01-05' };
const B = { buId: 'bu-b', testDate: '2026-03-10' };
const C = { buId: 'bu-c', testDate: '2026-02-02' };

describe('impor menurut tanggal', () => {
  test.each(
    (
      [
        [A, B, C],
        [A, C, B],
        [B, A, C],
        [B, C, A],
        [C, A, B],
        [C, B, A],
      ] as const
    ).map((files) => [files.map((f) => f.buId).join(' '), files] as const),
  )(
    'urutan %s: BU sekarang B, riwayat urut tanggal, "Pernah di" A dan C',
    async (_order, files) => {
      for (const file of files) expect((await one(file)).result).toMatch(/^(created|rechecked)$/);
      const serial = await serialRow();
      expect(serial.bu_id).toBe('bu-b');
      expect((await history(serial.id)).events.map((e: Json) => e.occurredOn)).toEqual([
        B.testDate,
        C.testDate,
        A.testDate,
      ]);
      expect(await everBu()).toEqual([
        ['bu-a', false],
        ['bu-b', true],
        ['bu-c', false],
      ]);
      const before = await buRows();
      await backfillSerialBusinessUnits(env);
      expect(await buRows()).toEqual(before);

      // Berkas yang sama diimpor lagi: tak ada yang ditulis.
      const events = await eventCount();
      for (const file of files) {
        expect(await one(file)).toMatchObject({ result: 'duplicate', message: 'Sudah tercatat' });
      }
      expect(await eventCount()).toBe(events);
      expect(await serialRow()).toEqual(serial);
      expect(await buRows()).toEqual(before);
    },
  );

  test('tanggal catat dipakai, bukan hari pencatatan: berkas yang lebih baru memindahkan', async () => {
    await one({ testDate: '2026-10-01' }, 'new');
    await one({ testDate: '2026-11-06', buId: 'bu-b' });
    expect((await serialRow()).bu_id).toBe('bu-b');
  });

  test('tanggal sama BU beda: tanpa pilihan invalid; keep = riwayat saja; move = pindah', async () => {
    await one(A);
    const same = { buId: 'bu-b', testDate: A.testDate };
    expect(await one(same)).toMatchObject({
      result: 'invalid',
      message: 'Tanggal catat sama dengan BU A; pilih BU saat ini',
    });
    expect(await eventCount()).toBe(1);
    expect((await one({ ...same, sameDate: 'keep' })).result).toBe('rechecked');
    expect((await serialRow()).bu_id).toBe('bu-a');
    expect((await one({ buId: 'bu-c', testDate: A.testDate, sameDate: 'move' })).result).toBe(
      'rechecked',
    );
    expect((await serialRow()).bu_id).toBe('bu-c');
  });

  test.each(['broken', 'reported'])(
    'baris lama pada serial %s: hanya riwayat, tanpa stiker, stok, Item, lokasi, status, atau job',
    async (status) => {
      await seedSerial(env, {
        id: 'sn1',
        serial: 'AB12',
        status,
        ...(status === 'reported' ? { openCase: { id: 'c1', number: 'LP/A/2611-0001' } } : {}),
      });
      const before = await serialRow();
      const jobs = await all('SELECT COUNT(*) AS n FROM jobs');
      const out = await one({
        buId: 'bu-b',
        itemId: 'i-b',
        locationId: 'loc-jkt',
        testDate: '2026-11-01',
        note: 'data lama',
        stickers: [{ stickerId: 's1', qty: 1 }],
      });
      expect(out.result).toBe('rechecked');
      expect({ ...(await serialRow()), updated_at: before.updated_at }).toEqual(before);
      expect(await all("SELECT qty FROM sticker_stock WHERE sticker_id = 's1'")).toEqual([
        { qty: 10 },
      ]);
      expect(await all('SELECT COUNT(*) AS n FROM jobs')).toEqual(jobs);
      expect(await everBu()).toEqual([
        ['bu-a', true],
        ['bu-b', false],
      ]);
    },
  );

  test('baris lebih baru pada serial berlaporan aktif: ditolak', async () => {
    await seedSerial(env, {
      id: 'sn1',
      serial: 'AB12',
      status: 'reported',
      openCase: { id: 'c1', number: 'LP/A/2611-0001' },
    });
    expect(await one({ buId: 'bu-b' })).toMatchObject({ result: 'invalid' });
    expect(await eventCount()).toBe(1);
  });

  test('serial lahir dari laporan yang punya riwayat impor tetap hidup saat dikeluarkan', async () => {
    const created = await call(ABC, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-14',
      note: 'rusak',
      photoIds: [],
      units: ['AB12', 'LAIN-1'].map((serial) => ({
        kind: 'new',
        clientId: crypto.randomUUID(),
        locationId: 'loc-sby',
        serial,
        itemId: 'i-a2',
        unitNote: '',
        unitPhotoIds: [],
      })),
    });
    expect(created.error).toBeUndefined();
    expect((await one(A)).result).toBe('rechecked');
    const out = await call(ABC, 'serialReports.removeUnits', {
      id: created.data.id,
      clientId: crypto.randomUUID(),
      occurredOn: '2026-11-14',
      reason: 'Salah input',
      serialIds: [created.data.units[0].serialId],
    });
    expect(out.error).toBeUndefined();
    expect(await serialRow()).toMatchObject({ status: 'good' });
  });
});

describe('riwayat urut tanggal kejadian', () => {
  test('25 kejadian bertanggal acak dan kembar: halaman urut, tanpa ganda atau hilang', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    for (let seq = 2; seq <= 25; seq++) {
      await env.DB.prepare(
        "INSERT INTO serial_events (id, serial_id, case_id, seq, type, occurred_on, created_at, actor_id, actor_name, actor_team, message, changes_json, data_json) VALUES (?, 'sn1', '', ?, ?, ?, 't', 'u', 'U', 'qc', '', '[]', '{}')",
      )
        .bind(
          `e${seq}`,
          seq,
          seq % 3 === 0 ? 'note' : 'recheck',
          `2026-11-${String(1 + ((seq * 7) % 9)).padStart(2, '0')}`,
        )
        .run();
    }
    for (const group of [undefined, 'checks']) {
      const expected = (
        await all(
          `SELECT seq FROM serial_events WHERE serial_id = 'sn1'${group ? " AND type <> 'note'" : ''} ORDER BY occurred_on DESC, seq DESC`,
        )
      ).map((e) => Number(e.seq));
      const got: number[] = [];
      let cursor: string | undefined;
      do {
        const page: Json = await history('sn1', {
          limit: 10,
          ...(group ? { group } : {}),
          ...(cursor ? { cursor } : {}),
        });
        got.push(...page.events.map((e: Json) => e.seq));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(got).toEqual(expected);
    }
  });
});

describe('pratinjau', () => {
  test('sama dengan hasil simpan untuk setiap keadaan, termasuk serial berulang', async () => {
    await seedSerial(env, { id: 'old', serial: 'LAMA-1', testDate: '2026-11-10' });
    await seedSerial(env, {
      id: 'brk',
      serial: 'RUSAK-1',
      status: 'broken',
      testDate: '2026-11-10',
    });
    await seedSerial(env, {
      id: 'rep',
      serial: 'LAPOR-1',
      status: 'reported',
      testDate: '2026-11-10',
      openCase: { id: 'c1', number: 'LP/A/2611-0001' },
    });
    await seedSerial(env, { id: 'oth', serial: 'LAIN-1', buId: 'bu-b', testDate: '2026-11-10' });
    const rows = [
      { serial: 'BARU-1', testDate: '2026-11-11' },
      { serial: 'BARU-1', testDate: '2026-11-11' },
      { serial: 'BARU-1', testDate: '2026-11-01' },
      { serial: 'BARU-1', testDate: '2026-11-12' },
      { serial: 'LAMA-1', testDate: '2026-11-11' },
      { serial: 'RUSAK-1', testDate: '2026-11-11' },
      { serial: 'LAPOR-1', testDate: '2026-11-11' },
      { serial: 'LAPOR-1', testDate: '2026-11-01' },
      { serial: 'LAIN-1', testDate: '2026-11-10' },
      { serial: 'LAIN-1', testDate: '2026-11-11' },
    ];
    const out = await preview(rows);
    expect(out.error).toBeUndefined();
    const outcomes: string[] = out.data.rows.map((r: Json) => r.outcome);
    expect(outcomes).toEqual([
      'create',
      'skip',
      'history',
      'recheck',
      'recheck',
      'refuse-broken',
      'refuse-case',
      'history',
      'choose',
      'move',
    ]);
    expect(out.data.rows.map((r: Json) => r.currentBuCode)).toEqual([
      undefined,
      undefined,
      'A',
      undefined,
      undefined,
      undefined,
      undefined,
      'A',
      'B',
      'B',
    ]);
    const RESULT: Record<string, string> = {
      create: 'created',
      recheck: 'rechecked',
      move: 'rechecked',
      history: 'rechecked',
      skip: 'duplicate',
      choose: 'invalid',
      'refuse-case': 'invalid',
      'refuse-broken': 'invalid',
    };
    for (const [index, input] of rows.entries()) {
      expect([index, (await one(input)).result]).toEqual([
        index,
        RESULT[outcomes[index] as string] as string,
      ]);
    }
  });

  test('keadaan berubah sesudah pratinjau: simpan menilai ulang dan tak memilih sendiri', async () => {
    expect((await preview([{ serial: 'AB12', testDate: A.testDate }])).data.rows).toEqual([
      { outcome: 'create' },
    ]);
    await one({ ...A, buId: 'bu-b' });
    expect(await one(A)).toMatchObject({ result: 'invalid' });
    expect(await eventCount()).toBe(1);
  });

  test('BU di luar hak = FORBIDDEN; tanggal masa depan ditolak', async () => {
    const rows = [{ serial: 'AB12', testDate: '2026-11-13' }];
    expect((await preview(rows, 'bu-b', W)).error?.code).toBe('FORBIDDEN');
    expect((await preview([{ serial: 'AB12', testDate: '2026-11-15' }])).error?.code).toBe(
      'VALIDATION',
    );
  });
});

describe('koreksi tanggal uji ikut dibandingkan', () => {
  test('serials.update lalu impor: BU B pindah, berkas asal dilewati', async () => {
    const first = await one({ testDate: '2026-11-10' });
    const updated = await call(ABC, 'serials.update', {
      id: first.id,
      expectedUpdatedAt: (await serialRow()).updated_at,
      serial: 'AB12',
      itemId: 'i-a2',
      testDate: '2026-11-01',
      sample: false,
      note: '',
      locationId: 'loc-sby',
    });
    expect(updated.error).toBeUndefined();
    expect(await one({ buId: 'bu-b', testDate: '2026-11-05' })).toMatchObject({
      result: 'rechecked',
    });
    expect((await serialRow()).bu_id).toBe('bu-b');
    expect(await one({ testDate: '2026-11-10' })).toMatchObject({
      result: 'duplicate',
      message: 'Sudah tercatat',
    });
  });
});

describe('impor tidak terhalang wajib foto atau Form QC', () => {
  const requireProof = () =>
    env.DB.prepare("UPDATE items SET proof_required = 1, proof_min = 2 WHERE id = 'i-a2'").run();
  const requireForm = async (): Promise<void> => {
    const admin = (await loadUserContext(env, 'admin@gmail.com')) as UserContext;
    await saveQcForm(
      env,
      {
        name: 'Form A',
        description: '',
        fields: [
          {
            key: 'a',
            type: 'text',
            label: 'Catatan visual',
            help: '',
            required: false,
            unit: '',
            options: [],
          },
        ],
        itemIds: ['i-a2'],
      },
      admin,
    );
  };

  test.each([
    ['wajib foto', requireProof],
    ['berform QC', requireForm],
  ] as const)('Tipe %s: impor diterima (baru dan pindah BU), mode new ditolak', async (_n, set) => {
    await set();
    expect(await one({ serial: 'BARU-1' }, 'new')).toMatchObject({ result: 'invalid' });
    expect(await one({ testDate: '2026-11-01' })).toMatchObject({ result: 'created' });
    expect(await one({ buId: 'bu-b', testDate: '2026-11-05' })).toMatchObject({
      result: 'rechecked',
    });
    expect(await one({ buId: 'bu-c', testDate: '2026-11-06' }, 'recheck')).toMatchObject({
      result: 'invalid',
    });
  });

  test('Tipe dua nomor tanpa SN 2 tetap ditolak', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a2'").run();
    expect(await one()).toMatchObject({ result: 'invalid' });
  });
});
