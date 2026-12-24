import { QC_FORM_LIMITS, type QcFieldType, type QcFormField } from '@shared/qc-form';
import { newUuid } from '@/lib/uuid';

export const FIELD_TYPE_OPTIONS: { value: QcFieldType; label: string }[] = [
  { value: 'text', label: 'Teks pendek' },
  { value: 'textarea', label: 'Teks panjang' },
  { value: 'number', label: 'Angka' },
  { value: 'select', label: 'Pilihan tunggal' },
  { value: 'multi', label: 'Pilihan ganda' },
  { value: 'passfail', label: 'Yes/No' },
  { value: 'date', label: 'Tanggal' },
  { value: 'section', label: 'Section' },
];

export function fieldTypeLabel(type: QcFieldType): string {
  return FIELD_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type;
}

export const hasOptions = (type: QcFieldType) => type === 'select' || type === 'multi';

/** Isian baru; `key` stabil (tak berubah walau label diganti) agar jawaban lama tetap terbaca. */
export function newField(type: QcFieldType = 'text'): QcFormField {
  return {
    key: newUuid(),
    type,
    label: '',
    help: '',
    required: false,
    unit: '',
    options: hasOptions(type) ? ['Pilihan 1'] : [],
  };
}

/** Ganti jenis isian dan rapikan properti yang tak berlaku bagi jenis baru. */
export function changeFieldType(field: QcFormField, type: QcFieldType): QcFormField {
  // Label Yes/No dan catatan hanya milik jenis Yes/No.
  const { yesLabel: _y, noLabel: _n, allowNote: _a, noteLabel: _l, ...base } = field;
  return {
    ...(type === 'passfail' ? field : base),
    type,
    required: type === 'section' ? false : field.required,
    unit: type === 'number' ? field.unit : '',
    options: hasOptions(type) ? (field.options.length > 0 ? field.options : ['Pilihan 1']) : [],
  };
}

export function duplicateField(field: QcFormField): QcFormField {
  return { ...field, key: newUuid(), options: [...field.options] };
}

/** Indeks isian yang berada di bawah sebuah section (diindentasi); section sendiri dan isian sebelum section pertama tidak. */
export function indentedKeys(fields: readonly QcFormField[]): ReadonlySet<string> {
  const keys = new Set<string>();
  let inSection = false;
  for (const field of fields) {
    if (field.type === 'section') inSection = true;
    else if (inSection) keys.add(field.key);
  }
  return keys;
}

/** Pindahkan isian satu langkah; di ujung daftar tidak berubah. */
export function moveField<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved as T);
  return next;
}

export const canAddField = (count: number) => count < QC_FORM_LIMITS.fieldsMax;
