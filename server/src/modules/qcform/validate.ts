import { readObject } from '@server/core/validate';
import type {
  GetQcFormInput,
  ListQcFormItemOptionsInput,
  ListQcFormsInput,
  ListQcFormVersionsInput,
  SaveQcFormInput,
  SetQcFormStatusInput,
} from '@shared/contract';
import {
  QC_FORM_LIMITS,
  type QcFieldType,
  type QcFormField,
  validateQcFields,
} from '@shared/qc-form';

const MAX_ID_LENGTH = 100;
const NAME_MAX = 200;
const DESCRIPTION_MAX = 2000;
const KEY_MAX = 64;
const UNIT_MAX = 30;
/** Maksimal Tipe yang dapat ditautkan ke satu form dalam satu simpan. */
export const QC_FORM_ITEMS_MAX = 200;
export const QC_FORM_LIST_DEFAULT_LIMIT = 50;
export const QC_FORM_LIST_MAX_LIMIT = 100;
export const QC_FORM_OPTIONS_DEFAULT_LIMIT = 20;
export const QC_FORM_OPTIONS_MAX_LIMIT = 50;
const OPTION_IDS_MAX = 50;

const FIELD_TYPES: readonly QcFieldType[] = [
  'section',
  'text',
  'textarea',
  'number',
  'select',
  'multi',
  'passfail',
  'date',
];

const STATUS_VALUES = ['active', 'inactive'] as const;
const LIST_STATUS_VALUES = ['active', 'inactive', 'deleted', 'all'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Bentuk satu isian dari JSON mentah; `string` = pesan galat. Aturan isi diserahkan ke `validateQcFields`. */
function readField(value: unknown, n: number): QcFormField | string {
  if (!isRecord(value)) return `Isian ${n}: bentuk tidak valid`;
  const {
    key,
    type,
    label,
    help,
    required,
    unit,
    options,
    yesLabel,
    noLabel,
    allowNote,
    noteLabel,
  } = value;
  if (typeof key !== 'string' || key.length > KEY_MAX) return `Isian ${n}: key tidak valid`;
  if (typeof type !== 'string' || !FIELD_TYPES.includes(type as QcFieldType)) {
    return `Isian ${n}: jenis isian tidak dikenal`;
  }
  if (typeof label !== 'string') return `Isian ${n}: label harus berupa teks`;
  if (help !== undefined && typeof help !== 'string')
    return `Isian ${n}: deskripsi harus berupa teks`;
  if (required !== undefined && typeof required !== 'boolean') {
    return `Isian ${n}: wajib harus benar atau salah`;
  }
  if (unit !== undefined && (typeof unit !== 'string' || unit.length > UNIT_MAX)) {
    return `Isian ${n}: satuan tidak valid`;
  }
  if (options !== undefined) {
    if (!Array.isArray(options)) return `Isian ${n}: pilihan harus berupa daftar teks`;
    if (options.length > QC_FORM_LIMITS.optionsMax) {
      return `Isian ${n}: maksimal ${QC_FORM_LIMITS.optionsMax} pilihan`;
    }
    if (!options.every((o) => typeof o === 'string')) {
      return `Isian ${n}: pilihan harus berupa daftar teks`;
    }
  }
  for (const extra of [yesLabel, noLabel, noteLabel]) {
    if (extra !== undefined && typeof extra !== 'string') {
      return `Isian ${n}: label harus berupa teks`;
    }
  }
  if (allowNote !== undefined && typeof allowNote !== 'boolean') {
    return `Isian ${n}: catatan harus benar atau salah`;
  }
  const trimmed = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return {
    key: key.trim(),
    type: type as QcFieldType,
    label: label.trim(),
    help: typeof help === 'string' ? help.trim() : '',
    required: required === true,
    unit: typeof unit === 'string' ? unit.trim() : '',
    options: Array.isArray(options) ? (options as string[]).map((o) => o.trim()) : [],
    ...(trimmed(yesLabel) ? { yesLabel: trimmed(yesLabel) } : {}),
    ...(trimmed(noLabel) ? { noLabel: trimmed(noLabel) } : {}),
    ...(allowNote === true ? { allowNote: true } : {}),
    ...(trimmed(noteLabel) ? { noteLabel: trimmed(noteLabel) } : {}),
  };
}

function readFields(value: unknown): QcFormField[] | string {
  if (!Array.isArray(value)) return 'Isian harus berupa daftar';
  // Batas jumlah diperiksa dulu agar daftar sangat besar tidak diurai satu per satu.
  if (value.length > QC_FORM_LIMITS.fieldsMax) {
    return `Maksimal ${QC_FORM_LIMITS.fieldsMax} isian per form`;
  }
  const fields: QcFormField[] = [];
  for (const [i, entry] of value.entries()) {
    const field = readField(entry, i + 1);
    if (typeof field === 'string') return field;
    fields.push(field);
  }
  return validateQcFields(fields) ?? fields;
}

export function validateSaveQcForm(raw: unknown): SaveQcFormInput {
  const reader = readObject(raw);
  const id = reader.optionalId('id');
  const expectedUpdatedAt = reader.optionalId('expectedUpdatedAt');
  // Mengubah wajib membawa versi yang dimuat: tanpa itu, perubahan orang lain bisa tertimpa diam-diam.
  if (id && !expectedUpdatedAt) reader.fail('expectedUpdatedAt', 'Wajib diisi saat mengubah');
  const name = reader.str('name', { required: true, max: NAME_MAX });
  const description = reader.str('description', { max: DESCRIPTION_MAX });
  const fields = readFields(reader.raw('fields'));
  if (typeof fields === 'string') reader.fail('fields', fields);
  const itemIdsRaw = reader.raw('itemIds');
  if (
    !Array.isArray(itemIdsRaw) ||
    itemIdsRaw.length > QC_FORM_ITEMS_MAX ||
    itemIdsRaw.some(
      (value) => typeof value !== 'string' || value === '' || value.length > MAX_ID_LENGTH,
    )
  ) {
    reader.fail('itemIds', `Pilih maksimal ${QC_FORM_ITEMS_MAX} Tipe`);
  }
  const statusRaw = reader.raw('status');
  const status =
    statusRaw === undefined || statusRaw === null || statusRaw === ''
      ? undefined
      : reader.oneOf('status', STATUS_VALUES);
  reader.done();
  return {
    ...(id ? { id } : {}),
    ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
    name,
    description,
    fields: fields as QcFormField[],
    itemIds: [...new Set(itemIdsRaw as string[])],
    ...(status ? { status } : {}),
  };
}

export function validateGetQcForm(raw: unknown): GetQcFormInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: MAX_ID_LENGTH });
  reader.done();
  return { id };
}

export function validateListQcFormVersions(raw: unknown): ListQcFormVersionsInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: MAX_ID_LENGTH });
  const before = reader.raw('before');
  if (before !== undefined && !(Number.isSafeInteger(before) && Number(before) > 0)) {
    reader.fail('before', 'Nomor versi tidak valid');
  }
  reader.done();
  return { id, ...(before === undefined ? {} : { before: Number(before) }) };
}

export function validateSetQcFormStatus(raw: unknown): SetQcFormStatusInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: MAX_ID_LENGTH });
  const status = reader.oneOf('status', STATUS_VALUES);
  reader.done();
  return { id, status };
}

function readPaging(
  reader: ReturnType<typeof readObject>,
  maxLimit: number,
): { cursor?: string; limit?: number } {
  const cursor = reader.raw('cursor');
  if (cursor !== undefined && cursor !== null && (typeof cursor !== 'string' || cursor === '')) {
    reader.fail('cursor', 'Kursor tidak valid');
  }
  const limit = reader.raw('limit');
  if (
    limit !== undefined &&
    limit !== null &&
    (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > maxLimit)
  ) {
    reader.fail('limit', `Batas halaman harus 1-${maxLimit}`);
  }
  return {
    ...(typeof cursor === 'string' ? { cursor } : {}),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}

/** `qcForms.list`: masukan boleh kosong; `deleted` hanya bagi `qcform: manage` (dicek di layanan). */
export function validateListQcForms(raw: unknown): ListQcFormsInput | null {
  if (raw === null || raw === undefined) return null;
  const reader = readObject(raw);
  const statusRaw = reader.raw('status');
  const status =
    statusRaw === undefined || statusRaw === null || statusRaw === ''
      ? undefined
      : reader.oneOf('status', LIST_STATUS_VALUES);
  const query = reader.str('query', { max: 100 });
  const paging = readPaging(reader, QC_FORM_LIST_MAX_LIMIT);
  reader.done();
  return {
    ...(status ? { status } : {}),
    ...(query !== '' ? { query } : {}),
    ...paging,
  };
}

export function validateListQcFormItemOptions(raw: unknown): ListQcFormItemOptionsInput {
  const reader = readObject(raw ?? {});
  const query = reader.str('query', { max: 100 });
  const paging = readPaging(reader, QC_FORM_OPTIONS_MAX_LIMIT);
  const idsRaw = reader.raw('ids');
  let ids: string[] | undefined;
  if (idsRaw !== undefined && idsRaw !== null) {
    if (
      !Array.isArray(idsRaw) ||
      idsRaw.length === 0 ||
      idsRaw.length > OPTION_IDS_MAX ||
      idsRaw.some((v) => typeof v !== 'string' || v === '' || v.length > MAX_ID_LENGTH)
    ) {
      reader.fail('ids', `Maksimal ${OPTION_IDS_MAX} id`);
    } else {
      ids = [...new Set(idsRaw as string[])];
    }
  }
  reader.done();
  return {
    ...(query !== '' ? { query } : {}),
    ...(ids ? { ids } : {}),
    ...paging,
  };
}
