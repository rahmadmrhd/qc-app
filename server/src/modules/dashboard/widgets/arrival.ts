import { liveWhere } from '@server/core/soft-delete';
import { formatBuLabel } from '@shared/business-units';
import type { ListData, NumberData, PartsData, SeriesData } from '@shared/dashboard';
import { previousRange, widgetMeta } from '@shared/dashboard';
import type { WidgetCtx, WidgetImpl } from '../registry';
import { bucketKeys, fillSeries, inClause, num } from './common';

// Widget grup Barang Masuk. Cakupan: `e.bu_id IN (scope.arrivalBuIds)`, hanya entry HIDUP berstatus `active` (draf
// impor tak dihitung), dan filter grup `brand`. Daftar BU kosong = hasil nol TANPA SQL. Tanggal = `e.arrived_on`
// (`YYYY-MM-DD`, dibandingkan langsung dengan `range`). Jumlah Serial Number = `e.row_count` (diisi saat impor
// selesai), jadi tak perlu memindai `arrival_rows`.

const TOP_N = 10;
const LATEST_ROWS = 10;

function conditions(ctx: WidgetCtx): { sql: string; binds: string[] } {
  const bu = inClause('e.bu_id', ctx.scope.arrivalBuIds);
  const brands = ctx.filters.brand;
  if (brands === undefined)
    return { sql: ` AND e.status = 'active' AND ${bu.sql}`, binds: bu.binds };
  const brand = inClause('e.brand_id', brands);
  return {
    sql: ` AND e.status = 'active' AND ${bu.sql} AND ${brand.sql}`,
    binds: [...bu.binds, ...brand.binds],
  };
}

const noScope = (ctx: WidgetCtx): boolean => ctx.scope.arrivalBuIds.length === 0;

async function totals(ctx: WidgetCtx, from: string, to: string) {
  const where = conditions(ctx);
  const row = await ctx.db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(e.row_count), 0) AS serials FROM arrival_entries e WHERE ${liveWhere('e')}${where.sql} AND e.arrived_on >= ? AND e.arrived_on <= ?`,
    )
    .bind(...where.binds, from, to)
    .first<{ n: number | string; serials: number | string }>();
  return { entries: num(row?.n), serials: num(row?.serials) };
}

function numberWidget(id: 'ar.entries' | 'ar.serials', key: 'entries' | 'serials'): WidgetImpl {
  return {
    id,
    async run(ctx): Promise<NumberData> {
      if (noScope(ctx)) return { kind: 'number', value: 0, previous: 0 };
      const { range } = ctx.scope;
      const previous = previousRange(range);
      return {
        kind: 'number',
        value: (await totals(ctx, range.from, range.to))[key],
        previous: (await totals(ctx, previous.from, previous.to))[key],
      };
    },
  };
}

const trend: WidgetImpl = {
  id: 'ar.trend',
  async run(ctx): Promise<SeriesData> {
    const { range, bucket } = ctx.scope;
    const points = bucketKeys(range, bucket);
    const series = (values: number[]): SeriesData => ({
      kind: 'series',
      bucket,
      points,
      series: [{ key: 'serials', label: 'Serial Number', values }],
    });
    if (noScope(ctx)) return series(points.map(() => 0));
    const where = conditions(ctx);
    const rows = await ctx.db
      .prepare(
        `SELECT e.arrived_on AS day, SUM(e.row_count) AS n FROM arrival_entries e WHERE ${liveWhere('e')}${where.sql} AND e.arrived_on >= ? AND e.arrived_on <= ? GROUP BY e.arrived_on`,
      )
      .bind(...where.binds, range.from, range.to)
      .all<{ day: string; n: number | string }>();
    return series(fillSeries(points, rows.results, bucket));
  },
};

const byBu: WidgetImpl = {
  id: 'ar.byBu',
  async run(ctx): Promise<PartsData> {
    if (noScope(ctx)) return { kind: 'parts', slices: [] };
    const where = conditions(ctx);
    const rows = await ctx.db
      .prepare(
        `SELECT e.bu_id AS id, MAX(CASE WHEN bu.deleted_at = '' THEN bu.name ELSE CONCAT(bu.name, ' (terhapus)') END) AS name, MAX(bu.code) AS code, SUM(e.row_count) AS n FROM arrival_entries e LEFT JOIN business_units bu ON bu.id = e.bu_id WHERE ${liveWhere('e')}${where.sql} AND e.arrived_on >= ? AND e.arrived_on <= ? GROUP BY e.bu_id ORDER BY n DESC, name, e.bu_id`,
      )
      .bind(...where.binds, ctx.scope.range.from, ctx.scope.range.to)
      .all<{ id: string; name: string | null; code: string | null; n: number | string }>();
    return {
      kind: 'parts',
      slices: rows.results.map((row) => ({
        key: row.id,
        label: row.code
          ? formatBuLabel({ code: row.code, name: row.name ?? '' })
          : 'BU tidak dikenal',
        value: num(row.n),
      })),
    };
  },
};

const byBrand: WidgetImpl = {
  id: 'ar.byBrand',
  async run(ctx): Promise<PartsData> {
    if (noScope(ctx)) return { kind: 'parts', slices: [] };
    const where = conditions(ctx);
    const rows = await ctx.db
      .prepare(
        `SELECT e.brand_id AS id, MAX(CASE WHEN b.id IS NULL THEN '' WHEN b.deleted_at = '' THEN b.name ELSE CONCAT(b.name, ' (terhapus)') END) AS name, SUM(e.row_count) AS n FROM arrival_entries e LEFT JOIN brands b ON b.id = e.brand_id WHERE ${liveWhere('e')}${where.sql} AND e.arrived_on >= ? AND e.arrived_on <= ? GROUP BY e.brand_id ORDER BY n DESC, name, e.brand_id LIMIT ${TOP_N}`,
      )
      .bind(...where.binds, ctx.scope.range.from, ctx.scope.range.to)
      .all<{ id: string; name: string | null; n: number | string }>();
    return {
      kind: 'parts',
      slices: rows.results.map((row) => ({
        key: row.id,
        label: row.name ? row.name : 'Tanpa brand',
        value: num(row.n),
      })),
    };
  },
};

/** Entry terbaru pada periode. `id` = id entry (tautan ke detail); tak ikut DTO publik/surel. */
const latest: WidgetImpl = {
  id: 'ar.latest',
  async run(ctx): Promise<ListData> {
    const columns = [...(widgetMeta('ar.latest').listColumns ?? [])];
    if (noScope(ctx)) return { kind: 'list', columns, rows: [], total: 0 };
    const where = conditions(ctx);
    const { range } = ctx.scope;
    const rows = await ctx.db
      .prepare(
        `SELECT e.id AS id, e.number AS number, e.arrived_on AS day, e.row_count AS n, COALESCE(bu.code, '') AS bu_code, CASE WHEN bu.id IS NULL THEN '' WHEN bu.deleted_at = '' THEN bu.name ELSE CONCAT(bu.name, ' (terhapus)') END AS bu_name, CASE WHEN b.id IS NULL THEN '' WHEN b.deleted_at = '' THEN b.name ELSE CONCAT(b.name, ' (terhapus)') END AS brand FROM arrival_entries e LEFT JOIN business_units bu ON bu.id = e.bu_id LEFT JOIN brands b ON b.id = e.brand_id WHERE ${liveWhere('e')}${where.sql} AND e.arrived_on >= ? AND e.arrived_on <= ? ORDER BY e.arrived_on DESC, e.created_at DESC, e.id DESC LIMIT ${LATEST_ROWS}`,
      )
      .bind(...where.binds, range.from, range.to)
      .all<{
        id: string;
        number: string;
        day: string;
        n: number | string;
        bu_code: string;
        bu_name: string;
        brand: string;
      }>();
    return {
      kind: 'list',
      columns,
      rows: rows.results.map((row) => ({
        id: row.id,
        number: row.number,
        date: row.day,
        bu: row.bu_code ? formatBuLabel({ code: row.bu_code, name: row.bu_name }) : '',
        brand: row.brand,
        count: num(row.n),
      })),
      total: (await totals(ctx, range.from, range.to)).entries,
    };
  },
};

export const ARRIVAL_WIDGETS: readonly WidgetImpl[] = [
  numberWidget('ar.entries', 'entries'),
  numberWidget('ar.serials', 'serials'),
  trend,
  byBu,
  byBrand,
  latest,
];
