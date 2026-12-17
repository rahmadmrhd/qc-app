import {
  ITEM_FILTER_FIELD_LABEL,
  ITEM_FILTER_FIELDS,
  type ItemFilter,
  type ItemFilterCond,
  isEmptyItemFilter,
  normalizePattern,
  patternIssue,
  wildcardIssue,
} from '@shared/item-match';

export { ITEM_FILTER_FIELD_LABEL };

export const ITEM_FILTER_FIELD_OPTIONS = ITEM_FILTER_FIELDS.map((field) => ({
  value: field,
  label: ITEM_FILTER_FIELD_LABEL[field],
}));

export const EMPTY_ITEM_FILTER: ItemFilter = { include: [], exclude: [] };

/** Bentuk teks satu kondisi untuk label (mis. `Tipe: U-POE*`). */
export function describeCond(cond: ItemFilterCond): string {
  return `${ITEM_FILTER_FIELD_LABEL[cond.field]}: ${cond.pattern}`;
}

/** Salinan filter yang siap dikirim: pola dirapikan (tanpa spasi tepi, `*` berurutan digabung). */
export function trimmedFilter(filter: ItemFilter): ItemFilter {
  const trim = (list: readonly ItemFilterCond[]) =>
    list.map((cond) => ({ field: cond.field, pattern: normalizePattern(cond.pattern) }));
  return { include: trim(filter.include), exclude: trim(filter.exclude) };
}

/** Pesan galat pola per baris (kosong = sah); kunci `include:<n>` atau `exclude:<n>`. */
export function filterIssues(filter: ItemFilter): Record<string, string> {
  const issues: Record<string, string> = {};
  filter.include.forEach((cond, index) => {
    const trimmed = cond.pattern.trim();
    const issue = patternIssue(cond.field, trimmed) ?? wildcardIssue(trimmed);
    if (issue !== null) issues[`include:${index}`] = issue;
  });
  filter.exclude.forEach((cond, index) => {
    const trimmed = cond.pattern.trim();
    const issue = patternIssue(cond.field, trimmed) ?? wildcardIssue(trimmed);
    if (issue !== null) issues[`exclude:${index}`] = issue;
  });
  return issues;
}

/** Filter yang sah (semua pola lolos) dan tidak kosong; selain itu `null` (pratinjau tak dimuat). */
export function previewableFilter(filter: ItemFilter): ItemFilter | null {
  const trimmed = trimmedFilter(filter);
  if (Object.keys(filterIssues(trimmed)).length > 0) return null;
  return isEmptyItemFilter(trimmed) ? null : trimmed;
}

/** Dua filter sama isinya (untuk deteksi perubahan belum tersimpan). */
export function sameFilter(a: ItemFilter | undefined, b: ItemFilter | undefined): boolean {
  return (
    JSON.stringify(trimmedFilter(a ?? EMPTY_ITEM_FILTER)) ===
    JSON.stringify(trimmedFilter(b ?? EMPTY_ITEM_FILTER))
  );
}
