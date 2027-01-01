/** Pencocokan teks Tipe pada berkas impor Serial Number dengan Item hidup, lintas merk (spek 2027-01-01 §5). */
import type { Env } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { type CandidateItem, compactOf, suggestItems } from '@server/modules/arrival/resolve';
import { canActOnAllBus } from '@shared/business-units';
import type { ApiInput, ApiOutput, SerialTypeCheckDto } from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import { writableBuIds } from './access';

interface Candidate extends CandidateItem {
  label: string;
  /** Kunci "Merk Tipe" dan nama lain. */
  otherKeys: Set<string>;
  serialCount: 1 | 2;
}

export async function checkSerialTypes(
  env: Env,
  user: UserContext,
  input: ApiInput<'serials.typeCheck'>,
): Promise<ApiOutput<'serials.typeCheck'>> {
  const scope = writableBuIds(user);
  const inScope = scope.length === 0 ? '0' : scope.map(() => '?').join(',');
  const visible = `i.status = 'active' AND EXISTS (SELECT 1 FROM item_business_units x WHERE x.item_id = i.id AND x.bu_id IN (${inScope}))`;
  const [itemRows, aliasRows, buRows] = await Promise.all([
    env.DB.prepare(
      `SELECT i.id, i.model, i.serial_count, b.name AS brand_name FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE ${liveWhere('i')} AND ${visible}`,
    )
      .bind(...scope)
      .all<{ id: string; model: string; serial_count: number; brand_name: string | null }>(),
    env.DB.prepare(
      `SELECT a.\`key\`, a.item_id FROM item_alias_keys a JOIN items i ON i.id = a.item_id WHERE ${liveWhere('i')} AND ${visible}`,
    )
      .bind(...scope)
      .all<{ key: string; item_id: string }>(),
    env.DB.prepare(
      `SELECT l.item_id, l.bu_id FROM item_business_units l JOIN items i ON i.id = l.item_id WHERE ${liveWhere('i')} AND ${visible}`,
    )
      .bind(...scope)
      .all<{ item_id: string; bu_id: string }>(),
  ]);

  const candidates = new Map<string, Candidate>();
  for (const row of itemRows.results) {
    const model = row.model.trim();
    const label = `${row.brand_name ?? ''} ${model}`.trim();
    const key = normalizeModelKey(model);
    candidates.set(row.id.trim(), {
      id: row.id.trim(),
      model,
      label,
      key,
      compact: compactOf(key),
      boxSize: 0,
      otherKeys: new Set([normalizeModelKey(label)]),
      serialCount: Number(row.serial_count) === 2 ? 2 : 1,
    });
  }
  for (const row of aliasRows.results) {
    candidates.get(row.item_id.trim())?.otherKeys.add(row.key.trim());
  }
  const bus = new Map<string, string[]>();
  for (const row of buRows.results) {
    const id = row.item_id.trim();
    bus.set(id, [...(bus.get(id) ?? []), row.bu_id.trim()]);
  }
  const all = [...candidates.values()];

  const dto = (item: Candidate): SerialTypeCheckDto['items'][number] => ({
    itemId: item.id,
    label: item.label,
    model: item.model,
    serialCount: item.serialCount,
    canRename: canActOnAllBus(
      user.businessUnits,
      'item',
      'edit',
      bus.get(item.id) ?? [],
      user.deletedBuIds,
    ),
  });
  const check = (text: string): SerialTypeCheckDto => {
    const key = normalizeModelKey(text);
    const found = key === '' ? [] : all.filter((c) => c.key === key || c.otherKeys.has(key));
    const [first] = found;
    if (!first) {
      const suggested = suggestItems(key, all).flatMap((s) => candidates.get(s.itemId) ?? []);
      return { text, status: 'missing', items: suggested.map(dto) };
    }
    if (found.length > 1) return { text, status: 'multi', items: found.map(dto) };
    const renamed = !first.otherKeys.has(key) && text.trim() !== first.model;
    return { text, status: renamed ? 'warn' : 'match', items: [dto(first)] };
  };
  return { types: input.types.map(check) };
}
