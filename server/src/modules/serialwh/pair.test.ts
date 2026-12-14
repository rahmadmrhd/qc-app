import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { ENV } from '@server-test/handover-env';
import { restCall } from '@server-test/rest-call';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { seedWarehouseWorld, WH_USERS } from './handover-test-env';

setDefaultTimeout(60_000);

// Serial pair di Keluar Gudang (keputusan pemilik 2026-12-13): satu baris = satu unit, nomor mana pun menemukan unitnya.

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-14T03:00:00.000Z'));
  await seedWarehouseWorld(env);
  await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-ax300'").run();
});

const fresh = (serial: string, serial2?: string) => ({
  kind: 'new' as const,
  clientId: crypto.randomUUID(),
  serial,
  ...(serial2 !== undefined ? { serial2 } : {}),
  locationId: ENV.locA,
  testDate: '2026-12-14',
});

function header(total: number, over: Record<string, unknown> = {}) {
  return {
    mode: 'note',
    boxStart: 1,
    boxSize: 2,
    dispatchedOn: '2026-12-14',
    orderNumber: '',
    buId: 'bu-a',
    customerName: '',
    itemId: 'i-ax300',
    note: '',
    handoverIds: [] as string[],
    total,
    chunkSize: 200,
    ...over,
  };
}

const submit = (
  rows: unknown[],
  over: { header?: Record<string, unknown>; clientId?: string } = {},
) =>
  restCall(env, WH_USERS.wh, 'serialWarehouse.submit', {
    clientId: over.clientId ?? crypto.randomUUID(),
    chunkIndex: 0,
    header: header(rows.length, over.header),
    rows,
  }) as Promise<Json>;

const call = (id: string, input: unknown) => restCall(env, WH_USERS.wh, id, input) as Promise<Json>;

const count = async (sql: string): Promise<number> =>
  Number((await env.DB.prepare(sql).first<{ n: number | string }>())?.n ?? 0);

describe('Keluar Gudang serial pair', () => {
  test('unit baru item pair wajib dua nomor; satu baris membuat satu unit dua nomor', async () => {
    const out = await submit([fresh('PA-1', 'PB-1'), fresh('PA-2', 'PB-2')]);
    expect(out.ok).toBe(true);
    expect(out.data.created).toBe(2);
    expect(out.data.serials).toEqual(['PA-1', 'PA-2']);
    expect(out.data.serials2).toEqual(['PB-1', 'PB-2']);
    expect(await count('SELECT COUNT(*) AS n FROM serials')).toBe(2);
    expect(await count('SELECT COUNT(*) AS n FROM serial_numbers')).toBe(4);
    // Satu baris pengeluaran per unit, jadi hitungan dan kardus (isi 2 per kardus) menghitung UNIT.
    expect(await count('SELECT COUNT(*) AS n FROM warehouse_dispatch_serials')).toBe(2);
    const detail = await call('serialWarehouse.dispatchSerials', { id: out.data.dispatchId });
    expect(
      detail.data.items.map((i: Json) => [i.serial, i.serial2, i.boxNumber, i.boxCount]),
    ).toEqual([
      ['PA-1', 'PB-1', 1, 2],
      ['PA-2', 'PB-2', 1, 2],
    ]);
  });

  test('item pair tanpa serial ke-2 ditolak jelas per baris (rows.N), tidak jadi unit satu nomor', async () => {
    const out = await submit([fresh('OK-1', 'OK-2'), fresh('LONE-1')]);
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe('VALIDATION');
    expect(out.error.fields['rows.1']).toContain('LONE-1');
    expect(await count('SELECT COUNT(*) AS n FROM serials')).toBe(0);
  });

  test('item bukan pair menolak serial ke-2', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 1 WHERE id = 'i-ax300'").run();
    const out = await submit([fresh('SOLO-1', 'SOLO-2')]);
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe('VALIDATION');
    expect(out.error.fields['rows.0']).toBeDefined();
  });

  test('nomor sama di dua baris atau SN 1 = SN 2 ditolak', async () => {
    const same = await submit([fresh('DUP-A', 'DUP-A')]);
    expect(same.ok).toBe(false);
    const cross = await submit([fresh('X-1', 'X-2'), fresh('X-2', 'X-3')]);
    expect(cross.ok).toBe(false);
    expect(cross.error.fields['rows.1']).toContain('X-2');
  });

  test('scan nomor mana pun menemukan unit; daftar berawalan mencocokkan kedua nomor', async () => {
    await submit([fresh('FIND-A', 'FIND-B')]);
    for (const probe of ['FIND-A', 'FIND-B']) {
      const out = await call('serialWarehouse.lookup', { serials: [probe] });
      expect(out.data.found).toHaveLength(1);
      expect(out.data.found[0]).toMatchObject({ serial: 'FIND-A', serial2: 'FIND-B' });
    }
    const both = await call('serialWarehouse.lookup', { serials: ['FIND-A', 'FIND-B'] });
    expect(both.data.found).toHaveLength(1);
    const list = await call('serialWarehouse.serials', { itemId: 'i-ax300', query: 'FIND-B' });
    expect(list.data.items.map((i: Json) => [i.serial, i.serial2])).toEqual([['FIND-A', 'FIND-B']]);
  });

  test('unit yang sudah ada dicatat ulang lewat nomor mana pun tanpa membuat unit baru', async () => {
    await submit([fresh('RE-A', 'RE-B')]);
    const unit = await env.DB.prepare("SELECT id FROM serials WHERE serial = 'RE-A'").first<Json>();
    const again = await submit([{ kind: 'existing', serialId: unit.id.trim(), serial: 'RE-A' }]);
    expect(again.ok).toBe(true);
    expect(again.data.serials).toEqual(['RE-A']);
    expect(again.data.serials2).toEqual(['RE-B']);
    // Baris baru dengan nomor ke-2 milik unit itu juga mengenali unitnya.
    const byTwo = await submit([fresh('RE-B', 'RE-A')]);
    expect(byTwo.ok).toBe(true);
    expect(byTwo.data.created).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM serials')).toBe(1);
  });

  test('dua nomor milik unit berbeda dilewati dengan alasan jelas', async () => {
    await submit([fresh('U1-A', 'U1-B'), fresh('U2-A', 'U2-B')]);
    const out = await submit([fresh('U1-A', 'U2-A'), fresh('OK-A', 'OK-B')]);
    expect(out.ok).toBe(true);
    expect(out.data.skipped).toEqual([
      { serial: 'U1-A', reason: 'Dua nomor ini milik unit berbeda' },
    ]);
    expect(out.data.created).toBe(1);
  });

  test('mode Penjualan: serial pair yang sudah tercatat WH dilewati lewat nomor mana pun', async () => {
    const first = await submit([fresh('SO-A', 'SO-B')], {
      header: {
        mode: undefined,
        boxStart: undefined,
        boxSize: undefined,
        orderNumber: 'SO-77',
        customerName: 'PT Maju',
      },
    });
    expect(first.ok).toBe(true);
    const second = await submit([fresh('SO-B', 'SO-A')], {
      header: {
        mode: undefined,
        boxStart: undefined,
        boxSize: undefined,
        orderNumber: 'SO-77',
        customerName: 'PT Maju',
      },
    });
    // Satu-satunya baris adalah unit yang sudah ada di SO itu: dilewati, dan tak ada yang dapat dicatat.
    expect(second.ok).toBe(false);
    expect(second.error.fields.rows).toContain('Sudah ada di SO ini');
  });

  test('stok stiker dipotong sekali per unit', async () => {
    const stickers = await call('serialWarehouse.submit', {
      clientId: crypto.randomUUID(),
      chunkIndex: 0,
      header: header(1),
      rows: [fresh('ST-A', 'ST-B')],
    });
    expect(stickers.ok).toBe(true);
    const events = await count(
      "SELECT COUNT(*) AS n FROM serial_events WHERE type = 'recorded' AND serial_id IN (SELECT id FROM serials WHERE serial = 'ST-A')",
    );
    expect(events).toBe(1);
  });

  test('salinan clipboard: unit pair = dua kolom bertab, apostrof pada sel berawalan rumus di slot mana pun', async () => {
    const out = await submit([
      fresh('=CMD-A', 'OK-B'),
      fresh('NORM-A', '+SUM-B'),
      fresh('PLAIN-A', 'PLAIN-B'),
    ]);
    expect(out.ok).toBe(true);
    const text = await call('serialWarehouse.copyText', { id: out.data.dispatchId });
    expect(text.data.count).toBe(3);
    expect(text.data.text).toBe("'=CMD-A\tOK-B\nNORM-A\t'+SUM-B\nPLAIN-A\tPLAIN-B");
  });

  test('kiriman ulang potongan yang sama idempoten', async () => {
    const clientId = crypto.randomUUID();
    const rows = [fresh('IDEM-A', 'IDEM-B')];
    const a = await submit(rows, { clientId });
    const b = await submit(rows, { clientId });
    expect(b.ok).toBe(true);
    expect(b.data.dispatchId).toBe(a.data.dispatchId);
    expect(b.data.serials2).toEqual(['IDEM-B']);
    expect(await count('SELECT COUNT(*) AS n FROM serials')).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM warehouse_dispatch_serials')).toBe(1);
  });

  test('opsi Item membawa serialCount 2 hanya untuk item pair', async () => {
    const out = await call('serialWarehouse.itemOptions', { ids: ['i-ax300'] });
    expect(out.data.items[0].serialCount).toBe(2);
    await env.DB.prepare("UPDATE items SET serial_count = 1 WHERE id = 'i-ax300'").run();
    const solo = await call('serialWarehouse.itemOptions', { ids: ['i-ax300'] });
    expect(solo.data.items[0].serialCount).toBeUndefined();
  });
});
