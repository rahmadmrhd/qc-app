import { describe, expect, test } from 'bun:test';
import {
  extractFileRefs,
  extractRefs,
  hashText,
  ITEM_LIMITS,
  isKeyChar,
  itemKey,
  normalizeKey,
  normalizeModelKey,
  normalizeNewlines,
} from './items';

describe('normalizeKey', () => {
  test('huruf kecil, tanda baca menjadi spasi, spasi dirapikan', () => {
    expect(normalizeKey('ES-24 250W')).toBe('es 24 250w');
    expect(normalizeKey('  Ubiquiti   AF/5XHD ')).toBe('ubiquiti af 5xhd');
    expect(normalizeKey('B DB AC')).toBe('b db ac');
  });

  test('varian penulisan yang sama menghasilkan kunci yang sama', () => {
    const variants = ['ES 24 250W', 'es-24 250w', 'ES_24  250W', '(ES) 24, 250W.'];
    expect(new Set(variants.map(normalizeKey)).size).toBe(1);
  });

  test('hanya tanda baca atau kosong menghasilkan teks kosong', () => {
    expect(normalizeKey('')).toBe('');
    expect(normalizeKey(' -- / .. ')).toBe('');
  });

  test('angka dan huruf bukan-ASCII dipertahankan', () => {
    expect(normalizeKey('Tipe 7Å')).toBe('tipe 7å');
  });

  test('setara implementasi acuan (iterasi titik kode + regex) pada teks acak termasuk surrogate', () => {
    const reference = (text: string): string => {
      let result = '';
      let pendingSpace = false;
      for (const ch of text.toLowerCase()) {
        if (isKeyChar(ch)) {
          if (pendingSpace && result !== '') result += ' ';
          result += ch;
          pendingSpace = false;
        } else {
          pendingSpace = true;
        }
      }
      return result;
    };
    const alphabet = [
      ...'abcXYZ019 -_/.,()',
      String.fromCharCode(
        0x00c5,
        0x0130,
        0x00df,
        0x0301,
        0x4e2d,
        0x0645,
        0x0e01,
        0x0416,
        0x00a0,
        0x2028,
      ),
      String.fromCodePoint(0x1f600),
      String.fromCodePoint(0x1d49c),
      String.fromCharCode(0xd83d),
      String.fromCharCode(0xde00),
    ];
    let seed = 12345;
    const random = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 4294967296;
    };
    for (let n = 0; n < 3000; n++) {
      let text = '';
      const length = Math.floor(random() * 14);
      for (let i = 0; i < length; i++) text += alphabet[Math.floor(random() * alphabet.length)];
      expect(normalizeKey(text)).toBe(reference(text));
    }
  });
});

describe('normalizeModelKey', () => {
  test('plus dipertahankan di mana pun, tipe berbeda hanya karena plus tidak sama kunci', () => {
    expect(normalizeModelKey('U-POE')).toBe('u poe');
    expect(normalizeModelKey('U-POE+')).toBe('u poe+');
    expect(normalizeModelKey('U-POE++')).toBe('u poe++');
    expect(new Set(['U-POE', 'U-POE+', 'U-POE++'].map(normalizeModelKey)).size).toBe(3);
    expect(normalizeModelKey('U6+')).toBe('u6+');
    expect(normalizeModelKey('RB5009UG+S+IN')).toBe('rb5009ug+s+in');
    expect(normalizeModelKey('C53UiG+5HPaxD2HPaxD-US')).toBe('c53uig+5hpaxd2hpaxd us');
  });

  test('titik hanya bermakna di antara dua angka', () => {
    expect(normalizeModelKey('USW-Flex-2.5G-8-PoE')).toBe('usw flex 2.5g 8 poe');
    expect(normalizeModelKey('2.5G')).not.toBe(normalizeModelKey('25G'));
    expect(normalizeModelKey('v1.2.3')).toBe('v1.2.3');
    expect(normalizeModelKey('AX.300')).toBe('ax 300');
    expect(normalizeModelKey('a.1')).toBe('a 1');
    expect(normalizeModelKey('1.a')).toBe('1 a');
    expect(normalizeModelKey('.5')).toBe('5');
  });

  test('tanda hubung dan spasi hanya pemisah, tepi dirapikan, huruf kecil', () => {
    expect(normalizeModelKey('  U7-Pro ')).toBe('u7 pro');
    expect(normalizeModelKey('U7 Pro')).toBe(normalizeModelKey('u7-pro'));
    expect(normalizeModelKey('')).toBe('');
    expect(normalizeModelKey('---')).toBe('');
  });

  test('spasi sebelum plus dirapatkan; spasi sesudah plus tetap pemisah', () => {
    expect(normalizeModelKey('U-POE +')).toBe('u poe+');
    expect(normalizeModelKey('U-POE +')).toBe(normalizeModelKey('U-POE+'));
    expect(normalizeModelKey('U-POE + +')).toBe('u poe++');
    expect(normalizeModelKey('U-POE  +  +')).toBe(normalizeModelKey('U-POE++'));
    expect(normalizeModelKey('U-POE+ 5 pcs')).toBe('u poe+ 5 pcs');
    expect(normalizeModelKey('+ a')).toBe('+ a');
    expect(itemKey('Ubiquiti', 'U-POE +')).toBe(itemKey('Ubiquiti', 'U-POE+'));
  });

  test('normalizeKey tidak berubah: plus dan titik tetap pemisah', () => {
    expect(normalizeKey('U-POE+')).toBe('u poe');
    expect(normalizeKey('2.5G')).toBe('2 5g');
  });
});

describe('itemKey', () => {
  test('bagian tipe memakai kunci tipe (plus bermakna), merk tetap normalizeKey', () => {
    expect(itemKey('Ubiquiti', 'U-POE+')).toBe('ubiquiti u poe+');
    expect(itemKey('Ubiquiti', 'U-POE+')).not.toBe(itemKey('Ubiquiti', 'U-POE'));
    expect(itemKey('Ubi+quiti', 'U6+')).toBe('ubi quiti u6+');
  });

  test('menggabungkan merk dan tipe', () => {
    expect(itemKey('Ubiquiti', 'ES-24 250W')).toBe('ubiquiti es 24 250w');
    expect(itemKey('UBIQUITI', 'es-24 250w')).toBe('ubiquiti es 24 250w');
  });

  test('batas pemisah merk dan tipe tidak kabur: "ab" + "c d" berbeda dari "a" + "bc d"', () => {
    expect(itemKey('ab', 'c d')).not.toBe(itemKey('a', 'bc d'));
  });
});

describe('normalizeNewlines', () => {
  test('CRLF dan CR sendirian menjadi LF', () => {
    const cr = String.fromCharCode(13);
    const lf = String.fromCharCode(10);
    expect(normalizeNewlines(`a${cr}${lf}b${cr}c`)).toBe(`a${lf}b${lf}c`);
    expect(normalizeNewlines('tanpa baris baru')).toBe('tanpa baris baru');
  });
});

describe('hashText', () => {
  test('deterministik, berbeda untuk teks berbeda, dan 8 digit heksa', () => {
    expect(hashText('abc')).toBe(hashText('abc'));
    expect(hashText('abc')).not.toBe(hashText('abd'));
    expect(hashText('')).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('extractFileRefs', () => {
  test('mengambil id dari rujukan gambar qcfile, unik dan berurutan', () => {
    const md = 'A ![x](qcfile:aaa-1) dan ![y](qcfile:bbb_2) lalu ![z](qcfile:aaa-1)';
    expect(extractFileRefs(md)).toEqual(['aaa-1', 'bbb_2']);
  });

  test('mengambil id dari semua bentuk rujukan yang dirender: judul, kurung sudut, gaya referensi', () => {
    const md = [
      '![a](qcfile:aaa "judul")',
      '![b](<qcfile:bbb>)',
      '![c]( qcfile:ccc )',
      '![d][r]',
      '',
      '[r]: qcfile:ddd',
    ].join(String.fromCharCode(10));
    expect(extractFileRefs(md)).toEqual(['aaa', 'bbb', 'ccc', 'ddd']);
  });

  test('mengabaikan rujukan kosong, huruf besar, atau skema lain', () => {
    const md = ['![a](https://x.test/a.png)', '![b](qcfile:)', '![e](QCFILE:eee)'].join(' ');
    expect(extractFileRefs(md)).toEqual([]);
  });

  test('teks tanpa rujukan menghasilkan daftar kosong', () => {
    expect(extractFileRefs('')).toEqual([]);
    expect(extractFileRefs('teks biasa')).toEqual([]);
  });
});

test('ITEM_LIMITS memuat batas PRD FI7', () => {
  expect(ITEM_LIMITS).toMatchObject({
    brand: 60,
    model: 100,
    alias: 100,
    aliases: 10,
    accessoryName: 100,
    accessoryQty: 999,
    accessories: 30,
    attachments: 10,
    jsonCell: 40_000,
  });
});
describe('extractRefs', () => {
  test('skema bebas; sama dengan extractFileRefs untuk qcfile', () => {
    const md = '![a](drive:AAA_1) dan [b](drive:BBB-2) ![c](qcfile:zzz)';
    expect(extractRefs(md, 'drive:')).toEqual(['AAA_1', 'BBB-2']);
    expect(extractRefs(md, 'qcfile:')).toEqual(['zzz']);
    expect(extractFileRefs(md)).toEqual(['zzz']);
  });
});

test('normalizeKey mempertahankan huruf dan angka non-Latin (CJK, Arab, Thai, Kiril)', () => {
  expect(normalizeKey('小米 13')).toBe('小米 13');
  expect(normalizeKey('Xiaomi-小米!')).toBe('xiaomi 小米');
  expect(normalizeKey('Хуавей P40')).toBe('хуавей p40');
  expect(normalizeKey('ซัมซุง')).toBe('ซัมซุง');
  expect(normalizeKey('مرحبا 2')).toBe('مرحبا 2');
  expect(itemKey('小米', '手机')).not.toBe(itemKey('华为', '手机'));
});
