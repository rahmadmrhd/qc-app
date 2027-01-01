// Izin pencatat saat Simpan (spek 2027-01-01 §1): A = `serial: edit` hanya BU A, B = hanya BU B; B menyimpan.
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { signSessionToken } from '@server/core/session';
import { loadUserContext, type UserContext } from '@server/modules/access/context';
import { getRoutes } from '@server/routes';
import { seedUser } from '@server-test/access-fixtures';
import { callRoute } from '@server-test/call-route';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { insertDraftStmt } from './proof/repo';
import { signReportToken } from './public-link';
import { recorderProof } from './recorder';
import { SerialLookupMemo } from './service';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

const A = SERIAL_USERS.writer;
const B = 'hanya-b@gmail.com';
const NOW = Date.parse('2026-11-14T03:00:00.000Z');

let env: TestEnv;
let counter = 0;
const cid = () => `cid${String(++counter).padStart(8, '0')}-0000-4000-8000-000000000000`;
const call = async (email: string, id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(NOW);
  await seedSerialWorld(env);
  await seedUser(env, {
    id: 'u-b-only',
    email: B,
    name: 'Budi',
    buAssignments: [{ buId: 'bu-b', roleIds: ['r-edit'] }],
  });
  await env.DB.prepare("UPDATE users SET name = 'Ani' WHERE id = 'u-w'").run();
});

const context = async (email: string): Promise<UserContext> =>
  (await loadUserContext(env, email)) as UserContext;
const proofOf = async (email: string): Promise<string> =>
  (await recorderProof(env, await context(email))) as string;

const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  clientId: cid(),
  serial: `SN-${counter}`,
  itemId: 'i-a1',
  buId: 'bu-a',
  testDate: '2026-11-13',
  locationId: 'loc-sby',
  sample: false,
  note: '',
  stickers: [],
  ...over,
});
const rowB = () => row({ itemId: 'i-b', buId: 'bu-b' });
const save = async (email: string, rows: Record<string, unknown>[]): Promise<Json[]> => {
  const out = await call(email, 'serials.saveBatch', { rows });
  expect(out.ok).toBe(true);
  return out.data.results;
};
const all = async (sql: string, ...binds: unknown[]): Promise<Json[]> =>
  (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
const eventsOf = (serialId: string) =>
  all(
    'SELECT type, actor_name, data_json FROM serial_events WHERE serial_id = ? ORDER BY seq',
    serialId,
  );

describe('saveBatch dengan bukti pencatat', () => {
  test('baris A di BU A disimpan B: pelaku A, savedBy B, dan kirim ulang tetap sukses', async () => {
    const input = row({ recorder: await proofOf(A), stickers: [{ stickerId: 's1', qty: 1 }] });
    const [first] = await save(B, [input]);
    expect(first.result).toBe('created');
    const [event] = await eventsOf(first.id);
    expect(event.actor_name).toBe('Ani');
    expect(JSON.parse(event.data_json)).toMatchObject({ savedBy: 'Budi', testDate: '2026-11-13' });
    const [serial] = await all('SELECT created_by FROM serials WHERE id = ?', first.id);
    expect(serial.created_by).toBe(A);
    const stock = await all(
      'SELECT actor FROM sticker_stock_entries WHERE serial_id = ?',
      first.id,
    );
    expect(stock.map((entry) => entry.actor)).toEqual([A]);
    const [again] = await save(B, [input]);
    expect(again).toMatchObject({ result: 'created', id: first.id });
  });

  test('pencatat yang menyimpan sendiri tidak diberi savedBy', async () => {
    const [out] = await save(A, [row({ recorder: await proofOf(A) })]);
    const [event] = await eventsOf(out.id);
    expect(JSON.parse(event.data_json).savedBy).toBeUndefined();
  });

  test('cek ulang baris A disimpan B: pelaku A, savedBy B, testDate', async () => {
    const [made] = await save(A, [row({ serial: 'LAMA-1' })]);
    const [out] = await save(B, [
      row({ serial: 'LAMA-1', testDate: '2026-11-14', recorder: await proofOf(A) }),
    ]);
    expect(out).toMatchObject({ result: 'rechecked', id: made.id });
    const event = (await eventsOf(made.id)).at(-1);
    expect(event).toMatchObject({ type: 'recheck', actor_name: 'Ani' });
    expect(JSON.parse(event.data_json)).toMatchObject({ savedBy: 'Budi', testDate: '2026-11-14' });
  });

  test.each([
    ['tanda tangan diubah', async () => `${(await proofOf(A)).slice(0, -2)}AA`],
    [
      'kedaluwarsa',
      async () => {
        const proof = await proofOf(A);
        env.clock.set(NOW + 31 * 86_400_000);
        return proof;
      },
    ],
    ['token tautan laporan', () => signReportToken(env.SESSION_SECRET, 'u-w', NOW + 86_400_000)],
    [
      'akun nonaktif',
      async () => {
        const proof = await proofOf(A);
        await env.DB.prepare("UPDATE users SET status = 'inactive' WHERE id = 'u-w'").run();
        return proof;
      },
    ],
    [
      'hak dicabut',
      async () => {
        const proof = await proofOf(A);
        await env.DB.prepare("UPDATE users SET bu_assignments = '[]' WHERE id = 'u-w'").run();
        return proof;
      },
    ],
  ])('bukti %s: izin B dipakai, BU A ditolak dan BU B diterima', async (_name, make) => {
    const recorder = await make();
    const results = await save(B, [row({ recorder }), { ...rowB(), recorder }]);
    expect(results.map((entry) => entry.result)).toEqual(['invalid', 'created']);
    const [event] = await eventsOf(results[1].id);
    expect(event.actor_name).toBe('Budi');
  });

  test('tanpa serial: edit di BU mana pun = FORBIDDEN walau membawa bukti A', async () => {
    const out = await call(SERIAL_USERS.viewer, 'serials.saveBatch', {
      rows: [row({ recorder: await proofOf(A) })],
    });
    expect(out.error?.code).toBe('FORBIDDEN');
  });

  test('foto milik A dan foto milik B diterima; foto milik C ditolak', async () => {
    for (const [id, createdBy] of [
      ['pa', A],
      ['pb', B],
      ['pc', SERIAL_USERS.both],
    ] as const) {
      await insertDraftStmt(env.DB, {
        id,
        createdBy,
        now: '2026-11-13T00:00:00.000Z',
        mime: 'image/jpeg',
        width: 640,
        height: 480,
        size: 1000,
        stagedName: `staged-${id}`,
      }).run();
    }
    const recorder = await proofOf(A);
    const [bad] = await save(B, [row({ recorder, proofPhotoIds: ['pa', 'pc'] })]);
    expect(bad.result).toBe('invalid');
    const [good] = await save(B, [row({ recorder, proofPhotoIds: ['pa', 'pb'] })]);
    expect(good.result).toBe('created');
    const claimed = await all(
      "SELECT id FROM serial_proof_photos WHERE state = 'queued' ORDER BY id",
    );
    expect(claimed.map((entry) => entry.id)).toEqual(['pa', 'pb']);
  });
});

describe('cache per permintaan tidak membawa hak antar pencatat', () => {
  // Item i-a1 (BU A) di BU B: terlihat oleh pencatat dua-BU, tidak oleh B yang hanya memegang BU B.
  test.each(['dua-BU lalu B', 'B lalu dua-BU'])('satu kiriman, %s', async (order) => {
    await env.DB.prepare("UPDATE users SET name = 'Dua' WHERE id = 'u-both'").run();
    const rows = [
      row({ buId: 'bu-b', recorder: await proofOf(SERIAL_USERS.both) }),
      row({ buId: 'bu-b' }),
    ];
    const expected = ['created', 'invalid'];
    if (order === 'B lalu dua-BU') {
      rows.reverse();
      expected.reverse();
    }
    expect((await save(B, rows)).map((entry) => entry.result)).toEqual(expected);
  });

  test.each(['A lalu B', 'B lalu A'])('%s', async (order) => {
    const memo = new SerialLookupMemo(env);
    const users = [await context(A), await context(B)];
    if (order === 'B lalu A') users.reverse();
    for (const user of users) {
      const expected = user.email === A;
      expect(await memo.activeItemWritableForBu('i-a1', 'bu-a', user)).toBe(expected);
      expect((await memo.itemForArrivalGate('i-a1', user))?.writable ?? false).toBe(expected);
    }
  });
});

describe('rute lain', () => {
  test('rowStickerOptions memakai izin pencatat, tanpa bukti sah izin penyimpan', async () => {
    const input = { itemId: 'i-a1', buId: 'bu-a' };
    const out = await call(B, 'serials.rowStickerOptions', {
      ...input,
      recorder: await proofOf(A),
    });
    expect(out.data.stickers.map((sticker: Json) => sticker.id).sort()).toEqual(['s1', 's2']);
    const denied = await call(B, 'serials.rowStickerOptions', { ...input, recorder: 'palsu' });
    expect(denied.error?.code).toBe('NOT_FOUND');
  });

  test('auth.me mengembalikan bukti yang sama pada hari yang sama', async () => {
    const first = (await call(A, 'auth.me', null)).data.recorder;
    env.clock.set(NOW + 3 * 3_600_000);
    expect(first).toBeString();
    expect((await call(A, 'auth.me', null)).data.recorder).toBe(first);
  });

  test('bukti ditolak sebagai sesi', async () => {
    const proof = await proofOf(A);
    const out = (await callRoute(env, proof, 'auth.me', null, getRoutes())) as CallOut;
    expect(out.error?.code).toBe('UNAUTHENTICATED');
    const real = await signSessionToken(env, A, NOW);
    expect(((await callRoute(env, real, 'auth.me', null, getRoutes())) as CallOut).ok).toBe(true);
  });
});
