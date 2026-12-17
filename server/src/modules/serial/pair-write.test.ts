// Serial pair (tahap P1, tugas 3): penulisan satu unit dengan dua nomor lewat saveBatch, update, cek ulang, dan lapor.
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const W = SERIAL_USERS.writer;
const call = async (id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, W, id, input)) as CallOut;

let counter = 0;
const cid = () => `cid${String(++counter).padStart(8, '0')}-0000-4000-8000-000000000000`;

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    clientId: cid(),
    serial: 'PA1',
    itemId: 'i-a1',
    buId: 'bu-a',
    testDate: '2026-11-01',
    locationId: 'loc-sby',
    sample: false,
    note: '',
    ...overrides,
  };
}
const save = (rows: Record<string, unknown>[]) => call('serials.saveBatch', { rows });
const resultsOf = (out: CallOut): Json[] => (out.data as Json).results;

const stockOf = async (stickerId: string): Promise<number> =>
  Number(
    (
      await env.DB.prepare(
        "SELECT qty FROM sticker_stock WHERE sticker_id = ? AND location_id = 'loc-sby'",
      )
        .bind(stickerId)
        .first<{ qty: number | string }>()
    )?.qty ?? 0,
  );
const numbersOf = async (serialId: string): Promise<{ slot: number; serial: string }[]> =>
  (
    await env.DB.prepare(
      'SELECT slot, serial FROM serial_numbers WHERE serial_id = ? ORDER BY slot',
    )
      .bind(serialId)
      .all<{ slot: number | string; serial: string }>()
  ).results.map((entry) => ({ slot: Number(entry.slot), serial: entry.serial }));
const countSerials = async (): Promise<number> =>
  Number(
    (await env.DB.prepare('SELECT COUNT(*) AS n FROM serials').first<{ n: number | string }>())
      ?.n ?? 0,
  );

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
  // Item berpasangan: i-a1 (BU A).
  await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
  await env.DB.prepare(
    "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 10, '')",
  ).run();
});

describe('saveBatch: unit berpasangan', () => {
  test('pair lengkap = satu catatan, dua baris serial_numbers, stok stiker terpotong sekali', async () => {
    const out = await save([row({ serial2: 'PA2', stickers: [{ stickerId: 's1', qty: 1 }] })]);
    const [result] = resultsOf(out);
    expect(result.result).toBe('created');
    expect(await countSerials()).toBe(1);
    expect(await numbersOf(result.id)).toEqual([
      { slot: 1, serial: 'PA1' },
      { slot: 2, serial: 'PA2' },
    ]);
    expect(await stockOf('s1')).toBe(9);
  });

  test('tanpa serial2 pada item pair = invalid dengan pesan jelas', async () => {
    const [result] = resultsOf(await save([row()]));
    expect(result.result).toBe('invalid');
    expect(result.message).toBe('Item ini berpasangan: isi serial ke-2');
    expect(await countSerials()).toBe(0);
  });

  test('serial2 pada item bernomor satu ditolak', async () => {
    const [result] = resultsOf(await save([row({ itemId: 'i-a2', serial2: 'PA2' })]));
    expect(result.result).toBe('invalid');
    expect(await countSerials()).toBe(0);
  });

  test('serial2 sama dengan serial (juga beda format MAC) ditolak', async () => {
    const [same] = resultsOf(await save([row({ serial2: 'PA1' })]));
    expect(same.result).toBe('invalid');
    const [mac] = resultsOf(
      await save([row({ serial: 'AA:BB:CC:DD:EE:01', serial2: 'aabbccddee01' })]),
    );
    expect(mac.result).toBe('invalid');
    expect(await countSerials()).toBe(0);
  });

  test('nomor ke-2 sudah dipakai unit hidup lain = duplicate yang menyebut nomornya', async () => {
    await seedSerial(env, { id: 'sn-x', serial: 'PX1', serial2: 'PA2' });
    const [result] = resultsOf(await save([row({ serial2: 'PA2' })]));
    expect(result.result).toBe('duplicate');
    expect(result.message).toContain('PA2');
    expect(await countSerials()).toBe(1);
  });

  test('dua nomor milik dua unit berbeda pada satu baris = galat jelas', async () => {
    await seedSerial(env, { id: 'sn-x', serial: 'PX1', itemId: 'i-a1' });
    await seedSerial(env, { id: 'sn-y', serial: 'PY1', itemId: 'i-a1' });
    const [result] = resultsOf(await save([row({ serial: 'PX1', serial2: 'PY1' })]));
    expect(result.result).toBe('invalid');
    expect(result.message).toBe('Dua nomor ini milik unit berbeda');
  });

  test('cek ulang dengan SN 2 yang bukan milik unit ditolak; SN 2 milik unit lolos', async () => {
    await seedSerial(env, { id: 'sn-x', serial: 'PX1', serial2: 'PX2', itemId: 'i-a1' });
    await seedSerial(env, { id: 'sn-y', serial: 'PY1', itemId: 'i-a1' });
    const [wrong] = resultsOf(await save([row({ serial: 'PX1', serial2: 'PZ9' })]));
    expect(wrong.result).toBe('invalid');
    expect(wrong.message).toBe('Nomor tidak cocok dengan unit yang sudah ada');
    // Unit yang belum punya SN 2: nomor baru lewat Catat juga ditolak (dilengkapi lewat Ubah data).
    const [empty] = resultsOf(await save([row({ serial: 'PY1', serial2: 'PZ8' })]));
    expect(empty.result).toBe('invalid');
    expect(empty.message).toBe('Nomor tidak cocok dengan unit yang sudah ada');
    const [ok] = resultsOf(await save([row({ serial: 'PX1', serial2: 'PX2' })]));
    expect(ok.result).toBe('rechecked');
    const numbers = await env.DB.prepare('SELECT COUNT(*) AS n FROM serial_numbers').first<{
      n: number | string;
    }>();
    expect(Number(numbers?.n)).toBe(3);
  });

  test('kirim ulang clientId yang sama idempoten', async () => {
    const one = row({ serial2: 'PA2' });
    const [first] = resultsOf(await save([one]));
    const [again] = resultsOf(await save([one]));
    expect(first.result).toBe('created');
    expect(again.result).toBe('created');
    expect(again.id).toBe(first.id);
    expect(await countSerials()).toBe(1);
  });

  test('clientId sama dengan serial2 berbeda bukan kiriman ulang: baris tidak valid, nomor tak berubah', async () => {
    const one = row({ serial2: 'PA2' });
    const [first] = resultsOf(await save([one]));
    const [other] = resultsOf(await save([{ ...one, serial2: 'PA3' }]));
    expect(other.result).toBe('invalid');
    expect(other.message).toBe('Baris tidak valid');
    expect(await numbersOf(first.id)).toEqual([
      { slot: 1, serial: 'PA1' },
      { slot: 2, serial: 'PA2' },
    ]);
    expect(await countSerials()).toBe(1);
  });

  test('dua penyimpanan serentak berbagi satu nomor: tepat satu berhasil, tanpa unit setengah jadi', async () => {
    const [a, b] = await Promise.all([
      save([row({ serial: 'SH1', serial2: 'SH2' })]),
      save([row({ serial: 'SH3', serial2: 'SH1' })]),
    ]);
    const statuses = [resultsOf(a)[0].result, resultsOf(b)[0].result].sort();
    expect(statuses.filter((s) => s === 'created')).toHaveLength(1);
    expect(await countSerials()).toBe(1);
    const nums = await env.DB.prepare('SELECT COUNT(*) AS n FROM serial_numbers').first<{
      n: number | string;
    }>();
    expect(Number(nums?.n)).toBe(2);
  });
});

describe('cek ulang lewat nomor mana pun', () => {
  test('mencatat SN 2 yang sudah ada = cek ulang unit itu, tanpa mewajibkan nomor ke-2', async () => {
    await seedSerial(env, { id: 'sn-x', serial: 'PX1', serial2: 'PX2', itemId: 'i-a1' });
    const [result] = resultsOf(await save([row({ serial: 'PX2', stickers: [] })]));
    expect(result.result).toBe('rechecked');
    expect(result.id).toBe('sn-x');
    expect(await countSerials()).toBe(1);
  });
});

describe('dua baris untuk satu unit dalam satu simpan', () => {
  const recheckEvents = async (serialId: string): Promise<number> =>
    Number(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM serial_events WHERE serial_id = ? AND type = 'recheck'",
        )
          .bind(serialId)
          .first<{ n: number | string }>()
      )?.n ?? 0,
    );

  test('nomor 1 dan nomor 2 unit lama di dua baris: baris kedua duplicate, satu kejadian, stok terpotong sekali', async () => {
    await seedSerial(env, { id: 'sn-x', serial: 'PX1', serial2: 'PX2', itemId: 'i-a1' });
    const picks = { stickers: [{ stickerId: 's1', qty: 1 }] };
    const [first, second] = resultsOf(
      await save([row({ serial: 'PX1', ...picks }), row({ serial: 'PX2', ...picks })]),
    );
    expect(first.result).toBe('rechecked');
    expect(second.result).toBe('duplicate');
    expect(second.message).toContain('baris lain');
    expect(await recheckEvents('sn-x')).toBe(1);
    expect(await stockOf('s1')).toBe(9);
  });

  test('kirim ulang batch yang sama (dua baris unit sama): baris kedua tetap ditolak, tanpa kejadian dan potongan stok baru', async () => {
    await seedSerial(env, { id: 'sn-r', serial: 'PR1', serial2: 'PR2', itemId: 'i-a1' });
    const picks = { stickers: [{ stickerId: 's1', qty: 1 }] };
    const rows = [row({ serial: 'PR1', ...picks }), row({ serial: 'PR2', ...picks })];
    const [first, second] = resultsOf(await save(rows));
    expect(first.result).toBe('rechecked');
    expect(second.result).toBe('duplicate');
    // Respons hilang, klien mengirim ulang batch yang sama persis (clientId sama).
    const [again1, again2] = resultsOf(await save(rows));
    expect(again1.result).toBe('rechecked');
    expect(again2.result).toBe('duplicate');
    expect(await recheckEvents('sn-r')).toBe(1);
    expect(await stockOf('s1')).toBe(9);
  });

  test('unit baru dan baris berikutnya yang memakai nomor pasangannya: tidak ada kejadian cek ulang tambahan', async () => {
    const [created, again] = resultsOf(
      await save([row({ serial: 'NW1', serial2: 'NW2' }), row({ serial: 'NW2', stickers: [] })]),
    );
    expect(created.result).toBe('created');
    expect(again.result).toBe('duplicate');
    expect(await recheckEvents(created.id)).toBe(0);
  });
});

describe('update: nomor ke-2', () => {
  async function stampOf(id: string): Promise<string> {
    const found = await env.DB.prepare('SELECT updated_at FROM serials WHERE id = ?')
      .bind(id)
      .first<{ updated_at: string }>();
    return found?.updated_at ?? '';
  }
  const editBody = (id: string, expectedUpdatedAt: string, extra: Record<string, unknown>) => ({
    id,
    expectedUpdatedAt,
    serial: 'PU1',
    itemId: 'i-a1',
    testDate: '2026-11-01',
    sample: false,
    note: '',
    locationId: 'loc-sby',
    ...extra,
  });

  test('mengisi nomor ke-2 pada unit lama bernomor satu', async () => {
    await seedSerial(env, { id: 'sn-u', serial: 'PU1', itemId: 'i-a1' });
    const out = await call(
      'serials.update',
      editBody('sn-u', await stampOf('sn-u'), { serial2: 'PU2' }),
    );
    expect(out.ok).toBe(true);
    expect(out.data.serial2).toBe('PU2');
    expect(await numbersOf('sn-u')).toEqual([
      { slot: 1, serial: 'PU1' },
      { slot: 2, serial: 'PU2' },
    ]);
  });

  test('menghapus nomor ke-2 ditolak', async () => {
    await seedSerial(env, { id: 'sn-u', serial: 'PU1', serial2: 'PU2', itemId: 'i-a1' });
    const out = await call(
      'serials.update',
      editBody('sn-u', await stampOf('sn-u'), { serial2: '' }),
    );
    expect(out.ok).toBe(false);
    expect(await numbersOf('sn-u')).toHaveLength(2);
  });

  test('menukar SN 1 dan SN 2 pada unit yang sama berhasil tanpa bentrok indeks', async () => {
    await seedSerial(env, { id: 'sn-u', serial: 'PU1', serial2: 'PU2', itemId: 'i-a1' });
    const out = await call(
      'serials.update',
      editBody('sn-u', await stampOf('sn-u'), { serial: 'PU2', serial2: 'PU1' }),
    );
    expect(out.ok).toBe(true);
    expect(out.data.serial).toBe('PU2');
    expect(out.data.serial2).toBe('PU1');
    expect(await numbersOf('sn-u')).toEqual([
      { slot: 1, serial: 'PU2' },
      { slot: 2, serial: 'PU1' },
    ]);
    const parent = await env.DB.prepare("SELECT serial FROM serials WHERE id = 'sn-u'").first<{
      serial: string;
    }>();
    expect(parent?.serial).toBe('PU2');
  });

  test('putar nomor: SN 1 menjadi nomor lama SN 2 dan SN 2 menjadi nomor baru (PU1/PU2 -> PU2/PU3)', async () => {
    await seedSerial(env, { id: 'sn-u', serial: 'PU1', serial2: 'PU2', itemId: 'i-a1' });
    const out = await call(
      'serials.update',
      editBody('sn-u', await stampOf('sn-u'), { serial: 'PU2', serial2: 'PU3' }),
    );
    expect(out.ok).toBe(true);
    expect(await numbersOf('sn-u')).toEqual([
      { slot: 1, serial: 'PU2' },
      { slot: 2, serial: 'PU3' },
    ]);
    const parent = await env.DB.prepare("SELECT serial FROM serials WHERE id = 'sn-u'").first<{
      serial: string;
    }>();
    expect(parent?.serial).toBe('PU2');
  });

  test('putar nomor: SN 2 menjadi nomor lama SN 1 dan SN 1 menjadi nomor baru (PU1/PU2 -> PU3/PU1)', async () => {
    await seedSerial(env, { id: 'sn-u', serial: 'PU1', serial2: 'PU2', itemId: 'i-a1' });
    const out = await call(
      'serials.update',
      editBody('sn-u', await stampOf('sn-u'), { serial: 'PU3', serial2: 'PU1' }),
    );
    expect(out.ok).toBe(true);
    expect(await numbersOf('sn-u')).toEqual([
      { slot: 1, serial: 'PU3' },
      { slot: 2, serial: 'PU1' },
    ]);
  });

  test('mengganti nomor ke-2 dengan nomor unit lain = CONFLICT', async () => {
    await seedSerial(env, { id: 'sn-u', serial: 'PU1', serial2: 'PU2', itemId: 'i-a1' });
    await seedSerial(env, { id: 'sn-o', serial: 'PO1' });
    const out = await call(
      'serials.update',
      editBody('sn-u', await stampOf('sn-u'), { serial2: 'PO1' }),
    );
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe('CONFLICT');
  });
});

describe('reportNew', () => {
  const body = (extra: Record<string, unknown>) => ({
    serial: 'RP1',
    itemId: 'i-a1',
    buId: 'bu-a',
    locationId: 'loc-sby',
    message: 'rusak',
    occurredOn: '2026-11-01',
    ...extra,
  });

  test('item pair tanpa serial2 ditolak; dengan serial2 tersimpan dua nomor', async () => {
    const bad = await call('serials.reportNew', body({}));
    expect(bad.ok).toBe(false);
    const good = await call('serials.reportNew', body({ serial2: 'RP2' }));
    expect(good.ok).toBe(true);
    expect(await numbersOf(good.data.id)).toEqual([
      { slot: 1, serial: 'RP1' },
      { slot: 2, serial: 'RP2' },
    ]);
  });
});

describe('pagar item berserial dua saat komit', () => {
  test('penurunan serial_count yang lebih dulu komit menggagalkan batch penyisipan unit pair', async () => {
    const { insertSerialStmts } = await import('./repo');
    // Item diturunkan ke 1 serial SESUDAH penulis memeriksanya tetapi SEBELUM batch komit.
    await env.DB.prepare("UPDATE items SET serial_count = 1 WHERE id = 'i-a1'").run();
    const stmts = insertSerialStmts(env.DB, {
      id: 'sn-race',
      clientId: cid(),
      buId: 'bu-a',
      serial: 'RC1',
      serial2: 'RC2',
      itemId: 'i-a1',
      testDate: '2026-11-01',
      sample: false,
      note: '',
      locationId: 'loc-sby',
      status: 'good',
      openCaseId: '',
      now: '2026-11-14T03:00:00.000Z',
      actorEmail: W,
    });
    await expect(env.DB.batch(stmts)).rejects.toBeDefined();
    expect(await countSerials()).toBe(0);
  });

  test('menurunkan serial_count dan mencatat unit pair serentak: tak pernah menghasilkan unit 2 nomor pada item satu nomor', async () => {
    const itemCall = (id: string, input: unknown) => restCall(env, 'admin@gmail.com', id, input);
    const current = (await itemCall('items.get', { id: 'i-a1' })) as CallOut;
    const item = current.data as Json;
    const [downgrade, record] = await Promise.all([
      itemCall('items.save', {
        id: 'i-a1',
        brandId: item.brandId,
        model: item.model,
        businessUnitIds: item.businessUnitIds ?? item.businessUnits?.map((b: Json) => b.id),
        serialCount: 1,
        stickerPhotos: [],
        expectedUpdatedAt: item.updatedAt,
      }),
      save([row({ serial: 'CC1', serial2: 'CC2' })]),
    ]);
    const unitPaired =
      Number(
        (
          await env.DB.prepare(
            "SELECT COUNT(*) AS n FROM serial_numbers WHERE slot = 2 AND deleted_at = ''",
          ).first<{ n: number | string }>()
        )?.n ?? 0,
      ) > 0;
    const count = Number(
      (
        await env.DB.prepare("SELECT serial_count FROM items WHERE id = 'i-a1'").first<{
          serial_count: number | string;
        }>()
      )?.serial_count ?? 0,
    );
    // Invarian: unit berpasangan hidup hanya bila item masih berserial dua.
    if (unitPaired) expect(count).toBe(2);
    // Salah satu pihak harus kalah (tidak boleh keduanya sukses).
    const downgraded = (downgrade as CallOut).ok;
    const recorded = resultsOf(record)[0]?.result === 'created';
    expect(downgraded && recorded).toBe(false);
  });

  test('memulihkan unit pair yang terhapus ditolak setelah item diturunkan ke satu nomor', async () => {
    const [created] = resultsOf(await save([row({ serial: 'RS1', serial2: 'RS2' })]));
    await seedRole(env, { id: 'r-mgr', name: 'Kelola Serial', permissions: { serial: 'manage' } });
    await seedUser(env, {
      id: 'u-mgr',
      email: 'kelola-pair@gmail.com',
      buAssignments: [{ buId: null, roleIds: ['r-mgr'] }],
    });
    const manager = 'kelola-pair@gmail.com';
    const removed = (await restCall(env, manager, 'serials.remove', {
      id: created.id,
    })) as CallOut;
    expect(removed.ok).toBe(true);
    await env.DB.prepare("UPDATE items SET serial_count = 1 WHERE id = 'i-a1'").run();
    const updatedAt = (
      await env.DB.prepare('SELECT updated_at FROM serials WHERE id = ?')
        .bind(created.id)
        .first<{ updated_at: string }>()
    )?.updated_at;
    const restored = (await restCall(env, manager, 'serials.restore', {
      id: created.id,
      expectedUpdatedAt: updatedAt,
    })) as CallOut;
    expect(restored.ok).toBe(false);
    expect(restored.error?.code).toBe('CONFLICT');
  });
});
