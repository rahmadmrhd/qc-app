import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext, type UserContext } from '@server/modules/access/context';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { testScope } from '@server-test/dashboard-scope';
import { seedSerial } from '@server-test/dashboard-seed';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type {
  DashboardRange,
  ListData,
  NumberData,
  PartsData,
  SeriesData,
  WidgetData,
  WidgetId,
} from '@shared/dashboard';
import type { PublicDashboardDto } from '@shared/dashboard-public';
import type { CreateShareInput } from '@shared/dashboard-share';
import { loadOptions } from '../options';
import { loadPublicDashboard } from '../public-view';
import type { ResolvedScope } from '../scope';
import { getDashboardShare } from '../share-detail';
import { loadShare } from '../share-repo';
import { createShare, updateShare } from '../share-service';
import { ARRIVAL_WIDGETS } from './arrival';

setDefaultTimeout(60_000);

let env: TestEnv;
const RANGE: DashboardRange = { from: '2026-11-10', to: '2026-11-16' };
const NOW = Date.parse('2026-11-16T05:00:00.000Z');
const SHARER = 'sharer@gmail.com';

async function seedEntry(row: {
  id: string;
  buId: string;
  brandId: string;
  arrivedOn?: string;
  rows: number;
  status?: 'active' | 'draft';
  deleted?: boolean;
}): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by) VALUES (?, ?, ?, ?, ?, '', ?, ?, '', 'a.xlsx', ?, '2026-11-10T01:00:00.000Z', 'x@gmail.com', '2026-11-10T01:00:00.000Z', 'x@gmail.com', ?, '')",
  )
    .bind(
      row.id,
      `BM/${row.id}`,
      row.status ?? 'active',
      row.id,
      row.arrivedOn ?? '2026-11-12',
      row.brandId,
      row.buId,
      row.rows,
      row.deleted ? '2026-11-13T00:00:00.000Z' : '',
    )
    .run();
}

let brandA: string;
let brandB: string;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(NOW);
  await seedBusinessUnit(env, { id: 'bu-x', code: 'X', name: 'BU Ex' });
  await seedBusinessUnit(env, { id: 'bu-y', code: 'Y', name: 'BU Ye' });
  brandA = await seedBrand(env, 'Alfa');
  brandB = await seedBrand(env, 'Beta');
  await seedEntry({ id: 'e1', buId: 'bu-x', brandId: brandA, rows: 3 });
  await seedEntry({ id: 'e2', buId: 'bu-y', brandId: brandB, rows: 5 });
  await seedEntry({ id: 'lama', buId: 'bu-y', brandId: brandB, rows: 7, arrivedOn: '2026-11-04' });
  await seedEntry({ id: 'draf', buId: 'bu-y', brandId: brandB, rows: 100, status: 'draft' });
  await seedEntry({ id: 'hapus', buId: 'bu-y', brandId: brandB, rows: 100, deleted: true });
});

const scopeOf = (overrides: Partial<ResolvedScope> = {}) =>
  testScope(RANGE, { arrivalBuIds: ['bu-x', 'bu-y'], ...overrides });

async function run(
  id: WidgetId,
  scope: ResolvedScope = scopeOf(),
  filters: Record<string, string[]> = {},
): Promise<WidgetData> {
  const impl = ARRIVAL_WIDGETS.find((widget) => widget.id === id);
  if (!impl) throw new Error(`Widget ${id} belum terdaftar`);
  return impl.run({ env, db: env.DB, scope, filters });
}

const sum = (data: WidgetData) =>
  (data as PartsData).slices.reduce((total, slice) => total + slice.value, 0);

describe('widget Barang Masuk', () => {
  test('hanya entry aktif yang hidup; periode lalu ikut dihitung', async () => {
    expect((await run('ar.entries')) as NumberData).toMatchObject({ value: 2, previous: 1 });
    expect((await run('ar.serials')) as NumberData).toMatchObject({ value: 8, previous: 7 });
    expect(sum(await run('ar.byBu'))).toBe(8);
    expect(sum(await run('ar.byBrand'))).toBe(8);
    const trend = (await run('ar.trend')) as SeriesData;
    expect(trend.series[0]?.values.reduce((total, value) => total + value, 0)).toBe(8);
    const latest = (await run('ar.latest')) as ListData;
    expect(latest.total).toBe(2);
    expect(latest.rows.map((row) => row.id).sort()).toEqual(['e1', 'e2']);
  });

  test('cakupan BU dan filter Merk mempersempit; BU kosong = nol', async () => {
    expect(await run('ar.serials', scopeOf({ arrivalBuIds: ['bu-x'] }))).toMatchObject({
      value: 3,
    });
    expect(await run('ar.serials', scopeOf(), { brand: [brandB] })).toMatchObject({ value: 5 });
    // Hak Serial tidak membuka Barang Masuk.
    const empty = scopeOf({ arrivalBuIds: [], buIds: ['bu-x', 'bu-y'] });
    expect(await run('ar.serials', empty)).toMatchObject({ value: 0 });
    expect(((await run('ar.latest', empty)) as ListData).rows).toEqual([]);
  });
});

describe('cakupan beku tautan', () => {
  // Pembagi: Serial hanya di BU X, Barang Masuk hanya di BU Y.
  beforeEach(async () => {
    await seedRole(env, { id: 'r-dash', name: 'Dash', permissions: { dashboard: 'manage' } });
    await seedRole(env, { id: 'r-sn', name: 'SN', permissions: { serial: 'view' } });
    await seedRole(env, { id: 'r-ar', name: 'AR', permissions: { arrival: 'view' } });
    await seedUser(env, {
      id: 'u-sharer',
      email: SHARER,
      assignments: [{ locationId: null, roleIds: ['r-dash'] }],
      buAssignments: [
        { buId: 'bu-x', roleIds: ['r-sn'] },
        { buId: 'bu-y', roleIds: ['r-ar'] },
      ],
    });
    await seedSerial(env, { id: 's1', buId: 'bu-x', itemId: 'i-1' });
    await seedSerial(env, { id: 's2', buId: 'bu-y', itemId: 'i-1' });
  });

  async function sharer(): Promise<UserContext> {
    const user = await loadUserContext(env, SHARER);
    if (!user) throw new Error('pembagi tidak ditemukan');
    return user;
  }

  const input = (overrides: Partial<CreateShareInput> = {}): CreateShareInput => ({
    title: 'Ringkasan',
    filter: { from: RANGE.from, to: RANGE.to },
    range: { mode: 'fixed', ...RANGE },
    widgets: [
      { id: 'sn.status', filters: {} },
      { id: 'ar.byBu', filters: {} },
      { id: 'ar.latest', filters: {} },
    ],
    offers: [],
    expiresInDays: 30,
    ...overrides,
  });

  async function open(id: string): Promise<PublicDashboardDto | null> {
    const row = await loadShare(env.DB, id);
    if (!row) throw new Error('baris tautan tidak ditemukan');
    return loadPublicDashboard(env, row, {}, NOW);
  }

  const total = (dto: PublicDashboardDto | null, id: WidgetId): number | null => {
    const widget = dto?.widgets.find((entry) => entry.id === id);
    if (widget?.result.status !== 'ok' || widget.result.data.kind !== 'parts') return null;
    return widget.result.data.slices.reduce((value, slice) => value + slice.value, 0);
  };

  test('tiap grup hanya melihat BU modulnya; id baris tak keluar ke publik', async () => {
    const dto = await createShare(env, await sharer(), input());
    const view = await open(dto.id);
    expect(total(view, 'ar.byBu')).toBe(5);
    expect(view?.scope.buNames).toEqual(['X - BU Ex', 'Y - BU Ye']);
    const latest = view?.widgets.find((entry) => entry.id === 'ar.latest');
    expect(JSON.stringify(latest)).not.toContain('"id":"e2"');
  });

  test('simpan ulang dengan BU dari detail tak mengubah cakupan', async () => {
    const user = await sharer();
    const dto = await createShare(env, user, input({ widgets: [{ id: 'ar.byBu', filters: {} }] }));
    const detail = await getDashboardShare(env, user, dto.id);
    expect(detail.scope.buIds).toEqual(['bu-y']);
    const { expiresInDays: _, ...base } = input({ widgets: [{ id: 'ar.byBu', filters: {} }] });
    await updateShare(env, user, {
      ...base,
      id: dto.id,
      filter: { from: RANGE.from, to: RANGE.to, buIds: detail.scope.buIds },
      keepExpiry: true,
    });
    expect(total(await open(dto.id), 'ar.byBu')).toBe(5);
  });

  test('hak arrival dicabut sesudah dibagikan = widgetnya hilang', async () => {
    const dto = await createShare(env, await sharer(), input());
    await env.DB.prepare('UPDATE users SET bu_assignments = ? WHERE id = ?')
      .bind(JSON.stringify([{ buId: 'bu-x', roleIds: ['r-sn'] }]), 'u-sharer')
      .run();
    const view = await open(dto.id);
    expect(view?.widgets.map((widget) => widget.id)).toEqual(['sn.status']);
    expect(view?.scope.buNames).toEqual(['X - BU Ex']);
  });

  test('cakupan lama tanpa arrivalBuIds = tanpa data Barang Masuk, bukan semua', async () => {
    const dto = await createShare(env, await sharer(), input());
    const row = await loadShare(env.DB, dto.id);
    const { arrivalBuIds: _, ...old } = JSON.parse(row?.scope ?? '{}');
    await env.DB.prepare('UPDATE dashboard_shares SET scope = ? WHERE id = ?')
      .bind(JSON.stringify(old), dto.id)
      .run();
    expect(total(await open(dto.id), 'ar.byBu')).toBe(0);
  });

  test('pilihan Merk tersedia bagi pemegang Barang Masuk saja', async () => {
    await env.DB.prepare('UPDATE users SET bu_assignments = ? WHERE id = ?')
      .bind(JSON.stringify([{ buId: 'bu-y', roleIds: ['r-ar'] }]), 'u-sharer')
      .run();
    await seedItem(env, { id: 'i-y', brand: 'Beta', model: 'Satu', businessUnitIds: ['bu-y'] });
    const options = await loadOptions(env, await sharer(), { kind: 'brands' });
    expect(options.brands.map((option) => option.label)).toEqual(['Beta']);
  });
});
