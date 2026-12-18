import type { QcFormStatus } from '@shared/contract';
import type { QcFormField } from '@shared/qc-form';

export interface QcFormRecord {
  id: string;
  name: string;
  description: string;
  status: QcFormStatus;
  currentVersionId: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  deletedAt: string;
  deletedBy: string;
}

/** Bentuk tetap satu isian (urutan kunci stabil) agar JSON versi dapat dibandingkan sebagai teks. */
function canonicalField(field: QcFormField): QcFormField {
  return {
    key: field.key,
    type: field.type,
    label: field.label,
    help: field.help,
    required: field.required,
    unit: field.unit,
    options: [...field.options],
  };
}

/** JSON kanonik daftar isian; dua daftar yang sama isinya selalu menghasilkan teks yang sama. */
export function canonicalFieldsJson(fields: readonly QcFormField[]): string {
  return JSON.stringify(fields.map(canonicalField));
}

/** Membaca `fields_json` tersimpan; data rusak dibaca sebagai kosong (tampilan tak boleh gagal). */
export function parseQcFieldsJson(text: string): QcFormField[] {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    return (parsed as QcFormField[]).map((field) =>
      canonicalField({
        key: String(field.key ?? ''),
        type: field.type,
        label: String(field.label ?? ''),
        help: String(field.help ?? ''),
        required: field.required === true,
        unit: String(field.unit ?? ''),
        options: Array.isArray(field.options) ? field.options.map(String) : [],
      }),
    );
  } catch {
    return [];
  }
}
