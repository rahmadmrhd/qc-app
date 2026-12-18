import { QC_FORM_LIMITS, type QcFieldType, type QcFormField } from '@shared/qc-form';
import { newUuid } from '@/lib/uuid';

export const FIELD_TYPE_OPTIONS: { value: QcFieldType; label: string }[] = [
  { value: 'text', label: 'Teks pendek' },
  { value: 'textarea', label: 'Teks panjang' },
  { value: 'number', label: 'Angka' },
  { value: 'select', label: 'Pilihan tunggal' },
  { value: 'multi', label: 'Pilihan ganda' },
  { value: 'passfail', label: 'Lulus / Gagal' },
  { value: 'date', label: 'Tanggal' },
  { value: 'section', label: 'Judul seksi' },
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
  return {
    ...field,
    type,
    required: type === 'section' ? false : field.required,
    unit: type === 'number' ? field.unit : '',
    options: hasOptions(type) ? (field.options.length > 0 ? field.options : ['Pilihan 1']) : [],
  };
}

export function duplicateField(field: QcFormField): QcFormField {
  return { ...field, key: newUuid(), options: [...field.options] };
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
