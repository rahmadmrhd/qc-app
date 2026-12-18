// Model dan validasi form QC kustom (murni; dipakai server dan web).
import { hasBidiControls, hasControlChars } from './text';

export const QC_FORM_LIMITS = {
  fieldsMax: 60,
  optionsMax: 30,
  labelMax: 200,
  helpMax: 500,
  textareaMax: 2000,
  numberMax: 64,
  failNoteMax: 1000,
} as const;

export type QcFieldType =
  | 'section'
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'multi'
  | 'passfail'
  | 'date';

export interface QcFormField {
  key: string;
  type: QcFieldType;
  label: string;
  help: string;
  required: boolean;
  unit: string;
  options: string[];
}

export type QcAnswers = Record<string, string | string[]>;

const NUMBER_RE = /^-?\d+(\.\d+)?$/;

/** Bentuk key isian aman (identifier ringkas tanpa spasi/simbol dan bukan properti bawaan Object). */
export const QC_FIELD_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const FORBIDDEN_QC_FIELD_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

export function isSafeQcFieldKey(key: string): boolean {
  return QC_FIELD_KEY_PATTERN.test(key) && !FORBIDDEN_QC_FIELD_KEYS.has(key);
}

function isIsoDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  const days = [
    31,
    y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return d <= (days[mo - 1] ?? 0);
}

/**
 * Bantuan boleh multibaris: izinkan tab (`\t`), `\n`, dan `\r` (CRLF hasil tempel dari Windows), tolak karakter
 * kontrol C0 lain, DEL (0x7f), C1 (0x80-0x9f), pemisah baris/paragraf Unicode (U+2028/U+2029), dan pengatur arah teks.
 */
function hasBadHelpChars(help: string): boolean {
  if (hasBidiControls(help)) return true;
  for (let i = 0; i < help.length; i++) {
    const c = help.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13) continue;
    if (c < 32 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

export function validateQcFields(fields: readonly QcFormField[]): string | null {
  if (fields.length > QC_FORM_LIMITS.fieldsMax) {
    return `Maksimal ${QC_FORM_LIMITS.fieldsMax} isian per form`;
  }
  const keys = new Set<string>();
  for (const [i, f] of fields.entries()) {
    const n = i + 1;
    if (!f.key.trim()) return `Isian ${n}: key wajib diisi`;
    if (!isSafeQcFieldKey(f.key)) {
      return `Isian ${n}: key hanya boleh huruf, angka, garis bawah, atau strip (maks. 64 karakter)`;
    }
    if (keys.has(f.key)) return `Isian ${n}: key "${f.key}" dipakai ganda`;
    keys.add(f.key);
    if (!f.label.trim()) return `Isian ${n}: label wajib diisi`;
    if (hasControlChars(f.label)) return `Isian ${n}: label memuat karakter kontrol`;
    if (hasBadHelpChars(f.help)) return `Isian ${n}: bantuan memuat karakter kontrol`;
    if (hasControlChars(f.unit)) return `Isian ${n}: satuan memuat karakter kontrol`;
    if (f.label.length > QC_FORM_LIMITS.labelMax) {
      return `Isian ${n}: label maksimal ${QC_FORM_LIMITS.labelMax} karakter`;
    }
    if (f.help.length > QC_FORM_LIMITS.helpMax) {
      return `Isian ${n}: bantuan maksimal ${QC_FORM_LIMITS.helpMax} karakter`;
    }
    if (f.type === 'section') {
      if (f.required) return `Isian ${n}: seksi tidak boleh wajib diisi`;
      if (f.options.length > 0) return `Isian ${n}: seksi tidak punya pilihan`;
    }
    const hasOptions = f.type === 'select' || f.type === 'multi';
    if (hasOptions) {
      if (f.options.length < 1) return `Isian ${n}: minimal 1 pilihan`;
      if (f.options.length > QC_FORM_LIMITS.optionsMax) {
        return `Isian ${n}: maksimal ${QC_FORM_LIMITS.optionsMax} pilihan`;
      }
      const seen = new Set<string>();
      for (const rawOption of f.options) {
        const o = rawOption.trim();
        if (!o) return `Isian ${n}: pilihan tidak boleh kosong`;
        if (hasControlChars(o)) return `Isian ${n}: pilihan memuat karakter kontrol`;
        if (o.length > QC_FORM_LIMITS.labelMax) {
          return `Isian ${n}: pilihan maksimal ${QC_FORM_LIMITS.labelMax} karakter`;
        }
        if (seen.has(o)) return `Isian ${n}: pilihan "${o}" ganda`;
        seen.add(o);
      }
    } else if (f.options.length > 0) {
      return `Isian ${n}: hanya pilihan tunggal atau ganda yang punya pilihan`;
    }
    if (f.unit && f.type !== 'number') return `Isian ${n}: satuan hanya untuk isian angka`;
  }
  return null;
}

function isEmpty(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v !== 'string') return true;
  return v.trim() === '';
}

/**
 * Mengurai JSON jawaban Form QC dari DB/penyimpanan lama dengan aman terhadap polusi prototype: mengembalikan objek
 * tanpa prototype (`Object.create(null)`), hanya membaca properti milik sendiri, mengabaikan kunci terlarang
 * (`__proto__`, `constructor`, `prototype`, `toString`, dll.), dan mengabaikan nilai yang bukan string atau larik string
 * tanpa melempar `TypeError`.
 */
export function parseQcAnswersJson(text: string): QcAnswers {
  const answers: QcAnswers = Object.create(null) as QcAnswers;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return answers;
    const record = parsed as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!Object.hasOwn(record, key) || FORBIDDEN_QC_FIELD_KEYS.has(key)) continue;
      const value = record[key];
      if (typeof value === 'string') {
        answers[key] = value;
      } else if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
        answers[key] = value as string[];
      }
    }
    return answers;
  } catch {
    return answers;
  }
}

export function validateQcAnswers(
  fields: readonly QcFormField[],
  answers: QcAnswers,
  _verdict: 'pass' | 'fail',
): string | null {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  for (const key of Object.keys(answers)) {
    const f = byKey.get(key);
    if (!f || f.type === 'section') return `Jawaban untuk isian tak dikenal: ${key}`;
  }
  for (const f of fields) {
    if (f.type === 'section') continue;
    const v = Object.hasOwn(answers, f.key) ? answers[f.key] : undefined;
    if (isEmpty(v)) {
      if (f.required) return `"${f.label}" wajib diisi`;
      continue;
    }
    if (f.type === 'multi') {
      if (!Array.isArray(v)) return `"${f.label}" harus berupa daftar pilihan`;
      if (v.some((x) => !f.options.includes(x)))
        return `"${f.label}" memuat pilihan yang tidak dikenal`;
      if (new Set(v).size !== v.length) return `"${f.label}" memuat pilihan ganda`;
      continue;
    }
    if (typeof v !== 'string') return `"${f.label}" harus berupa teks`;
    switch (f.type) {
      case 'number':
        if (v.length > QC_FORM_LIMITS.numberMax) {
          return `"${f.label}" maksimal ${QC_FORM_LIMITS.numberMax} karakter`;
        }
        if (!NUMBER_RE.test(v.trim())) return `"${f.label}" harus berupa angka`;
        break;
      case 'select':
        if (!f.options.includes(v)) return `"${f.label}" memuat pilihan yang tidak dikenal`;
        break;
      case 'passfail':
        if (v !== 'Lulus' && v !== 'Gagal') return `"${f.label}" harus Lulus atau Gagal`;
        break;
      case 'date':
        if (!isIsoDate(v)) return `"${f.label}" harus tanggal valid (YYYY-MM-DD)`;
        break;
      default:
        if (v.length > QC_FORM_LIMITS.textareaMax) {
          return `"${f.label}" maksimal ${QC_FORM_LIMITS.textareaMax} karakter`;
        }
    }
  }
  return null;
}

export function carryAnswers(
  previous: QcAnswers,
  previousFields: readonly QcFormField[],
  nextFields: readonly QcFormField[],
): { answers: QcAnswers; dropped: string[] } {
  const prevByKey = new Map(previousFields.map((f) => [f.key, f]));
  const nextByKey = new Map(nextFields.map((f) => [f.key, f]));
  const answers: QcAnswers = Object.create(null) as QcAnswers;
  const dropped: string[] = [];
  for (const key of Object.keys(previous)) {
    if (!Object.hasOwn(previous, key) || FORBIDDEN_QC_FIELD_KEYS.has(key)) continue;
    const value: unknown = previous[key];
    if (isEmpty(value)) continue;
    const prev = prevByKey.get(key);
    const next = nextByKey.get(key);
    if (!prev || !next || prev.type !== next.type) {
      dropped.push(key);
      continue;
    }
    if (next.type === 'select') {
      if (typeof value === 'string' && next.options.includes(value)) answers[key] = value;
      else dropped.push(key);
    } else if (next.type === 'multi') {
      if (!Array.isArray(value)) {
        dropped.push(key);
      } else {
        const seen = new Set<string>();
        const kept: string[] = [];
        for (const entry of value) {
          if (typeof entry === 'string' && next.options.includes(entry) && !seen.has(entry)) {
            seen.add(entry);
            kept.push(entry);
          }
        }
        if (kept.length > 0) answers[key] = kept;
        if (kept.length !== value.length) dropped.push(key);
      }
    } else if (typeof value === 'string') {
      answers[key] = value;
    } else {
      dropped.push(key);
    }
  }
  return { answers, dropped };
}
