import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { brandIdOf, seedBrand, seedItem } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

let env: TestEnv;

async function seedEntry(
  id: string,
  number: string,
  buId: string,
  arrivedOn: string,
  rows: Array<{ serial: string; itemId: string; sku: string; cartonId?: string }>,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by) VALUES (?, ?, 'active', ?, ?, '', ?, ?, '', 'a.xlsx', ?, '2026-12-18T01:00:00.000Z', 'x@gmail.com', '2026-12-18T01:00:00.000Z', 'x@gmail.com', '', '')",
  )
    .bind(id, number, `cid-${id}`, arrivedOn, brandIdOf('Ubiquiti'), buId, rows.length)
    .run();
  for (const [index, row] of rows.entries()) {
    await env.DB.prepare(
      'INSERT INTO arrival_rows (id, entry_id, serial, sku, item_id, carton_id, seq, chunk_index) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
    )
      .bind(`${id}-r${index}`, id, row.serial, row.sku, row.itemId, row.cartonId ?? 'C1', index + 1)
      .run();
  }
}

beforeEach(async () => {
  env = await createTestEnv();
  await seedBusinessUnit(env, { id: 'bu-a', code: 'UNF', name: 'UniFi' });
  await seedBusinessUnit(env, { id: 'bu-b', code: 'MKT', name: 'MikroTik' });
  await seedBrand(env, 'Ubiquiti');
  await seedItem(env, { id: 'i-a', brand: 'Ubiquiti', model: 'U-A', businessUnitIds: ['bu-a'] });
  await seedItem(env, { id: 'i-b', brand: 'Ubiquiti', model: 'U-B', businessUnitIds: ['bu-b'] });
  await seedRole(env, { id: 'r-serial', name: 'Serial edit', permissions: { serial: 'edit' } });
  await seedRole(env, { id: 'r-wh', name: 'WH edit', permissions: { serialwh: 'edit' } });
  await seedRole(env, { id: 'r-arrival', name: 'Arrival view', permissions: { arrival: 'view' } });
  await seedUser(env, {
    id: 'u-serial',
    email: 'serial@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-serial'] }],
  });
  await seedUser(env, {
    id: 'u-wh',
    email: 'wh@gmail.com',
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-wh'] }],
  });
  await seedUser(env, {
    id: 'u-arr',
    email: 'arr@gmail.com',
    buAssignments: [
      { buId: 'bu-a', roleIds: ['r-arrival'] },
      { buId: 'bu-b', roleIds: ['r-arrival'] },
    ],
  });
  await seedEntry('e1', 'BM/UNF/2612-0001', 'bu-a', '2026-12-18', [
    { serial: 'SN1', itemId: 'i-a', sku: 'U-A', cartonId: 'C1' },
    { serial: 'SN2', itemId: 'i-a', sku: 'U-A', cartonId: 'C1' },
  ]);
  await seedEntry('e2', 'BM/MKT/2612-0001', 'bu-b', '2026-12-19', [
    { serial: 'SN3', itemId: 'i-b', sku: 'U-B', cartonId: 'C9' },
  ]);
});

describe('arrivals.checkSerials', () => {
  test('tipe beda -> pesan; tipe sama / serial tak dikenal -> ok; urutan masukan dipertahankan', async () => {
    const res = await restCall(env, 'serial@gmail.com', 'arrivals.checkSerials', {
      items: [
        { serial: 'sn1', itemId: 'i-b' },
        { serial: 'SN2', itemId: 'i-a' },
        { serial: 'NOPE', itemId: 'i-a' },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('gagal');
    const data = res.data as unknown as Array<{ ok: boolean; message?: string; serial: string }>;
    expect(data.map((d) => d.ok)).toEqual([true, true, true]);
  });

  test('item writable pemanggil + serial datang sebagai tipe lain -> pesan penuh', async () => {
    const res = await restCall(env, 'serial@gmail.com', 'arrivals.checkSerials', {
      items: [{ serial: 'sn1', itemId: 'i-a' }],
    });
    // SN1 datang sebagai i-a: cocok.
    if (!res.ok) throw new Error('gagal');
    expect((res.data as unknown as Array<{ ok: boolean }>)[0]?.ok).toBe(true);

    await seedItem(env, { id: 'i-c', brand: 'Ubiquiti', model: 'U-C', businessUnitIds: ['bu-a'] });
    const bad = await restCall(env, 'serial@gmail.com', 'arrivals.checkSerials', {
      items: [{ serial: 'sn1', itemId: 'i-c' }],
    });
    if (!bad.ok) throw new Error('gagal');
    const first = (bad.data as unknown as Array<{ ok: boolean; message?: string }>)[0];
    expect(first?.ok).toBe(false);
    expect(first?.message).toContain('U-A');
    expect(first?.message).toContain('BM/UNF/2612-0001');
    expect(first?.message).toContain('U-C');
  });

  test('item di luar BU tulis pemanggil tidak membocorkan tipe rujukan', async () => {
    // i-b hanya di bu-b; pemanggil hanya menulis di bu-a, dan SN1 belum tercatat sebagai serial.
    const res = await restCall(env, 'serial@gmail.com', 'arrivals.checkSerials', {
      items: [{ serial: 'SN1', itemId: 'i-b' }],
    });
    if (!res.ok) throw new Error('gagal');
    const first = (res.data as unknown as Array<{ ok: boolean; message?: string }>)[0];
    expect(first).toEqual({ serial: 'SN1', itemId: 'i-b', ok: true } as never);
  });

  test('serialwh edit diizinkan, arrival view saja ditolak, batas 100', async () => {
    await seedItem(env, { id: 'i-c', brand: 'Ubiquiti', model: 'U-C', businessUnitIds: ['bu-a'] });
    const wh = await restCall(env, 'wh@gmail.com', 'arrivals.checkSerials', {
      items: [{ serial: 'SN1', itemId: 'i-c' }],
    });
    if (!wh.ok) throw new Error('gagal');
    expect((wh.data as unknown as Array<{ ok: boolean }>)[0]?.ok).toBe(false);

    const denied = await restCall(env, 'arr@gmail.com', 'arrivals.checkSerials', {
      items: [{ serial: 'SN1', itemId: 'i-a' }],
    });
    expect(denied.ok).toBe(false);

    const many = await restCall(env, 'serial@gmail.com', 'arrivals.checkSerials', {
      items: Array.from({ length: 101 }, (_, i) => ({ serial: `S${i}`, itemId: 'i-a' })),
    });
    expect(many.ok).toBe(false);
  });
});

describe('arrivals.serials', () => {
  test('lintas entry, hanya BU yang boleh dibaca, urutan menurut groupBy, pencarian, kursor', async () => {
    const all = await restCall(env, 'arr@gmail.com', 'arrivals.serials', {});
    if (!all.ok) throw new Error('gagal');
    const page = all.data as {
      items: Array<{ serial: string; entryNumber: string }>;
      nextCursor: string | null;
    };
    // entry terbaru dulu (e2 19 Des), lalu e1
    expect(page.items.map((r) => r.serial)).toEqual(['SN3', 'SN1', 'SN2']);

    const byItem = await restCall(env, 'arr@gmail.com', 'arrivals.serials', {
      groupBy: 'item-entry',
    });
    if (!byItem.ok) throw new Error('gagal');
    expect((byItem.data as typeof page).items.map((r) => r.serial)).toEqual(['SN1', 'SN2', 'SN3']);

    const search = await restCall(env, 'arr@gmail.com', 'arrivals.serials', { q: 'sn2' });
    if (!search.ok) throw new Error('gagal');
    expect((search.data as typeof page).items.map((r) => r.serial)).toEqual(['SN2']);

    const p1 = await restCall(env, 'arr@gmail.com', 'arrivals.serials', { limit: 2 });
    if (!p1.ok) throw new Error('gagal');
    const d1 = p1.data as typeof page;
    expect(d1.items).toHaveLength(2);
    expect(d1.nextCursor).toBe('2');
    const p2 = await restCall(env, 'arr@gmail.com', 'arrivals.serials', {
      limit: 2,
      cursor: d1.nextCursor as string,
    });
    if (!p2.ok) throw new Error('gagal');
    expect((p2.data as typeof page).items.map((r) => r.serial)).toEqual(['SN2']);
    expect((p2.data as typeof page).nextCursor).toBeNull();
  });

  test('BU tanpa hak tidak terlihat; entry terhapus tidak muncul', async () => {
    await seedRole(env, { id: 'r-arr-a', name: 'Arr A', permissions: { arrival: 'view' } });
    await seedUser(env, {
      id: 'u-a-only',
      email: 'aonly@gmail.com',
      buAssignments: [{ buId: 'bu-a', roleIds: ['r-arr-a'] }],
    });
    const res = await restCall(env, 'aonly@gmail.com', 'arrivals.serials', {});
    if (!res.ok) throw new Error('gagal');
    expect(
      (res.data as { items: Array<{ serial: string }> }).items.map((r) => r.serial).sort(),
    ).toEqual(['SN1', 'SN2']);
    await env.DB.prepare(
      "UPDATE arrival_entries SET deleted_at = '2026-12-19T00:00:00.000Z' WHERE id = 'e1'",
    ).run();
    const after = await restCall(env, 'aonly@gmail.com', 'arrivals.serials', {});
    if (!after.ok) throw new Error('gagal');
    expect((after.data as { items: unknown[] }).items).toHaveLength(0);
  });
});

describe('arrivals.serialGroups dan arrivals.typeOptions', () => {
  type Groups = {
    items: Array<{ id: string; label: string; count: number }>;
    nextCursor: string | null;
  };
  async function call(method: 'arrivals.serialGroups', input: Record<string, unknown>) {
    const res = await restCall(env, 'arr@gmail.com', method, input);
    if (!res.ok) throw new Error(JSON.stringify(res));
    return res.data as Groups;
  }
  const brief = (g: Groups) => g.items.map((i) => [i.id, i.count]);

  test('dua urutan grup, anak, filter Tipe dan pencarian konsisten, kursor', async () => {
    expect(brief(await call('arrivals.serialGroups', {}))).toEqual([
      ['e2', 1],
      ['e1', 2],
    ]);
    expect(brief(await call('arrivals.serialGroups', { parentId: 'e1' }))).toEqual([['i-a', 2]]);
    expect(brief(await call('arrivals.serialGroups', { groupBy: 'item-entry' }))).toEqual([
      ['i-a', 2],
      ['i-b', 1],
    ]);
    expect(
      brief(await call('arrivals.serialGroups', { groupBy: 'item-entry', parentId: 'i-a' })),
    ).toEqual([['e1', 2]]);
    expect(brief(await call('arrivals.serialGroups', { itemIds: ['i-b'] }))).toEqual([['e2', 1]]);
    expect(brief(await call('arrivals.serialGroups', { q: 'sn2' }))).toEqual([['e1', 1]]);
    // Induk di luar filter Tipe = kosong, bukan mengganti filter.
    expect(
      brief(
        await call('arrivals.serialGroups', {
          groupBy: 'item-entry',
          parentId: 'i-a',
          itemIds: ['i-b'],
        }),
      ),
    ).toEqual([]);
    const first = await call('arrivals.serialGroups', { limit: 1 });
    expect(first.nextCursor).toBe('1');
    expect(brief(await call('arrivals.serialGroups', { limit: 1, cursor: '1' }))).toEqual([
      ['e1', 2],
    ]);
    const leaf = await restCall(env, 'arr@gmail.com', 'arrivals.serials', {
      entryId: 'e1',
      itemIds: ['i-a'],
    });
    if (!leaf.ok) throw new Error('gagal');
    expect((leaf.data as { items: unknown[] }).items).toHaveLength(2);
  });

  test('opsi Tipe dan filter daftar entry, terbatas BU yang boleh dibaca', async () => {
    await seedRole(env, { id: 'r-arr-b', name: 'Arr B', permissions: { arrival: 'view' } });
    await seedUser(env, {
      id: 'u-a-only2',
      email: 'bonly@gmail.com',
      buAssignments: [{ buId: 'bu-b', roleIds: ['r-arr-b'] }],
    });
    const options = await restCall(env, 'bonly@gmail.com', 'arrivals.typeOptions', {});
    if (!options.ok) throw new Error(JSON.stringify(options));
    expect((options.data as { items: Array<{ id: string }> }).items.map((i) => i.id)).toEqual([
      'i-b',
    ]);
    const groups = await restCall(env, 'bonly@gmail.com', 'arrivals.serialGroups', {
      parentId: 'e1',
    });
    if (!groups.ok) throw new Error('gagal');
    expect((groups.data as Groups).items).toEqual([]);
    const list = await restCall(env, 'arr@gmail.com', 'arrivals.list', { itemIds: ['i-a'] });
    if (!list.ok) throw new Error('gagal');
    expect((list.data as { items: Array<{ id: string }> }).items.map((i) => i.id)).toEqual(['e1']);
  });
});
