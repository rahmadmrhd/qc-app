// Perbaikan review pencatat dan catat ulang (spek 2027-01-01): daftar putih publik, bukan lebih ketat, replay, pratinjau.
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { app } from '@server/app';
import { loadUserContext, type UserContext } from '@server/modules/access/context';
import { seedUser } from '@server-test/access-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { signReportTokenV2 } from './public-link';
import { recorderProof } from './recorder';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

const W = SERIAL_USERS.writer;
const BOTH = SERIAL_USERS.both;
const B = 'hanya-b@gmail.com';
const TODAY = '2026-11-12';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedSerialWorld(env);
  await seedUser(env, {
    id: 'u-b-only',
    email: B,
    buAssignments: [{ buId: 'bu-b', roleIds: ['r-edit'] }],
  });
  await env.DB.prepare("UPDATE users SET name = 'Ani Pencatat' WHERE email = ?").bind(W).run();
});

const call = (email: string, id: string, input: unknown): Promise<Json> =>
  restCall(env, email, id, input);
const ok = async (email: string, id: string, input: unknown): Promise<Json> => {
  const out = await call(email, id, input);
  expect(out.error).toBeUndefined();
  return out.data;
};
const proofOfWriter = async (): Promise<string> =>
  (await recorderProof(env, (await loadUserContext(env, W)) as UserContext)) as string;
const lastEvent = async (serialId: string): Promise<Json> => {
  const { results } = await env.DB.prepare(
    'SELECT actor_name, data_json FROM serial_events WHERE serial_id = ? ORDER BY seq DESC LIMIT 1',
  )
    .bind(serialId)
    .all<Json>();
  return { actor: results[0].actor_name, data: JSON.parse(results[0].data_json) };
};
const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  clientId: crypto.randomUUID(),
  serial: 'AB12',
  itemId: 'i-a1',
  buId: 'bu-a',
  testDate: TODAY,
  locationId: 'loc-sby',
  sample: false,
  note: '',
  stickers: [],
  ...over,
});
const unit = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'new',
  clientId: crypto.randomUUID(),
  serial: 'AB12',
  itemId: 'i-a1',
  locationId: 'loc-sby',
  unitNote: '',
  unitPhotoIds: [],
  ...over,
});
const report = (buId: string, units: unknown[]): Record<string, unknown> => ({
  clientId: crypto.randomUUID(),
  buId,
  openedOn: TODAY,
  note: 'Rusak',
  photoIds: [],
  units,
});

/** Semua nama field di setiap larik `changes` pada jawaban, sedalam apa pun. */
function changeFields(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(changeFields);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === 'changes' && Array.isArray(child)
      ? (child as { field: string }[]).map((c) => c.field)
      : changeFields(child),
  );
}

describe('halaman publik: perubahan saat pindah BU atau hidup lagi', () => {
  test('hanya status dan stiker; linimasa internal tetap lengkap', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    const created = await ok(
      BOTH,
      'serialReports.create',
      report('bu-b', [unit({ itemId: 'i-b', locationId: 'loc-jkt' })]),
    );
    const token = await signReportTokenV2(env.SESSION_SECRET, created.id);
    const res = await app.request(
      `https://qc.test/api/public/serial-reports/${token}`,
      {},
      { ...env, clientIp: '203.0.113.7' },
    );
    expect(res.status).toBe(200);
    const fields = changeFields(await res.json());
    expect(fields).toContain('status');
    expect(fields.filter((f) => f !== 'status' && f !== 'stickers')).toEqual([]);
    const internal = await ok(BOTH, 'serials.history', { id: 'sn1' });
    expect(changeFields(internal)).toEqual(expect.arrayContaining(['item', 'location']));
  });
});

describe('halaman publik: lolos cek ulang yang pindah BU', () => {
  test('tetap menampilkan BU dan status (bukan pengambilalihan catatan)', async () => {
    const created = await ok(BOTH, 'serialReports.create', report('bu-a', [unit()]));
    await ok(BOTH, 'serialReports.actBatch', {
      id: created.id,
      clientId: crypto.randomUUID(),
      action: 'recheck_pass',
      occurredOn: TODAY,
      message: '',
      buId: 'bu-b',
      rows: [{ serialId: created.units[0].serialId }],
    });
    const token = await signReportTokenV2(env.SESSION_SECRET, created.id);
    const res = await app.request(
      `https://qc.test/api/public/serial-reports/${token}`,
      {},
      { ...env, clientIp: '203.0.113.8' },
    );
    expect(changeFields(await res.json())).toEqual(expect.arrayContaining(['status', 'bu']));
  });
});

describe('bukti pencatat tidak membuat simpan lebih ketat', () => {
  // i-b hanya tertaut BU B: pencatat (BU A saja) tak boleh memakainya, penyimpan (A dan B) boleh.
  test('Catat: baris tersimpan dengan izin dan nama penyimpan', async () => {
    const out = await ok(BOTH, 'serials.saveBatch', {
      rows: [row({ itemId: 'i-b', recorder: await proofOfWriter() })],
    });
    expect(out.results[0]).toMatchObject({ result: 'created', message: '' });
    const event = await lastEvent(out.results[0].id);
    expect(event.actor).not.toBe('Ani Pencatat');
    expect(event.data.savedBy).toBeUndefined();
  });

  test('foto bukti milik pencatat tetap diterima walau izin penyimpan yang dipakai', async () => {
    await env.DB.prepare(
      "INSERT INTO serial_proof_photos (id, state, created_by, created_at, updated_at) VALUES ('ph-w', 'draft', ?, '2026-11-12T03:00:00.000Z', '2026-11-12T03:00:00.000Z')",
    )
      .bind(W)
      .run();
    const out = await ok(BOTH, 'serials.saveBatch', {
      rows: [row({ itemId: 'i-b', proofPhotoIds: ['ph-w'], recorder: await proofOfWriter() })],
    });
    expect(out.results[0]).toMatchObject({ result: 'created', message: '' });
  });

  test('Cek Ulang tanpa ganti Item dan BU: tetap atas nama pencatat', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12', itemId: 'i-b' });
    const out = await ok(BOTH, 'serials.saveBatch', {
      rows: [row({ itemId: 'i-b', recorder: await proofOfWriter() })],
    });
    expect(out.results[0]).toMatchObject({ result: 'rechecked', message: '' });
    const event = await lastEvent('sn1');
    expect(event.actor).toBe('Ani Pencatat');
    expect(event.data.savedBy).toBeDefined();
  });

  test('Lapor Rusak unit baru', async () => {
    const out = await ok(
      BOTH,
      'serialReports.create',
      report('bu-a', [unit({ itemId: 'i-b', recorder: await proofOfWriter() })]),
    );
    expect((await lastEvent(out.units[0].serialId)).actor).not.toBe('Ani Pencatat');
  });

  test('pilihan stiker baris draf', async () => {
    await ok(BOTH, 'serials.rowStickerOptions', {
      itemId: 'i-b',
      buId: 'bu-a',
      recorder: await proofOfWriter(),
    });
  });

  test('Item yang juga bisa dipakai pencatat: tetap pencatat', async () => {
    const out = await ok(BOTH, 'serials.saveBatch', {
      rows: [row({ recorder: await proofOfWriter() })],
    });
    expect((await lastEvent(out.results[0].id)).actor).toBe('Ani Pencatat');
  });
});

describe('pratinjau impor mengikuti Simpan', () => {
  const previewRow = (over: Record<string, unknown>) => ({
    serial: 'P1',
    testDate: TODAY,
    ...over,
  });

  test('BU tujuan nonaktif ditolak', async () => {
    await env.DB.prepare("UPDATE business_units SET status = 'inactive' WHERE id = 'bu-b'").run();
    const out = await call(BOTH, 'serials.importPreview', { buId: 'bu-b', rows: [previewRow({})] });
    expect(out.error?.code).toBe('VALIDATION');
  });

  test('SN 1 dan SN 2 satu unit di baris terpisah: baris kedua dilewati', async () => {
    const out = await ok(BOTH, 'serials.importPreview', {
      buId: 'bu-a',
      rows: [
        previewRow({ serial2: 'P2' }),
        previewRow({ serial: 'P2', testDate: '2026-11-01' }),
        previewRow({ serial2: 'P2', testDate: '2026-11-02' }),
      ],
    });
    expect(out.rows.map((r: Json) => r.outcome)).toEqual(['create', 'skip', 'history']);
  });
});

describe('jawaban laporan mengikuti hak baca penyimpan', () => {
  const addByOther = async (id: string): Promise<void> => {
    await ok(BOTH, 'serialReports.addUnits', {
      id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      note: 'Catatan orang BU',
      units: [unit({ serial: 'SUSULAN-1' })],
    });
  };

  test('tanpa hak baca BU: kiriman pertama dan ulang tak memuat isi laporan', async () => {
    const input = report('bu-a', [unit({ recorder: await proofOfWriter() })]);
    const first = await ok(B, 'serialReports.create', input);
    expect(first).toMatchObject({ units: [], timeline: [] });
    await addByOther(first.id);
    const again = await ok(B, 'serialReports.create', input);
    expect(again).toMatchObject({ id: first.id, units: [], timeline: [], note: 'Rusak' });
    expect(JSON.stringify(again)).not.toContain('SUSULAN-1');
    expect(JSON.stringify(again)).not.toContain('Catatan orang BU');
  });

  test('boleh membaca BU: detail penuh', async () => {
    const input = report('bu-a', [unit({ recorder: await proofOfWriter() })]);
    const first = await ok(BOTH, 'serialReports.create', input);
    await addByOther(first.id);
    const again = await ok(BOTH, 'serialReports.create', input);
    expect(again.units).toHaveLength(2);
    expect(again.timeline.length).toBeGreaterThan(0);
  });
});

describe('kiriman ulang', () => {
  test('laporan: bukti tak lagi berlaku dan penyimpan tak berhak baca BU = sukses minimal', async () => {
    const recorder = await proofOfWriter();
    const input = report('bu-a', [unit({ recorder })]);
    const first = await ok(B, 'serialReports.create', input);
    await env.DB.prepare("UPDATE users SET status = 'inactive' WHERE email = ?").bind(W).run();
    const again = await ok(B, 'serialReports.create', input);
    expect(again).toMatchObject({ id: first.id, number: first.number, units: [], timeline: [] });
    expect(again.canManageUnits).toBe(false);
  });

  test('Catat Baru: kiriman pertama tersimpan di sela kiriman ulang = hasil tersimpan', async () => {
    const input = { rows: [row()], mode: 'new' };
    const prepare = env.DB.prepare.bind(env.DB);
    let raced = false;
    env.DB.prepare = (sql: string) => {
      const statement = prepare(sql);
      if (raced || !sql.includes('FROM serials WHERE client_id = ?')) return statement;
      raced = true;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values) => {
        const bound = bind(...values);
        const first = bound.first.bind(bound);
        bound.first = async <T>() => {
          const found = await first<T>();
          await ok(BOTH, 'serials.saveBatch', input);
          return found;
        };
        return bound;
      };
      return statement;
    };
    const out = await ok(BOTH, 'serials.saveBatch', input);
    expect(raced).toBe(true);
    expect(out.results[0]).toMatchObject({ result: 'created', message: '' });
  });
});
