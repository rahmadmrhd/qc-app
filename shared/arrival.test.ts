import { describe, expect, test } from 'bun:test';
import {
  ARRIVAL_LIMITS,
  arrivalEntryNumber,
  arrivalMismatchMessage,
  COUNTRY_CODES,
  skuKeyOf,
  stripCountryCode,
} from './arrival';

describe('konstanta Barang Masuk', () => {
  test('daftar kode negara dan batas sesuai spek', () => {
    expect([...COUNTRY_CODES]).toEqual(['EU', 'US', 'UK', 'AU', 'JP', 'BR', 'CN']);
    expect(ARRIVAL_LIMITS).toEqual({
      poMax: 100,
      noteMax: 5000,
      skuMax: 100,
      cartonMax: 64,
      chunkRows: 500,
    });
  });
});

describe('stripCountryCode', () => {
  test('membuang kode negara di akhir SKU dengan pemisah strip, spasi, atau kurung', () => {
    expect(stripCountryCode('U-PoE-EU')).toBe('U-PoE');
    expect(stripCountryCode('POE-24-12W(EU)')).toBe('POE-24-12W');
    expect(stripCountryCode('POE-24-12W (EU)')).toBe('POE-24-12W');
    expect(stripCountryCode('POE-24-12W-G EU')).toBe('POE-24-12W-G');
    expect(stripCountryCode('USW-Pro-Max-16-eu')).toBe('USW-Pro-Max-16');
    expect(stripCountryCode('U-PoE+-EU')).toBe('U-PoE+');
    expect(stripCountryCode('X  EU')).toBe('X');
    expect(stripCountryCode('  U-PoE-US  ')).toBe('U-PoE');
  });

  test('mempertahankan varian non-kode-negara dan SKU yang seluruhnya kode negara', () => {
    expect(stripCountryCode('U7-PRO-XG-B')).toBe('U7-PRO-XG-B');
    expect(stripCountryCode('RD-5G30-LW')).toBe('RD-5G30-LW');
    expect(stripCountryCode('AF-5G30-S45')).toBe('AF-5G30-S45');
    expect(stripCountryCode('EU')).toBe('EU');
    expect(stripCountryCode('(EU)')).toBe('(EU)');
    expect(stripCountryCode('-EU')).toBe('-EU');
  });
});

describe('skuKeyOf', () => {
  test('memakai normalizeModelKey setelah membuang kode negara sehingga + dibedakan', () => {
    expect(skuKeyOf('U-PoE+-EU')).not.toBe(skuKeyOf('U-PoE-EU'));
    expect(skuKeyOf('U-PoE++-EU')).not.toBe(skuKeyOf('U-PoE+-EU'));
    expect(skuKeyOf('U-PoE-EU')).toBe(skuKeyOf('u-poe'));
    expect(skuKeyOf('POE-24-12W(EU)')).toBe(skuKeyOf('POE-24-12W-US'));
  });
});

describe('arrivalMismatchMessage', () => {
  test('menghasilkan kalimat penolakan persis sesuai Global Constraints', () => {
    expect(
      arrivalMismatchMessage('BP26060403945', 'U7-Pro-XG', {
        itemName: 'RD-5G30-LW',
        entryNumber: 'BM/UNF/2612-0003',
        cartonId: 'CZ2607901218',
      }),
    ).toBe(
      'Serial BP26060403945 tercatat datang sebagai RD-5G30-LW (Barang Masuk BM/UNF/2612-0003, karton CZ2607901218), sedangkan yang dipilih U7-Pro-XG. Periksa kembali tipe yang dipilih.',
    );
  });

  test('bila cartonId kosong atau hanya spasi, tulis tanpa bagian karton', () => {
    expect(
      arrivalMismatchMessage('BP26060403945', 'U7-Pro-XG', {
        itemName: 'RD-5G30-LW',
        entryNumber: 'BM/UNF/2612-0003',
        cartonId: '',
      }),
    ).toBe(
      'Serial BP26060403945 tercatat datang sebagai RD-5G30-LW (Barang Masuk BM/UNF/2612-0003), sedangkan yang dipilih U7-Pro-XG. Periksa kembali tipe yang dipilih.',
    );
    expect(
      arrivalMismatchMessage('BP26060403945', 'U7-Pro-XG', {
        itemName: 'RD-5G30-LW',
        entryNumber: 'BM/UNF/2612-0003',
        cartonId: '   ',
      }),
    ).toBe(
      'Serial BP26060403945 tercatat datang sebagai RD-5G30-LW (Barang Masuk BM/UNF/2612-0003), sedangkan yang dipilih U7-Pro-XG. Periksa kembali tipe yang dipilih.',
    );
  });
});

describe('arrivalEntryNumber', () => {
  test('memformat nomor entry BM/<kode>/<YYMM>-<NNNN> menurut WIB', () => {
    expect(arrivalEntryNumber('UNF', new Date('2026-12-18T05:00:00Z'), 3)).toBe('BM/UNF/2612-0003');
    // 2026-12-31T17:00:00Z = 2027-01-01 00:00:00 WIB -> 2701
    expect(arrivalEntryNumber('UNF', new Date('2026-12-31T17:00:00Z'), 12)).toBe(
      'BM/UNF/2701-0012',
    );
  });
});
