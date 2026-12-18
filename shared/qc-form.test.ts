import { describe, expect, test } from 'bun:test';
import {
  carryAnswers,
  QC_FORM_LIMITS,
  type QcFormField,
  validateQcAnswers,
  validateQcFields,
} from './qc-form';

function field(over: Partial<QcFormField> & { key: string }): QcFormField {
  return {
    type: 'text',
    label: `Label ${over.key}`,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...over,
  };
}

describe('validateQcFields', () => {
  test('form valid', () => {
    expect(
      validateQcFields([
        field({ key: 'a', type: 'section' }),
        field({ key: 'b', type: 'select', options: ['x', 'y'] }),
        field({ key: 'c', type: 'number', unit: 'V', required: true }),
      ]),
    ).toBeNull();
  });
  test('61 isian ditolak', () => {
    const fields = Array.from({ length: QC_FORM_LIMITS.fieldsMax + 1 }, (_, i) =>
      field({ key: `k${i}` }),
    );
    expect(validateQcFields(fields)).not.toBeNull();
    expect(validateQcFields(fields.slice(0, QC_FORM_LIMITS.fieldsMax))).toBeNull();
  });
  test('opsi ke-31 ditolak', () => {
    const options = Array.from({ length: 31 }, (_, i) => `o${i}`);
    expect(validateQcFields([field({ key: 'a', type: 'select', options })])).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'select', options: options.slice(0, 30) })]),
    ).toBeNull();
  });
  test('key ganda atau kosong ditolak', () => {
    expect(validateQcFields([field({ key: 'a' }), field({ key: 'a' })])).not.toBeNull();
    expect(validateQcFields([field({ key: '' })])).not.toBeNull();
  });
  test('label kosong atau terlalu panjang ditolak', () => {
    expect(validateQcFields([field({ key: 'a', label: '  ' })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a', label: 'x'.repeat(201) })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a', help: 'x'.repeat(501) })])).not.toBeNull();
  });
  test('section tidak boleh required atau punya opsi', () => {
    expect(validateQcFields([field({ key: 'a', type: 'section', required: true })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a', type: 'section', options: ['x'] })])).not.toBeNull();
  });
  test('select/multi wajib opsi unik non-kosong; tipe lain tanpa opsi', () => {
    expect(validateQcFields([field({ key: 'a', type: 'select', options: [] })])).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'multi', options: ['x', 'x'] })]),
    ).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'multi', options: ['x', ' '] })]),
    ).not.toBeNull();
    expect(validateQcFields([field({ key: 'a', type: 'text', options: ['x'] })])).not.toBeNull();
  });
  test('unit hanya untuk number', () => {
    expect(validateQcFields([field({ key: 'a', type: 'text', unit: 'V' })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a', type: 'number', unit: 'V' })])).toBeNull();
  });
});

describe('validateQcAnswers', () => {
  const fields: QcFormField[] = [
    field({ key: 'sec', type: 'section' }),
    field({ key: 'n', type: 'number', required: true }),
    field({ key: 's', type: 'select', options: ['a', 'b'] }),
    field({ key: 'm', type: 'multi', options: ['a', 'b'] }),
    field({ key: 'p', type: 'passfail' }),
    field({ key: 'd', type: 'date' }),
    field({ key: 't', type: 'text' }),
  ];
  test('valid', () => {
    expect(
      validateQcAnswers(
        fields,
        { n: '-1.5', s: 'a', m: ['a', 'b'], p: 'Lulus', d: '2026-12-18', t: 'ok' },
        'pass',
      ),
    ).toBeNull();
  });
  test('required kosong ditolak', () => {
    expect(validateQcAnswers(fields, {}, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '  ' }, 'fail')).not.toBeNull();
  });
  test('required multi butuh minimal satu', () => {
    const f = [field({ key: 'm', type: 'multi', options: ['a'], required: true })];
    expect(validateQcAnswers(f, { m: [] }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(f, { m: ['a'] }, 'pass')).toBeNull();
  });
  test('angka abc ditolak', () => {
    expect(validateQcAnswers(fields, { n: 'abc' }, 'pass')).not.toBeNull();
  });
  test('opsi di luar daftar ditolak', () => {
    expect(validateQcAnswers(fields, { n: '1', s: 'z' }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '1', m: ['a', 'z'] }, 'pass')).not.toBeNull();
  });
  test('passfail dan tanggal', () => {
    expect(validateQcAnswers(fields, { n: '1', p: 'Ya' }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '1', d: '2026-02-30' }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '1', d: '18/12/2026' }, 'pass')).not.toBeNull();
  });
  test('teks terlalu panjang dan key asing ditolak', () => {
    expect(validateQcAnswers(fields, { n: '1', t: 'x'.repeat(2001) }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '1', zzz: 'x' }, 'pass')).not.toBeNull();
  });
});

describe('carryAnswers', () => {
  test('membawa key dan tipe sama', () => {
    const prev = [field({ key: 'a' }), field({ key: 'b' })];
    const next = [field({ key: 'a' }), field({ key: 'c' })];
    const r = carryAnswers({ a: 'x', b: 'y' }, prev, next);
    expect(r.answers).toEqual({ a: 'x' });
    expect(r.dropped).toEqual(['b']);
  });
  test('tipe berubah dibuang', () => {
    const r = carryAnswers(
      { a: '5' },
      [field({ key: 'a', type: 'number' })],
      [field({ key: 'a', type: 'text' })],
    );
    expect(r.answers).toEqual({});
    expect(r.dropped).toEqual(['a']);
  });
  test('opsi yang hilang dibuang', () => {
    const prev = [
      field({ key: 's', type: 'select', options: ['a', 'b'] }),
      field({ key: 'm', type: 'multi', options: ['a', 'b'] }),
    ];
    const next = [
      field({ key: 's', type: 'select', options: ['a'] }),
      field({ key: 'm', type: 'multi', options: ['a'] }),
    ];
    const r = carryAnswers({ s: 'b', m: ['a', 'b'] }, prev, next);
    expect(r.answers).toEqual({ m: ['a'] });
    expect(r.dropped.sort()).toEqual(['m', 's']);
  });
  test('key tanpa jawaban tidak masuk dropped', () => {
    const r = carryAnswers({}, [field({ key: 'a' })], []);
    expect(r.dropped).toEqual([]);
  });
});
