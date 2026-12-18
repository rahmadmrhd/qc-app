import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { importFinish, importRows, importStart } from './import';
import { sweepDraftArrivals } from './sweep';

setDefaultTimeout(60_000);

const HOUR_MS = 60 * 60 * 1000;

let env: TestEnv;
let brandId: string;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-12-18T05:00:00.000Z'));
  await seedBusinessUnit(env, { id: 'bu-unf', code: 'UNF', name: 'UniFi' });
  brandId = await seedBrand(env, 'Ubiquiti');
  await seedItem(env, {
    id: 'i-poe',
    brand: 'Ubiquiti',
    model: 'U-PoE',
    businessUnitIds: ['bu-unf'],
  });
  await seedRole(env, { id: 'r-edit', name: 'Arrival edit', permissions: { arrival: 'edit' } });
  await seedUser(env, {
    id: 'u-1',
    email: 'user1@gmail.com',
    buAssignments: [{ buId: 'bu-unf', roleIds: ['r-edit'] }],
  });
});

describe('sweepDraftArrivals', () => {
  test('menghapus permanen draft > 24 jam beserta barisnya; draft 1 jam dan active dipertahankan', async () => {
    const user = await loadUserContext(env, 'user1@gmail.com');
    if (!user) throw new Error('user tidak ada');

    // 1. Draft lama (t = 0)
    const oldDraft = await importStart(env, user, {
      clientId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'old.xlsx',
    });
    await importRows(env, user, oldDraft.entryId, {
      chunkIndex: 0,
      rows: [{ serial: 'OLD-DRAFT-1', sku: 'U-PoE', cartonId: 'C-1' }],
    });

    // 2. Active lama (t = 0)
    const activeEntry = await importStart(env, user, {
      clientId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      arrivedOn: '2026-12-18',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'active.xlsx',
    });
    await importRows(env, user, activeEntry.entryId, {
      chunkIndex: 0,
      rows: [{ serial: 'ACTIVE-1', sku: 'U-PoE', cartonId: 'C-2' }],
    });
    await importFinish(env, user, activeEntry.entryId, { rowCount: 1 });

    // Maju 24 jam: buat draft baru
    env.clock.advance(24 * HOUR_MS);
    const freshDraft = await importStart(env, user, {
      clientId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      arrivedOn: '2026-12-19',
      poNumber: '',
      brandId,
      buId: 'bu-unf',
      note: '',
      fileName: 'fresh.xlsx',
    });
    await importRows(env, user, freshDraft.entryId, {
      chunkIndex: 0,
      rows: [{ serial: 'FRESH-DRAFT-1', sku: 'U-PoE', cartonId: 'C-3' }],
    });

    // Maju 1 jam lagi: oldDraft berumur 25 jam, freshDraft berumur 1 jam
    env.clock.advance(1 * HOUR_MS);
    const swept = await sweepDraftArrivals(env);
    expect(swept).toBe(1);

    const remainingEntries = await env.DB.prepare(
      'SELECT id FROM arrival_entries ORDER BY created_at',
    ).all<{ id: string }>();
    expect(remainingEntries.results.map((r) => r.id.trim())).toEqual([
      activeEntry.entryId,
      freshDraft.entryId,
    ]);

    const oldRows = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM arrival_rows WHERE entry_id = ?',
    )
      .bind(oldDraft.entryId)
      .first<{ c: number | string }>();
    expect(Number(oldRows?.c)).toBe(0);
  });
});
