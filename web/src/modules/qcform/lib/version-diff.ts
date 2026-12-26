import { hasNote, passfailLabels, type QcFormField } from '@shared/qc-form';
import { fieldTypeLabel } from './fields';

export interface FieldChange {
  /** Nama properti yang berubah, mis. "Label". */
  name: string;
  before: string;
  after: string;
}

export interface FieldDiff {
  key: string;
  kind: 'added' | 'removed' | 'changed' | 'moved';
  /** Label isian: versi baru, atau versi lama bila isian dihapus. */
  label: string;
  changes: FieldChange[];
}

/** Pilihan (select/multi), satuan (angka), atau label Yes/No beserta catatannya sebagai satu teks. */
export function fieldOptionsText(field: QcFormField): string {
  if (field.type === 'number') return field.unit;
  if (field.type === 'passfail') {
    const { yes, no } = passfailLabels(field);
    const note = hasNote(field) ? `; catatan: ${field.noteLabel?.trim() || 'Catatan'}` : '';
    return `${yes} / ${no}${note}`;
  }
  return field.options.join(', ');
}

const PROPERTIES: readonly [string, (field: QcFormField) => string][] = [
  ['Label', (field) => field.label],
  ['Jenis', (field) => fieldTypeLabel(field.type)],
  ['Wajib', (field) => (field.required ? 'Wajib' : 'Opsional')],
  ['Pilihan / satuan', fieldOptionsText],
  ['Deskripsi', (field) => field.help],
];

/** Kunci yang TIDAK pindah = subbarisan naik terpanjang urutan lama di dalam urutan baru. */
function keysInOrder(before: readonly string[], after: readonly string[]): Set<string> {
  const position = new Map(before.map((key, index) => [key, index]));
  const common = after.filter((key) => position.has(key));
  const best: string[][] = [];
  let longest: string[] = [];
  common.forEach((key, i) => {
    let chain: string[] = [];
    for (let j = 0; j < i; j++) {
      const previous = common[j] as string;
      const candidate = best[j] as string[];
      if (
        (position.get(previous) ?? 0) < (position.get(key) ?? 0) &&
        candidate.length > chain.length
      )
        chain = candidate;
    }
    const next = [...chain, key];
    best.push(next);
    if (next.length > longest.length) longest = next;
  });
  return new Set(longest);
}

/**
 * Beda dua versi isian menurut `key` isian (stabil walau labelnya diganti), berurutan menurut versi baru lalu isian yang
 * dihapus. Isian yang berubah sekaligus pindah dilaporkan sebagai `changed`.
 */
export function diffQcFields(
  before: readonly QcFormField[],
  after: readonly QcFormField[],
): FieldDiff[] {
  const old = new Map(before.map((field) => [field.key, field]));
  const kept = new Set(after.map((field) => field.key));
  const inOrder = keysInOrder(
    before.map((field) => field.key),
    after.map((field) => field.key),
  );
  const out: FieldDiff[] = [];
  for (const field of after) {
    const previous = old.get(field.key);
    if (!previous) {
      out.push({ key: field.key, kind: 'added', label: field.label, changes: [] });
      continue;
    }
    const changes = PROPERTIES.map(([name, read]) => ({
      name,
      before: read(previous),
      after: read(field),
    })).filter((change) => change.before !== change.after);
    if (changes.length > 0 || !inOrder.has(field.key)) {
      const kind = changes.length > 0 ? 'changed' : 'moved';
      out.push({ key: field.key, kind, label: field.label, changes });
    }
  }
  for (const field of before) {
    if (!kept.has(field.key))
      out.push({ key: field.key, kind: 'removed', label: field.label, changes: [] });
  }
  return out;
}
