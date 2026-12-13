import {
  type ItemFilter,
  type ItemFilterCond,
  isEmptyItemFilter,
  itemFilterLike,
} from '@shared/item-match';

/**
 * Cermin SQL dari `evaluateItemFilter` (`shared/item-match.ts`, satu-satunya definisi pencocokan): kolom rapat
 * (`items.model_compact`, `items.firmware_compact`) dan kunci merk/nama lain yang spasinya dibuang dibandingkan dengan
 * pola `LIKE` hasil `itemFilterLike`. Tes kesepakatan: `item/instruction-list.test.ts` dan `sticker/item-filter.test.ts`.
 *
 * Semua nilai di-bind (`?`); alias tabel item (`i` bawaan) harus sudah ada di kueri pemanggil.
 */
export interface SqlPart {
  sql: string;
  binds: unknown[];
}

function condSql(cond: ItemFilterCond, alias: string): SqlPart {
  const like = itemFilterLike(cond.field, cond.pattern);
  switch (cond.field) {
    case 'model':
      return { sql: `${alias}.model_compact LIKE ?`, binds: [like] };
    case 'firmware':
      return { sql: `${alias}.firmware_compact LIKE ?`, binds: [like] };
    case 'brand':
      return {
        sql: `EXISTS (SELECT 1 FROM brands fb WHERE fb.id = ${alias}.brand_id AND REPLACE(fb.\`key\`, ' ', '') LIKE ?)`,
        binds: [like],
      };
    case 'brandModel':
      return {
        sql: `EXISTS (SELECT 1 FROM brands fb WHERE fb.id = ${alias}.brand_id AND CONCAT(REPLACE(fb.\`key\`, ' ', ''), ${alias}.model_compact) LIKE ?)`,
        binds: [like],
      };
    case 'alias':
      return {
        sql: `EXISTS (SELECT 1 FROM item_alias_keys fk WHERE fk.item_id = ${alias}.id AND REPLACE(fk.\`key\`, ' ', '') LIKE ?)`,
        binds: [like],
      };
  }
}

function orSql(conds: readonly ItemFilterCond[], alias: string): SqlPart {
  const parts = conds.map((cond) => condSql(cond, alias));
  return {
    sql: `(${parts.map((part) => part.sql).join(' OR ')})`,
    binds: parts.flatMap((part) => part.binds),
  };
}

/** Ekspresi boolean: item memenuhi `filter` (tanpa filter = `1 = 1`, tanpa bind). */
export function itemFilterSql(filter: ItemFilter | null | undefined, alias = 'i'): SqlPart {
  if (isEmptyItemFilter(filter) || !filter) return { sql: '1 = 1', binds: [] };
  const pieces: string[] = [];
  const binds: unknown[] = [];
  if (filter.include.length > 0) {
    const include = orSql(filter.include, alias);
    pieces.push(include.sql);
    binds.push(...include.binds);
  }
  if (filter.exclude.length > 0) {
    const exclude = orSql(filter.exclude, alias);
    pieces.push(`NOT ${exclude.sql}`);
    binds.push(...exclude.binds);
  }
  return { sql: `(${pieces.join(' AND ')})`, binds };
}

/** Jenis yang dibatasi tipe (hanya yang punya filter tak kosong yang perlu dicermin di SQL). */
export interface RestrictedType {
  id: string;
  filter: ItemFilter;
}

/**
 * Ekspresi boolean untuk SATU kolom/ekspresi id jenis (mis. `t.id`): jenis tanpa batasan selalu lolos, jenis berbatas
 * lolos hanya bila itemnya memenuhi filter jenis itu. Tanpa jenis berbatas = `1 = 1` (kueri lama tak berubah).
 */
export function typeItemFilterSql(
  restricted: readonly RestrictedType[],
  typeIdExpr: string,
  alias = 'i',
): SqlPart {
  if (restricted.length === 0) return { sql: '1 = 1', binds: [] };
  const marks = restricted.map(() => '?').join(', ');
  const binds: unknown[] = restricted.map((type) => type.id);
  const arms = restricted.map((type) => {
    const part = itemFilterSql(type.filter, alias);
    binds.push(type.id, ...part.binds);
    return `(${typeIdExpr} = ? AND ${part.sql})`;
  });
  return { sql: `(${typeIdExpr} NOT IN (${marks}) OR ${arms.join(' OR ')})`, binds };
}
