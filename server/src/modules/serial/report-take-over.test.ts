// Laporan Rusak lintas BU, serial terhapus, dan baris milik pencatat lain (spek 2027-01-01 §2-3).
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { app } from '@server/app';
import { loadUserContext, type UserContext } from '@server/modules/access/context';
import { saveQcForm } from '@server/modules/qcform/service';
import { seedUser } from '@server-test/access-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { signReportTokenV2 } from './public-link';
import { findQcResult, loadQcResultView } from './qc-pdf/repo';
import { recorderProof } from './recorder';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

const W = SERIAL_USERS.writer;
const BOTH = SERIAL_USERS.both;
const B = 'hanya-b@gmail.com';
const TODAY = '2026-11-12';
const DELETED_AT = '2026-11-12T01:00:00.000Z';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedSerialWorld(env);
  await seedUser(env, {
    id: 'u-b-only',
    email: B,
    name: 'Budi Penyimpan',
    buAssignments: [{ buId: 'bu-b', roleIds: ['r-edit'] }],
  });
  await env.DB.prepare("UPDATE users SET name = 'Ani Pencatat' WHERE email = ?").bind(W).run();
});

const call = (email: string, id: string, input: unknown): Promise<Json> =>
  restCall(env, email, id, input);
const all = async (sql: string, ...binds: unknown[]): Promise<Json[]> =>
  (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
const serialOf = async (id: string): Promise<Json> =>
  (await all('SELECT bu_id, status, open_case_id, deleted_at FROM serials WHERE id = ?', id))[0];
const eventsOf = async (id: string): Promise<Json[]> =>
  (
    await all(
      'SELECT type, actor_name, data_json FROM serial_events WHERE serial_id = ? ORDER BY seq',
      id,
    )
  ).map((e) => ({ type: e.type, actor: e.actor_name, data: JSON.parse(e.data_json) }));
const reportCount = async (): Promise<number> =>
  Number((await all('SELECT COUNT(*) AS n FROM serial_reports'))[0].n);
const proofOfWriter = async (): Promise<string> =>
  (await recorderProof(env, (await loadUserContext(env, W)) as UserContext)) as string;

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
const payload = (buId: string, units: unknown[]): Record<string, unknown> => ({
  clientId: crypto.randomUUID(),
  buId,
  openedOn: TODAY,
  note: 'Rusak',
  photoIds: [],
  units,
});
const create = async (email: string, input: unknown): Promise<Json> => {
  const out = await call(email, 'serialReports.create', input);
  expect(out.error).toBeUndefined();
  return out.data;
};
const remove = async (reportId: string, serialId: string, email: string = W): Promise<void> => {
  const out = await call(email, 'serialReports.removeUnits', {
    id: reportId,
    clientId: crypto.randomUUID(),
    occurredOn: TODAY,
    reason: 'Salah input',
    serialIds: [serialId],
  });
  expect(out.error).toBeUndefined();
};

describe('serialReports.create: pindah BU, hidup lagi, pencatat lain', () => {
  test('Lolos di A, Tidak lolos di BU B: BU B, nomor LP/<kode B>/..., status reported', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    const dto = await create(BOTH, payload('bu-b', [unit({ itemId: 'i-b' })]));
    expect(dto.number).toMatch(/^LP\/B\/2611-\d{4}$/);
    expect(dto.units[0].serialId).toBe('sn1');
    expect(await serialOf('sn1')).toMatchObject({ bu_id: 'bu-b', status: 'reported' });
    const events = await eventsOf('sn1');
    expect(events.at(-1)).toMatchObject({ type: 'report_failure' });
    expect(events.at(-1)?.data.bu).toMatchObject({ fromId: 'bu-a', toId: 'bu-b' });
  });

  test('serial terhapus Tidak lolos: catatan lama hidup dan berlaporan baru', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    for (const table of ['serials', 'serial_numbers']) {
      const key = table === 'serials' ? 'id' : 'serial_id';
      await env.DB.prepare(`UPDATE ${table} SET deleted_at = ?, deleted_by = ? WHERE ${key} = ?`)
        .bind(DELETED_AT, W, 'sn1')
        .run();
    }
    const dto = await create(W, payload('bu-a', [unit()]));
    expect(dto.units[0].serialId).toBe('sn1');
    const serial = await serialOf('sn1');
    expect(serial).toMatchObject({ deleted_at: '', status: 'reported' });
    expect(serial.open_case_id).not.toBe('');
    expect((await eventsOf('sn1')).at(-1)?.data.restored).toEqual({ deletedAt: DELETED_AT });
  });

  test('kirim ulang clientId yang sama sesudah pindah: laporan yang sama, jumlah laporan 1', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    const input = payload('bu-b', [unit({ itemId: 'i-b' })]);
    const first = await create(BOTH, input);
    const again = await create(BOTH, input);
    expect(again.id).toBe(first.id);
    expect(await reportCount()).toBe(1);
  });

  test('satu laporan berisi baris A dan baris B: pelaku per unit benar', async () => {
    const dto = await create(
      BOTH,
      payload('bu-a', [
        unit({ serial: 'DARI-A', recorder: await proofOfWriter() }),
        unit({ serial: 'DARI-B' }),
      ]),
    );
    const [fromA, fromSaver] = await Promise.all(
      dto.units.map((u: Json) => eventsOf(u.serialId as string)),
    );
    expect(fromA?.at(-1)?.actor).toBe('Ani Pencatat');
    expect(fromA?.at(-1)?.data.savedBy).toBeDefined();
    expect(fromSaver?.at(-1)?.actor).not.toBe('Ani Pencatat');
    expect(fromSaver?.at(-1)?.data.savedBy).toBeUndefined();
  });

  test('B menyimpan baris A di BU yang tak terbaca B: laporan dikembalikan, bukan NOT_FOUND', async () => {
    const input = payload('bu-a', [unit({ recorder: await proofOfWriter() })]);
    const dto = await create(B, input);
    expect(dto.number).toMatch(/^LP\/A\//);
    expect((await create(B, input)).id).toBe(dto.id);
    expect((await all('SELECT created_by FROM serial_reports'))[0].created_by).toBe(B);
  });

  test('existing di BU lain: CONFLICT, BU tidak berubah', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    const out = await call(
      BOTH,
      'serialReports.create',
      payload('bu-b', [
        { kind: 'existing', serialId: 'sn1', serial: 'AB12', unitNote: '', unitPhotoIds: [] },
      ]),
    );
    expect(out.error?.code).toBe('CONFLICT');
    expect(await serialOf('sn1')).toMatchObject({ bu_id: 'bu-a', status: 'good' });
  });

  test('serial lahir dari laporan, dihapus, dihidupkan, dilaporkan, dikeluarkan: tetap hidup dan good', async () => {
    const born = await create(W, payload('bu-a', [unit(), unit({ serial: 'LAIN-1' })]));
    const serialId = born.units[0].serialId as string;
    await remove(born.id, serialId);
    expect((await serialOf(serialId)).deleted_at).not.toBe('');

    const saved = await call(W, 'serials.saveBatch', {
      rows: [
        {
          clientId: crypto.randomUUID(),
          serial: 'AB12',
          itemId: 'i-a1',
          buId: 'bu-a',
          testDate: TODAY,
          locationId: 'loc-sby',
          sample: false,
          note: '',
          stickers: [],
        },
      ],
    });
    expect(saved.data.results[0]).toMatchObject({ result: 'rechecked', id: serialId });

    const second = await create(
      W,
      payload('bu-a', [
        { kind: 'existing', serialId, serial: 'AB12', unitNote: '', unitPhotoIds: [] },
        unit({ serial: 'LAIN-2' }),
      ]),
    );
    // Urutan unit mengikuti nomor kasus, bukan urutan kiriman.
    expect(second.units.find((u: Json) => u.serialId === serialId).bornFromReport).toBe(false);
    await remove(second.id, serialId);
    expect(await serialOf(serialId)).toMatchObject({ deleted_at: '', status: 'good' });
  });

  test('Rusak di A, Tidak lolos di BU B, dikeluarkan: kembali Rusak dan tetap di BU B', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12', status: 'broken' });
    const dto = await create(
      BOTH,
      payload('bu-b', [unit({ itemId: 'i-b' }), unit({ serial: 'LAIN-1', itemId: 'i-b' })]),
    );
    await remove(dto.id, 'sn1', BOTH);
    expect(await serialOf('sn1')).toMatchObject({
      bu_id: 'bu-b',
      status: 'broken',
      open_case_id: '',
      deleted_at: '',
    });
    const [last] = await all(
      "SELECT changes_json FROM serial_events WHERE serial_id = 'sn1' ORDER BY seq DESC LIMIT 1",
    );
    expect(JSON.parse(last.changes_json)).toEqual([
      { field: 'status', from: 'Dilaporkan', to: 'Rusak' },
    ]);
  });

  test('terhapus saat Rusak, hidup lewat laporan, dikeluarkan: Lolos (catatan hidup mulai dari Lolos)', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12', status: 'broken' });
    await softDelete('sn1');
    const dto = await create(W, payload('bu-a', [unit(), unit({ serial: 'LAIN-1' })]));
    await remove(dto.id, 'sn1');
    expect(await serialOf('sn1')).toMatchObject({ status: 'good', deleted_at: '' });
  });

  test('halaman publik laporan, PDF, dan halaman hasil QC tidak memuat nama penyimpan', async () => {
    const admin = (await loadUserContext(env, 'admin@gmail.com')) as UserContext;
    const form = await saveQcForm(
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
        itemIds: ['i-a1'],
      },
      admin,
    );
    const dto = await create(
      B,
      payload('bu-a', [
        unit({
          recorder: await proofOfWriter(),
          qcForm: {
            versionId: form.versionId,
            answers: { a: 'gores' },
            verdict: 'fail',
            failNote: 'gores',
          },
        }),
      ]),
    );
    const fetchPublic = async (path: string): Promise<string> => {
      const response = await app.request(
        `https://qc.test/api/public${path}`,
        {},
        { ...env, clientIp: '203.0.113.7' },
      );
      expect(response.status).toBe(200);
      return response.text();
    };
    const page = await fetchPublic(
      `/serial-reports/${await signReportTokenV2(env.SESSION_SECRET, dto.id)}`,
    );
    expect(page).toContain('Ani Pencatat');
    expect(page).not.toContain('Budi Penyimpan');

    const [result] = await all('SELECT id, public_token FROM serial_qc_results');
    expect(await fetchPublic(`/qc-results/${result.public_token}`)).not.toContain('Budi Penyimpan');
    const record = await findQcResult(env.DB, result.id);
    if (!record) throw new Error('hasil QC tidak ada');
    const view = JSON.stringify(await loadQcResultView(env, record));
    expect(view).not.toContain('Budi Penyimpan');
  });
});

async function softDelete(id: string): Promise<void> {
  for (const [table, key] of [
    ['serials', 'id'],
    ['serial_numbers', 'serial_id'],
  ]) {
    await env.DB.prepare(`UPDATE ${table} SET deleted_at = ?, deleted_by = ? WHERE ${key} = ?`)
      .bind(DELETED_AT, W, id)
      .run();
  }
}
const liveCount = async (): Promise<number> =>
  Number((await all("SELECT COUNT(*) AS n FROM serials WHERE deleted_at = ''"))[0].n);

describe('pengambilalihan lewat laporan: penjaga', () => {
  test('terhapus dengan laporan terbuka: CONFLICT, tak ada yang berubah', async () => {
    const first = await create(W, payload('bu-a', [unit()]));
    const serialId = first.units[0].serialId as string;
    await softDelete(serialId);
    const out = await call(W, 'serialReports.create', payload('bu-a', [unit()]));
    expect(out.error?.code).toBe('CONFLICT');
    expect((await serialOf(serialId)).deleted_at).toBe(DELETED_AT);
    expect(await reportCount()).toBe(1);
    expect(await liveCount()).toBe(0);
  });

  test('clientId unit yang mengambil alih tak bisa menghidupkan serial yang dihapus lagi', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    await softDelete('sn1');
    const second = unit();
    const taken = await create(W, payload('bu-a', [second]));
    expect(taken.units[0].serialId).toBe('sn1');
    await env.DB.prepare('UPDATE serial_cases SET closed_on = ? WHERE report_id = ?')
      .bind(TODAY, taken.id)
      .run();
    await softDelete('sn1');

    const saved = await call(W, 'serials.saveBatch', {
      rows: [
        {
          clientId: second.clientId,
          serial: 'AB12',
          itemId: 'i-a1',
          buId: 'bu-a',
          testDate: TODAY,
          locationId: 'loc-sby',
          sample: false,
          note: '',
          stickers: [],
        },
      ],
    });
    expect(saved.data.results[0]).toMatchObject({ result: 'invalid' });
    const reported = await call(W, 'serialReports.create', payload('bu-a', [second]));
    expect(reported.error?.code).toBe('CONFLICT');
    expect((await serialOf('sn1')).deleted_at).toBe(DELETED_AT);
  });

  test('pengambilalihan unit pair berstiker: stok dipotong sekali, kedua nomor hidup', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
    await env.DB.prepare(
      "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, '')",
    ).run();
    await seedSerial(env, { id: 'sn1', serial: 'AB12', serial2: 'CD34' });
    await softDelete('sn1');
    await create(
      W,
      payload('bu-a', [unit({ serial2: 'CD34', stickers: [{ stickerId: 's1', qty: 1 }] })]),
    );
    const [stock] = await all("SELECT qty FROM sticker_stock WHERE sticker_id = 's1'");
    expect(Number(stock.qty)).toBe(9);
    expect(
      await all(
        "SELECT slot, serial FROM serial_numbers WHERE serial_id = 'sn1' AND deleted_at = '' ORDER BY slot",
      ),
    ).toMatchObject([{ serial: 'AB12' }, { serial: 'CD34' }]);
  });

  test('dua laporan serentak atas serial terhapus yang sama: satu berhasil, satu CONFLICT', async () => {
    await seedSerial(env, { id: 'sn1', serial: 'AB12' });
    await softDelete('sn1');
    const results = await Promise.all(
      [W, BOTH].map((email) => call(email, 'serialReports.create', payload('bu-a', [unit()]))),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)?.error.code).toBe('CONFLICT');
    expect(await liveCount()).toBe(1);
    expect(await reportCount()).toBe(1);
  });

  test('addUnits mengabaikan recorder: pelaku dan izin = penyimpan', async () => {
    const report = await create(BOTH, payload('bu-a', [unit({ serial: 'AWAL-1' })]));
    const add = (email: string, over: Record<string, unknown>) =>
      call(email, 'serialReports.addUnits', {
        id: report.id,
        clientId: crypto.randomUUID(),
        occurredOn: TODAY,
        note: 'Susulan',
        units: [unit(over)],
      });
    const recorder = await proofOfWriter();
    expect((await add(B, { recorder })).ok).toBe(false);
    const added = await add(BOTH, { recorder });
    expect(added.error).toBeUndefined();
    const last = (await eventsOf(added.data.units[1].serialId)).at(-1);
    expect(last?.actor).not.toBe('Ani Pencatat');
    expect(last?.data.savedBy).toBeUndefined();
  });
});
