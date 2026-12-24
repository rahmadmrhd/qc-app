import { describe, expect, test } from 'bun:test';
import {
  carryAnswers,
  parseQcAnswersJson,
  passfailDisplay,
  passfailLabels,
  QC_FORM_LIMITS,
  type QcFormField,
  qcNoteKey,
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
  test('karakter kontrol ditolak di label, satuan, pilihan, dan bantuan; baris baru di bantuan boleh', () => {
    expect(validateQcFields([field({ key: 'a', label: 'Tegangan\u0001' })])).toContain(
      'karakter kontrol',
    );
    expect(validateQcFields([field({ key: 'a', label: 'Dua\nbaris' })])).toContain(
      'karakter kontrol',
    );
    expect(validateQcFields([field({ key: 'a', type: 'number', unit: 'V\u202e' })])).toContain(
      'karakter kontrol',
    );
    expect(
      validateQcFields([field({ key: 'a', type: 'select', options: ['ok', 'bad\u0007'] })]),
    ).toContain('karakter kontrol');
    expect(validateQcFields([field({ key: 'a', help: 'x\u0001' })])).toContain('karakter kontrol');
    expect(validateQcFields([field({ key: 'a', help: 'x\u0085y' })])).toContain('karakter kontrol');
    expect(validateQcFields([field({ key: 'a', help: 'x\u009fy' })])).toContain('karakter kontrol');
    expect(validateQcFields([field({ key: 'a', help: 'x\u2028y' })])).toContain('karakter kontrol');
    expect(validateQcFields([field({ key: 'a', help: 'x\u2029y' })])).toContain('karakter kontrol');
    expect(validateQcFields([field({ key: 'a', help: 'baris satu\nbaris dua' })])).toBeNull();
    expect(
      validateQcFields([field({ key: 'a', help: 'baris satu\r\nbaris dua\takhir' })]),
    ).toBeNull();
  });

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
  test('key ganda, kosong, terlarang, atau tak aman ditolak', () => {
    expect(validateQcFields([field({ key: 'a' }), field({ key: 'a' })])).not.toBeNull();
    expect(validateQcFields([field({ key: '' })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a b' })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a.b' })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'x'.repeat(65) })])).not.toBeNull();
    for (const bad of [
      '__proto__',
      'constructor',
      'prototype',
      'toString',
      'valueOf',
      'hasOwnProperty',
    ]) {
      expect(validateQcFields([field({ key: bad })])).not.toBeNull();
    }
    expect(validateQcFields([field({ key: 'k_1-AB' })])).toBeNull();
  });
  test('label kosong atau terlalu panjang ditolak', () => {
    expect(validateQcFields([field({ key: 'a', label: '  ' })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a', label: 'x'.repeat(201) })])).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', help: 'x'.repeat(QC_FORM_LIMITS.helpMax + 1) })]),
    ).not.toBeNull();
  });
  test('section tidak boleh required atau punya opsi', () => {
    expect(validateQcFields([field({ key: 'a', type: 'section', required: true })])).not.toBeNull();
    expect(validateQcFields([field({ key: 'a', type: 'section', options: ['x'] })])).not.toBeNull();
  });
  test('select/multi wajib opsi unik (setelah trim) non-kosong maks 200 karakter; tipe lain tanpa opsi', () => {
    expect(validateQcFields([field({ key: 'a', type: 'select', options: [] })])).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'multi', options: ['x', 'x'] })]),
    ).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'multi', options: ['x', ' x '] })]),
    ).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'multi', options: ['x', ' '] })]),
    ).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'select', options: ['x'.repeat(201)] })]),
    ).not.toBeNull();
    expect(
      validateQcFields([field({ key: 'a', type: 'select', options: ['x'.repeat(200)] })]),
    ).toBeNull();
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
  test('angka abc atau terlalu panjang (> 64 karakter) ditolak', () => {
    expect(validateQcAnswers(fields, { n: 'abc' }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '1'.repeat(64) }, 'pass')).toBeNull();
    expect(validateQcAnswers(fields, { n: '1'.repeat(65) }, 'pass')).toMatch(/64/);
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
  test('teks terlalu panjang, multi duplikat, key asing, dan prototype key (Object.hasOwn)', () => {
    expect(validateQcAnswers(fields, { n: '1', t: 'x'.repeat(2001) }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '1', zzz: 'x' }, 'pass')).not.toBeNull();
    expect(validateQcAnswers(fields, { n: '1', m: ['a', 'a'] }, 'pass')).not.toBeNull();
    const protoFields = [field({ key: 'toString', type: 'text', required: true })];
    // Tidak boleh menganggap Object.prototype.toString sebagai jawaban yang terisi.
    expect(validateQcAnswers(protoFields, {}, 'pass')).not.toBeNull();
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
  test('F9: multi bercampur string valid dan non-string atau duplikat tetap tercatat di dropped', () => {
    const defs = [field({ key: 'm', type: 'multi', options: ['a', 'b'] })];
    const mixed = carryAnswers({ m: ['a', 123 as unknown as string] }, defs, defs);
    expect(mixed.answers).toEqual({ m: ['a'] });
    expect(mixed.dropped).toEqual(['m']);

    const onlyBad = carryAnswers(
      { m: [123 as unknown as string, null as unknown as string] },
      defs,
      defs,
    );
    expect(onlyBad.answers).toEqual({});
    expect(onlyBad.dropped).toEqual(['m']);

    const dup = carryAnswers({ m: ['a', 'a'] }, defs, defs);
    expect(dup.answers).toEqual({ m: ['a'] });
    expect(dup.dropped).toEqual(['m']);
  });
});

describe('parseQcAnswersJson (S8 prototype hardening)', () => {
  test('mengabaikan kunci prototype (__proto__, constructor, prototype, toString) dan nilai non-string/array tanpa TypeError', () => {
    const raw =
      '{"__proto__":{"polluted":true},"constructor":"c","prototype":"p","toString":"x","valueOf":"v","hasOwnProperty":"h","num":42,"obj":{"a":1},"badArr":["ok",1],"ok":"baik","list":["a","b"]}';
    const parsed = parseQcAnswersJson(raw);
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(Object.keys(parsed).sort()).toEqual(['list', 'ok']);
    expect(parsed.ok).toBe('baik');
    expect(parsed.list).toEqual(['a', 'b']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(parseQcAnswersJson('bukan-json')).toEqual(Object.create(null));
    expect(parseQcAnswersJson('[]')).toEqual(Object.create(null));
  });
});

describe('isian Yes/No: label kustom dan catatan', () => {
  const yn = field({
    key: 'p',
    type: 'passfail',
    yesLabel: 'Normal',
    noLabel: 'Rusak',
    allowNote: true,
    noteLabel: 'Keterangan',
  });

  test('label tampil kustom, nilai tersimpan tetap Lulus/Gagal', () => {
    expect(passfailLabels(yn)).toEqual({ yes: 'Normal', no: 'Rusak' });
    expect(passfailLabels(field({ key: 'q', type: 'passfail' }))).toEqual({
      yes: 'Lulus',
      no: 'Gagal',
    });
    expect(passfailDisplay(yn, 'Lulus')).toBe('Normal');
    expect(passfailDisplay(yn, 'Gagal')).toBe('Rusak');
    expect(validateQcAnswers([yn], { p: 'Lulus' }, 'pass')).toBeNull();
    expect(validateQcAnswers([yn], { p: 'Normal' }, 'pass')).toContain('Lulus atau Gagal');
  });

  test('properti Yes/No dan catatan hanya untuk jenis passfail dan label tak boleh sama', () => {
    expect(validateQcFields([yn])).toBeNull();
    expect(validateQcFields([field({ key: 'a', allowNote: true })])).toContain(
      'hanya untuk isian Yes/No',
    );
    expect(validateQcFields([field({ key: 'a', yesLabel: 'x' })])).toContain(
      'hanya untuk isian Yes/No',
    );
    expect(validateQcFields([{ ...yn, noLabel: 'Normal' }])).toContain('tidak boleh sama');
    expect(validateQcFields([{ ...yn, allowNote: false, noteLabel: 'x' }])).toContain('catatan');
  });

  test('key berakhiran __note ditolak agar tak bentrok dengan catatan', () => {
    expect(validateQcFields([field({ key: 'a__note' })])).toContain('key');
  });

  test('catatan jawaban diterima hanya untuk isian passfail beratribut allowNote', () => {
    const key = qcNoteKey('p');
    expect(validateQcAnswers([yn], { p: 'Gagal', [key]: '**retak**' }, 'fail')).toBeNull();
    const noNote = field({ key: 'p', type: 'passfail' });
    expect(validateQcAnswers([noNote], { p: 'Gagal', [key]: 'x' }, 'fail')).toContain(
      'tak dikenal',
    );
    expect(
      validateQcAnswers(
        [yn],
        { p: 'Gagal', [key]: 'x'.repeat(QC_FORM_LIMITS.noteMax + 1) },
        'fail',
      ),
    ).toContain('maksimal');
  });

  test('carryAnswers membawa catatan bersama jawabannya dan membuangnya bila catatan dimatikan', () => {
    const key = qcNoteKey('p');
    const prev = { p: 'Gagal', [key]: 'retak' };
    expect(carryAnswers(prev, [yn], [yn]).answers).toEqual(prev);
    const off = { ...yn, allowNote: false };
    const carried = carryAnswers(prev, [yn], [off]);
    expect(carried.answers).toEqual({ p: 'Gagal' });
    expect(carried.dropped).toEqual([]);
  });
});
