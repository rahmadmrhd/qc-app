import { describe, expect, test } from 'bun:test';
import {
  evaluateItemFilter,
  type ItemFilter,
  itemFieldValues,
  itemFilterLike,
  itemMatchesCond,
  itemPassesFilter,
  type MatchItem,
  normalizePattern,
  parseItemFilter,
  patternIssue,
  readItemFilter,
  stringifyItemFilter,
  wildcardIssue,
} from './item-match';

const item = (over: Partial<MatchItem> = {}): MatchItem => ({
  brand: 'Ubiquiti',
  model: 'U-POE+',
  aliases: [],
  firmware: '',
  ...over,
});

const cond = (field: ItemFilter['include'][number]['field'], pattern: string) => ({
  field,
  pattern,
});

describe('pola dan medan', () => {
  test('nilai rapat: pemisah dan huruf besar/kecil diabaikan, plus dipertahankan', () => {
    expect(itemFieldValues(item(), 'model')).toEqual(['upoe+']);
    expect(itemFieldValues(item({ model: 'U6+' }), 'model')).toEqual(['u6+']);
    expect(itemFieldValues(item({ model: 'USW-Flex-2.5G-8-PoE' }), 'model')).toEqual([
      'uswflex2.5g8poe',
    ]);
    expect(itemFieldValues(item(), 'brand')).toEqual(['ubiquiti']);
    expect(itemFieldValues(item(), 'brandModel')).toEqual(['ubiquitiupoe+']);
    expect(itemFieldValues(item({ aliases: ['Edge Router', 'ER-X'] }), 'alias')).toEqual([
      'edgerouter',
      'erx',
    ]);
    expect(itemFieldValues(item({ firmware: 'WA' }), 'firmware')).toEqual(['wa']);
  });

  test('cocok PENUH: POE* tidak cocok U-POE, *POE* cocok, U-POE* cocok', () => {
    const base = item({ model: 'U-POE' });
    expect(itemMatchesCond(base, cond('model', 'POE*'))).toBe(false);
    expect(itemMatchesCond(base, cond('model', '*POE*'))).toBe(true);
    expect(itemMatchesCond(base, cond('model', 'U-POE*'))).toBe(true);
    expect(itemMatchesCond(base, cond('model', 'u poe'))).toBe(true);
    expect(itemMatchesCond(base, cond('model', 'U-POE+'))).toBe(false);
    expect(itemMatchesCond(item({ model: 'U-POE+' }), cond('model', 'U-POE'))).toBe(false);
    expect(itemMatchesCond(item({ model: 'U-POE+' }), cond('model', 'U-POE*'))).toBe(true);
  });

  test('wildcard di tengah mengikuti urutan potongan', () => {
    const base = item({ model: 'U7-Pro-Max' });
    expect(itemMatchesCond(base, cond('model', 'U7*Max'))).toBe(true);
    expect(itemMatchesCond(base, cond('model', 'U7*Pro*Max'))).toBe(true);
    expect(itemMatchesCond(base, cond('model', 'U7*Max*Pro'))).toBe(false);
    expect(itemMatchesCond(base, cond('model', '*Pro*Pro*'))).toBe(false);
    // potongan tidak boleh tumpang tindih dengan awalan/akhiran
    expect(itemMatchesCond(item({ model: 'ab' }), cond('model', 'ab*b'))).toBe(false);
    expect(itemMatchesCond(item({ model: 'abb' }), cond('model', 'ab*b'))).toBe(true);
  });

  test('medan merk, merk+tipe, nama lain (salah satu cocok), firmware', () => {
    const base = item({ aliases: ['Edge Router', 'ER-X'], firmware: 'WA' });
    expect(itemMatchesCond(base, cond('brand', 'ubiquiti'))).toBe(true);
    expect(itemMatchesCond(base, cond('brand', 'ubi*'))).toBe(true);
    expect(itemMatchesCond(base, cond('brandModel', 'Ubiquiti U-POE*'))).toBe(true);
    expect(itemMatchesCond(base, cond('brandModel', 'POE*'))).toBe(false);
    expect(itemMatchesCond(base, cond('alias', 'ER-X'))).toBe(true);
    expect(itemMatchesCond(base, cond('alias', '*router'))).toBe(true);
    expect(itemMatchesCond(base, cond('alias', 'switch'))).toBe(false);
    expect(itemMatchesCond(base, cond('firmware', 'wa'))).toBe(true);
    expect(itemMatchesCond(item(), cond('firmware', '*a'))).toBe(false);
  });

  test('2.5G dan 25G berbeda; plus bermakna', () => {
    expect(itemMatchesCond(item({ model: 'X-2.5G' }), cond('model', 'x25g'))).toBe(false);
    expect(itemMatchesCond(item({ model: 'X-2.5G' }), cond('model', 'x-2.5g'))).toBe(true);
    expect(itemMatchesCond(item({ model: 'U6+' }), cond('model', 'u6'))).toBe(false);
  });
});

describe('patternIssue', () => {
  test('menolak kosong, terlalu panjang, tanpa huruf/angka', () => {
    expect(patternIssue('model', '')).not.toBeNull();
    expect(patternIssue('model', '   ')).not.toBeNull();
    expect(patternIssue('model', '*')).not.toBeNull();
    expect(patternIssue('model', '**')).not.toBeNull();
    expect(patternIssue('model', '-*-')).not.toBeNull();
    expect(patternIssue('model', 'x'.repeat(101))).not.toBeNull();
    expect(patternIssue('model', 'x'.repeat(100))).toBeNull();
    expect(patternIssue('model', 'POE*')).toBeNull();
    expect(patternIssue('model', '*Omni*')).toBeNull();
  });
});

describe('batas jumlah * (wildcardIssue)', () => {
  test('maksimal 5 tanda *; * berurutan dihitung satu', () => {
    expect(wildcardIssue('*a*b*c*d*e*')).not.toBeNull(); // 6 `*` = di atas batas
    expect(wildcardIssue('*Omni*')).toBeNull();
    expect(wildcardIssue('a*b*c*d*e*f')).toBeNull(); // 5 `*` = tepat di batas
    expect(wildcardIssue('*a*b*c*d*e*f*')).not.toBeNull(); // 7
    expect(wildcardIssue('a***b')).toBeNull(); // digabung jadi satu
    expect(wildcardIssue('*a*b*c*d*e*f*')).toContain('maksimal 5');
  });

  test('readItemFilter (jalur tulis) menolak pola berlebih; parseItemFilter (data tersimpan) tetap memuatnya', () => {
    const many = { field: 'model', pattern: '*a*b*c*d*e*f*' };
    const ok = { field: 'model', pattern: 'a*b*c*d*e*f' };
    const rejected = readItemFilter({ include: [many], exclude: [] });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.message).toContain('kondisi sertakan');
    expect(readItemFilter({ include: [ok], exclude: [] }).ok).toBe(true);
    const exclRejected = readItemFilter({ include: [], exclude: [many] });
    expect(exclRejected.ok).toBe(false);
    // Aturan lama yang sudah tersimpan tidak boleh dibuang diam-diam (exclude hilang = tipe lolos).
    const stored = parseItemFilter(JSON.stringify({ include: [], exclude: [many] }));
    expect(stored?.exclude).toEqual([many]);
  });
});

describe('evaluateItemFilter', () => {
  const filter: ItemFilter = {
    include: [cond('model', 'U-POE*')],
    exclude: [cond('model', '*++')],
  };

  test('include kosong lolos; exclude menang atas include', () => {
    expect(itemPassesFilter(item(), null)).toBe(true);
    expect(itemPassesFilter(item(), { include: [], exclude: [] })).toBe(true);
    expect(itemPassesFilter(item({ model: 'U-POE' }), filter)).toBe(true);
    expect(itemPassesFilter(item({ model: 'U-POE+' }), filter)).toBe(true);
    const out = evaluateItemFilter(item({ model: 'U-POE++' }), filter);
    expect(out.pass).toBe(false);
    expect(out.excludedBy?.pattern).toBe('*++');
    const other = evaluateItemFilter(item({ model: 'U7-Pro' }), filter);
    expect(other).toEqual({ pass: false, notIncluded: true });
  });

  test('hanya exclude: semua lolos kecuali yang cocok', () => {
    const only: ItemFilter = { include: [], exclude: [cond('model', '*omni*')] };
    expect(itemPassesFilter(item({ model: 'AP Omni' }), only)).toBe(false);
    expect(itemPassesFilter(item({ model: 'AP Lite' }), only)).toBe(true);
  });
});

describe('itemFilterLike (cermin SQL)', () => {
  test('wildcard menjadi %; potongan dirapatkan; karakter khusus di-escape', () => {
    expect(itemFilterLike('model', 'U-POE*')).toBe('upoe%');
    expect(itemFilterLike('model', '*POE*')).toBe('%poe%');
    expect(itemFilterLike('model', 'u7*max')).toBe('u7%max');
    expect(itemFilterLike('model', 'U-POE+')).toBe('upoe+');
    expect(itemFilterLike('model', '50%_off')).toBe('50off');
    expect(itemFilterLike('model', 'u7* *max')).toBe('u7%max');
    expect(itemFilterLike('model', '* *poe* *')).toBe('%poe%');
    expect(itemFilterLike('model', 'a*-*b')).toBe('a%b');
  });
});

describe('simpan dan baca', () => {
  test('stringify kosong dan kanonik; parse toleran', () => {
    expect(stringifyItemFilter(null)).toBe('');
    expect(stringifyItemFilter({ include: [], exclude: [] })).toBe('');
    const text = stringifyItemFilter({
      include: [cond('model', ' POE* ')],
      exclude: [],
    });
    expect(JSON.parse(text)).toEqual({
      include: [{ field: 'model', pattern: 'POE*' }],
      exclude: [],
    });
    expect(parseItemFilter(text)).toEqual({
      include: [{ field: 'model', pattern: 'POE*' }],
      exclude: [],
    });
    expect(parseItemFilter('')).toBeNull();
    expect(parseItemFilter('bukan json')).toBeNull();
    expect(parseItemFilter('[]')).toBeNull();
    expect(parseItemFilter('{"include":[{"field":"x","pattern":"a"}],"exclude":[]}')).toBeNull();
  });

  test('readItemFilter memvalidasi bentuk, batas, dan pola', () => {
    expect(readItemFilter({ include: [{ field: 'model', pattern: 'POE*' }], exclude: [] })).toEqual(
      {
        ok: true,
        filter: { include: [{ field: 'model', pattern: 'POE*' }], exclude: [] },
      },
    );
    expect(readItemFilter(null).ok).toBe(false);
    expect(readItemFilter({ include: [{ field: 'nope', pattern: 'a' }] }).ok).toBe(false);
    expect(readItemFilter({ include: [{ field: 'model', pattern: '*' }] }).ok).toBe(false);
    expect(readItemFilter({ include: [{ field: 'model', pattern: 5 }] }).ok).toBe(false);
    const many = Array.from({ length: 21 }, () => ({ field: 'model', pattern: 'a' }));
    expect(readItemFilter({ include: many }).ok).toBe(false);
    expect(readItemFilter({ exclude: many.slice(0, 20) }).ok).toBe(true);
  });
});

describe('merk dengan plus atau titik antar angka (medan Merk + Tipe)', () => {
  test('pola Merk + Tipe cocok untuk merk bernama Net+ dan merk berangka berdesimal', () => {
    const net = item({ brand: 'Net+', model: 'X1' });
    expect(itemMatchesCond(net, cond('brandModel', 'Net+ X1'))).toBe(true);
    expect(itemMatchesCond(net, cond('brandModel', 'Net+ *'))).toBe(true);
    expect(itemMatchesCond(net, cond('brandModel', 'Net X1'))).toBe(false);
    expect(itemMatchesCond(net, cond('brand', 'Net+'))).toBe(true);
    const dotted = item({ brand: 'Wi 2.4 Pro', model: 'Z9' });
    expect(itemMatchesCond(dotted, cond('brandModel', 'Wi 2.4 Pro Z9'))).toBe(true);
    expect(itemMatchesCond(dotted, cond('brandModel', 'Wi 24 Pro Z9'))).toBe(false);
  });

  test('merk biasa dan tipe berplus tetap benar', () => {
    const poe = item({ brand: 'Ubiquiti', model: 'U-POE+' });
    expect(itemMatchesCond(poe, cond('brandModel', 'Ubiquiti U-POE+'))).toBe(true);
    expect(itemMatchesCond(poe, cond('brandModel', 'Ubiquiti U-POE'))).toBe(false);
    expect(itemFieldValues(poe, 'brandModel')).toEqual(['ubiquitiupoe+']);
  });
});

describe('tanda * berurutan digabung', () => {
  test('pola dibakukan dan hasil cocok tidak berubah', () => {
    expect(normalizePattern('  U**POE***  ')).toBe('U*POE*');
    expect(itemFilterLike('model', 'u**poe***')).toBe(itemFilterLike('model', 'u*poe*'));
    expect(itemFilterLike('model', 'u***poe')).toBe('u%poe');
    const poe = item({ model: 'U-POE+' });
    expect(itemMatchesCond(poe, cond('model', 'U***POE*'))).toBe(true);
    expect(itemMatchesCond(poe, cond('model', 'U**X**'))).toBe(false);
  });

  test('bentuk tersimpan dan hasil baca memakai pola yang sudah digabung', () => {
    const read = readItemFilter({ include: [{ field: 'model', pattern: 'a**b***' }] });
    expect(read.ok && read.filter.include[0]?.pattern).toBe('a*b*');
    expect(
      stringifyItemFilter({ include: [{ field: 'model', pattern: 'a***b' }], exclude: [] }),
    ).toBe('{"include":[{"field":"model","pattern":"a*b"}],"exclude":[]}');
    expect(
      parseItemFilter('{"include":[{"field":"model","pattern":"a**b"}],"exclude":[]}')?.include[0]
        ?.pattern,
    ).toBe('a*b');
  });
});
