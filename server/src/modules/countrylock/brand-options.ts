import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import { readFilterList, readObject } from '@server/core/validate';
import type {
  ClBrandOptionDto,
  ListClBrandOptionsInput,
  ListClBrandOptionsOutput,
} from '@shared/contract';
import { normalizeKey } from '@shared/items';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const CURSOR_SEPARATOR = '\u001F';

/** Pilihan Merk untuk admin Country Lock: `query`, `ids` (maks. 20), `cursor` (`nama` + U+001F + `id`), `limit` 1-100. */
export function validateListClBrandOptions(raw: unknown): ListClBrandOptionsInput {
  const reader = readObject(raw ?? {});
  const query = reader.str('query', { max: 100 }).trim();
  const ids = readFilterList(reader, 'ids', { maxLength: 100 });
  const cursor = reader.str('cursor', { max: 300 });
  const limit = reader.raw('limit');
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
  ) {
    reader.fail('limit', `Batas halaman harus 1-${MAX_LIMIT}`);
  }
  reader.done();
  return {
    ...(query !== '' ? { query } : {}),
    ...(ids ? { ids: [...new Set(ids)] } : {}),
    ...(cursor !== '' ? { cursor } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}

type BrandRow = { id: string; name: string; status: string };

const toDto = (row: BrandRow): ClBrandOptionDto => ({
  id: row.id,
  name: row.name,
  status: row.status === 'inactive' ? 'inactive' : 'active',
});

/**
 * Merk HIDUP (aktif maupun nonaktif) untuk pemilih di admin Country Lock, urut nama lalu id. `ids` hanya meresolusi nama
 * nilai terpilih (`query`/`cursor`/`limit` diabaikan). Pencarian mencocokkan kunci nama ternormalisasi.
 */
export async function listClBrandOptions(
  env: Env,
  input: ListClBrandOptionsInput,
): Promise<ListClBrandOptionsOutput> {
  if (input.ids !== undefined) {
    const marks = input.ids.map(() => '?').join(', ');
    const rows = await env.DB.prepare(
      `SELECT b.id, b.name, b.status FROM brands b WHERE ${liveWhere('b')} AND b.id IN (${marks}) ORDER BY b.name, b.id`,
    )
      .bind(...input.ids)
      .all<BrandRow>();
    return { items: rows.results.map(toDto), next: null };
  }
  const limit = input.limit ?? DEFAULT_LIMIT;
  const extra: string[] = [];
  const binds: unknown[] = [];
  const query = normalizeKey(input.query ?? '');
  if (query !== '') {
    extra.push('LOCATE(?, b.`key`) > 0');
    binds.push(query);
  }
  if (input.cursor !== undefined) {
    const at = input.cursor.indexOf(CURSOR_SEPARATOR);
    if (at >= 0) {
      extra.push('(b.name > ? OR (b.name = ? AND b.id > ?))');
      const name = input.cursor.slice(0, at);
      binds.push(name, name, input.cursor.slice(at + 1));
    }
  }
  const rows = await env.DB.prepare(
    `SELECT b.id, b.name, b.status FROM brands b WHERE ${liveWhere('b')}${extra.map((clause) => ` AND ${clause}`).join('')} ORDER BY b.name, b.id LIMIT ?`,
  )
    .bind(...binds, limit + 1)
    .all<BrandRow>();
  const page = rows.results.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toDto),
    next:
      rows.results.length > limit && last !== undefined
        ? `${last.name}${CURSOR_SEPARATOR}${last.id}`
        : null,
  };
}
