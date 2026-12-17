import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import type { UserContext } from '@server/modules/access/context';
import { loadUserContext } from '@server/modules/access/context';
import { seedLocation } from '@server-test/access-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { StickerDto, StickerTypeDto, StockEntryDto } from '@shared/contract';
import { saveSticker, saveStickerType } from './service';
import { serialDeductStmts } from './stock-repo';
import { recordStock, stockHistory } from './stock-service';
import { validateRecordStock, validateStockHistory } from './validate';

// 5x100 serialDeductStmts lewat terowongan SSH bisa melewati 60 dtk karena latensi RTT (di DB lokal/CI < 2 dtk).
setDefaultTimeout(180_000);

const A = 'loc-a';
const B = 'loc-b';

let env: TestEnv;
let admin: UserContext;
let type: StickerTypeDto;
let counter = 0;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T00:00:00.000Z'));
  const ctx = await loadUserContext(env, 'admin@gmail.com');
  if (!ctx) throw new Error('admin hilang');
  admin = ctx;
  await seedLocation(env, { id: A, code: 'A' });
  await seedLocation(env, { id: B, code: 'B' });
  type = await saveStickerType(env, { name: 'Umum', rule: 'none' }, admin);
});

async function newSticker(): Promise<StickerDto> {
  counter += 1;
  return saveSticker(
    env,
    {
      typeId: type.id,
      name: `Stiker Gabung ${counter}`,
      alias: '',
      fileId: null,
      minQty: 0,
      businessUnitIds: [],
    } as never,
    admin,
  );
}

/** `2026-11-12T10:00:05` + milidetik -> ts ISO UTC seperti yang ditulis server. */
const stamp = (second: string, ms: number): string => `${second}.${String(ms).padStart(3, '0')}Z`;

/**
 * Meniru satu simpan Serial Number: satu pemotongan (-1) per serial, `ts` per serial berbeda milidetik, dalam satu
 * batch (satu transaksi). `serialDeductStmts` dipakai apa adanya, jadi `qty_after` dan `kind = 'serial'` sungguhan.
 */
async function deductSerials(args: {
  stickerId: string;
  locationId?: string;
  actor: string;
  stamps: string[];
}): Promise<void> {
  const statements = args.stamps.flatMap((now, index) =>
    serialDeductStmts(env.DB, {
      serialId: `sn-${args.actor}-${now}-${index}`,
      eventId: `ev-${args.actor}-${now}-${index}`,
      locationId: args.locationId ?? A,
      picks: [{ stickerId: args.stickerId, qty: 1 }],
      actor: args.actor,
      now,
    }),
  );
  await env.DB.batch(statements);
}

const stampsOf = (second: string, count: number, step = 1): string[] =>
  Array.from({ length: count }, (_, index) => stamp(second, index * step));

const stockIn = (stickerId: string, quantity: number, locationId = A) =>
  recordStock(
    env,
    validateRecordStock({ locationId, stickerId, kind: 'in', quantity, reason: 'uji' }),
    admin,
  );

const stockOut = (stickerId: string, quantity: number) =>
  recordStock(
    env,
    validateRecordStock({ locationId: A, stickerId, kind: 'out', quantity, reason: 'uji' }),
    admin,
  );

const history = (
  locationIds: string[],
  overrides: Record<string, unknown> = {},
): Promise<{ entries: StockEntryDto[]; nextCursor: string | null }> =>
  stockHistory(env, validateStockHistory({ locationIds, ...overrides }), locationIds);

/** Menelusuri semua halaman berkursor dan mengembalikan entri berurutan (juga memeriksa tiap halaman <= limit). */
async function pageAll(
  locationIds: string[],
  limit: number,
  overrides: Record<string, unknown> = {},
): Promise<StockEntryDto[]> {
  const all: StockEntryDto[] = [];
  let cursor: string | null | undefined;
  for (let guard = 0; guard < 100; guard += 1) {
    const page = await history(locationIds, {
      ...overrides,
      limit,
      ...(cursor ? { cursor } : {}),
    });
    expect(page.entries.length).toBeLessThanOrEqual(limit);
    all.push(...page.entries);
    cursor = page.nextCursor;
    if (!cursor) return all;
  }
  throw new Error('paginasi tidak berhenti');
}

describe('riwayat stok: penggabungan entri serial', () => {
  test('100 entri serial pada detik yang sama oleh pelaku yang sama menjadi satu baris (delta dijumlah, qty_after entri terakhir)', async () => {
    const sticker = await newSticker();
    await stockIn(sticker.id, 500);
    const stamps = stampsOf('2026-11-12T10:00:05', 100, 5); // .000 .. .495
    await deductSerials({ stickerId: sticker.id, actor: 'budi@gmail.com', stamps });

    const raw = await env.DB.prepare(
      "SELECT id, qty_after FROM sticker_stock_entries WHERE sticker_id = ? AND kind = 'serial' ORDER BY id",
    )
      .bind(sticker.id)
      .all<{ id: number | string; qty_after: number | string }>();
    expect(raw.results).toHaveLength(100);
    const lastRaw = raw.results[99];

    const page = await history([A]);
    expect(page.nextCursor).toBeNull();
    expect(page.entries).toHaveLength(2); // satu baris serial gabungan + satu baris masuk
    const merged = page.entries[0];
    expect(merged).toMatchObject({
      kind: 'serial',
      stickerId: sticker.id,
      locationId: A,
      actor: 'budi@gmail.com',
      delta: -100,
      qtyAfter: 400,
      entryCount: 100,
      ts: stamps[99],
      id: String(lastRaw?.id),
    });
    expect(Number(lastRaw?.qty_after)).toBe(400);
    expect(page.entries[1]).toMatchObject({ kind: 'in', delta: 500, entryCount: 1 });
  });

  test('pelaku, detik, stiker, dan lokasi berbeda tidak digabung; detik yang sama dengan serial lain digabung', async () => {
    const s1 = await newSticker();
    const s2 = await newSticker();
    await stockIn(s1.id, 1000);
    const second = '2026-11-12T10:00:05';
    // g1: budi, detik :05 (3 entri, dua simpan berbeda pada detik yang sama tetap satu grup)
    await deductSerials({
      stickerId: s1.id,
      actor: 'budi@gmail.com',
      stamps: [stamp(second, 100), stamp(second, 400)],
    });
    await deductSerials({
      stickerId: s1.id,
      actor: 'budi@gmail.com',
      stamps: [stamp(second, 900)],
    });
    // g2: pelaku lain pada detik yang sama
    await deductSerials({
      stickerId: s1.id,
      actor: 'ani@gmail.com',
      stamps: [stamp(second, 200), stamp(second, 300)],
    });
    // g3: pelaku yang sama, detik berikutnya (.000 hanya 100 ms setelah .900 tetapi lain detik)
    await deductSerials({
      stickerId: s1.id,
      actor: 'budi@gmail.com',
      stamps: [stamp('2026-11-12T10:00:06', 0), stamp('2026-11-12T10:00:06', 500)],
    });
    // g4: stiker lain; g5: lokasi lain (pelaku dan detik sama)
    await deductSerials({
      stickerId: s2.id,
      actor: 'budi@gmail.com',
      stamps: [stamp(second, 500)],
    });
    await deductSerials({
      stickerId: s1.id,
      locationId: B,
      actor: 'budi@gmail.com',
      stamps: [stamp(second, 600)],
    });

    const { entries } = await history([A, B]);
    const shape = entries.map((entry) => [
      entry.stickerId === s1.id ? 's1' : entry.stickerId === s2.id ? 's2' : '?',
      entry.locationId,
      entry.kind,
      entry.actor,
      entry.delta,
      entry.qtyAfter,
      entry.entryCount,
      entry.ts,
    ]);
    expect(shape).toEqual([
      ['s1', A, 'serial', 'budi@gmail.com', -2, 993, 2, stamp('2026-11-12T10:00:06', 500)],
      ['s1', A, 'serial', 'budi@gmail.com', -3, 997, 3, stamp(second, 900)],
      ['s1', B, 'serial', 'budi@gmail.com', -1, -1, 1, stamp(second, 600)],
      ['s2', A, 'serial', 'budi@gmail.com', -1, -1, 1, stamp(second, 500)],
      ['s1', A, 'serial', 'ani@gmail.com', -2, 995, 2, stamp(second, 300)],
      ['s1', A, 'in', admin.email, 1000, 1000, 1, '2026-11-12T00:00:00.000Z'],
    ]);
    // Per stiker: grup s2 hanya satu.
    const onlyS2 = await history([A, B], { stickerId: s2.id });
    expect(onlyS2.entries).toHaveLength(1);
    expect(onlyS2.entries[0]?.entryCount).toBe(1);
  });

  test('entri jenis lain (masuk, keluar, koreksi) tidak pernah digabung walau pelaku dan detik sama', async () => {
    const sticker = await newSticker();
    env.clock.set(Date.parse('2026-11-12T10:00:05.100Z'));
    await stockIn(sticker.id, 100);
    env.clock.set(Date.parse('2026-11-12T10:00:05.200Z'));
    await stockOut(sticker.id, 1);
    env.clock.set(Date.parse('2026-11-12T10:00:05.300Z'));
    await stockOut(sticker.id, 2);
    env.clock.set(Date.parse('2026-11-12T10:00:05.400Z'));
    await stockOut(sticker.id, 3);
    // Entri serial di detik yang sama tidak menyatu dengan entri keluar.
    await deductSerials({
      stickerId: sticker.id,
      actor: admin.email,
      stamps: [stamp('2026-11-12T10:00:05', 450), stamp('2026-11-12T10:00:05', 460)],
    });
    const { entries } = await history([A]);
    expect(entries.map((entry) => [entry.kind, entry.delta, entry.entryCount])).toEqual([
      ['serial', -2, 2],
      ['out', -3, 1],
      ['out', -2, 1],
      ['out', -1, 1],
      ['in', 100, 1],
    ]);
  });

  test('paginasi kursor: grup tidak terbelah, tanpa baris ganda/hilang, urutan sama dengan satu halaman penuh (satu lokasi)', async () => {
    const sticker = await newSticker();
    await stockIn(sticker.id, 100_000);
    // 8 grup serial @30 entri; di tiap detik yang sama ada pula satu entri keluar (tidak boleh ikut tergabung).
    for (let i = 0; i < 8; i += 1) {
      const second = `2026-11-12T10:00:${String(10 + i).padStart(2, '0')}`;
      await deductSerials({
        stickerId: sticker.id,
        actor: 'budi@gmail.com',
        stamps: stampsOf(second, 30, 10),
      });
      env.clock.set(Date.parse(`${second}.999Z`));
      await stockOut(sticker.id, 1);
    }
    const full = await history([A], { limit: 200 });
    expect(full.nextCursor).toBeNull();
    expect(full.entries).toHaveLength(17); // 8 grup + 8 keluar + 1 masuk
    expect(full.entries.reduce((sum, entry) => sum + entry.entryCount, 0)).toBe(8 * 30 + 8 + 1);
    expect(
      full.entries.filter((entry) => entry.kind === 'serial').map((e) => e.entryCount),
    ).toEqual(Array(8).fill(30));
    const stamps = full.entries.map((entry) => entry.ts);
    expect([...stamps].sort().reverse()).toEqual(stamps);

    for (const limit of [1, 2, 3, 5, 16, 17]) {
      const paged = await pageAll([A], limit);
      expect(paged.map((entry) => entry.id)).toEqual(full.entries.map((entry) => entry.id));
      expect(paged.map((entry) => entry.entryCount)).toEqual(
        full.entries.map((entry) => entry.entryCount),
      );
    }
    // Jalur satu stiker (`sticker_id = ?`).
    const bySticker = await pageAll([A], 4, { stickerId: sticker.id });
    expect(bySticker.map((entry) => entry.id)).toEqual(full.entries.map((entry) => entry.id));
  });

  test('paginasi kursor banyak lokasi (UNION ALL per lokasi): konsisten dengan satu halaman penuh', async () => {
    const s1 = await newSticker();
    const s2 = await newSticker();
    await stockIn(s1.id, 10_000, A);
    await stockIn(s1.id, 10_000, B);
    for (let i = 0; i < 6; i += 1) {
      const second = `2026-11-12T10:01:${String(10 + i).padStart(2, '0')}`;
      await deductSerials({
        stickerId: i % 2 === 0 ? s1.id : s2.id,
        locationId: i % 3 === 0 ? B : A,
        actor: i % 2 === 0 ? 'budi@gmail.com' : 'ani@gmail.com',
        stamps: stampsOf(second, 20, 7),
      });
      // Pelaku lain pada detik yang sama di lokasi lain: grup terpisah dengan ts berselang-seling.
      await deductSerials({
        stickerId: s1.id,
        locationId: i % 3 === 0 ? A : B,
        actor: 'citra@gmail.com',
        stamps: stampsOf(second, 5, 31),
      });
    }
    const full = await history([A, B], { limit: 200 });
    expect(full.entries.reduce((sum, entry) => sum + entry.entryCount, 0)).toBe(6 * 25 + 2);
    const stamps = full.entries.map((entry) => entry.ts);
    expect([...stamps].sort().reverse()).toEqual(stamps);
    for (const limit of [1, 2, 3, 4, 7]) {
      const paged = await pageAll([A, B], limit);
      expect(paged.map((entry) => entry.id)).toEqual(full.entries.map((entry) => entry.id));
      expect(new Set(paged.map((entry) => entry.id)).size).toBe(paged.length);
    }
  });

  test('jendela baca melebar otomatis: banyak grup besar tetap menghasilkan halaman penuh', async () => {
    const sticker = await newSticker();
    // 5 grup @100 entri dengan limit 2: jendela awal (3 baris mentah) hanya memuat satu grup.
    for (let i = 0; i < 5; i += 1) {
      await deductSerials({
        stickerId: sticker.id,
        actor: 'budi@gmail.com',
        stamps: stampsOf(`2026-11-12T10:02:${String(10 + i).padStart(2, '0')}`, 100, 5),
      });
    }
    const first = await history([A], { limit: 2 });
    expect(first.entries.map((entry) => entry.entryCount)).toEqual([100, 100]);
    expect(first.nextCursor).not.toBeNull();
    const rest = await pageAll([A], 2);
    expect(rest.map((entry) => entry.entryCount)).toEqual([100, 100, 100, 100, 100]);
    expect(rest.map((entry) => entry.qtyAfter)).toEqual([-500, -400, -300, -200, -100]);
  });
});
