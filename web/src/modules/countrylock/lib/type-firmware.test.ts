import type { CatalogItemDto } from '@shared/desktop-catalog';
import { describe, expect, test } from 'vitest';
import { createFakeBundle, FAKE_MIKROTIK_BRAND_ID, FAKE_UBIQUITI_BRAND_ID } from '../fake-bridge';
import { resolveTypeApplication, tipeOptionsFor } from './type-firmware';

const bundle = createFakeBundle();
const mikrotik = { brandId: FAKE_MIKROTIK_BRAND_ID, driver: 'mikrotik' as const };
const ubiquiti = { brandId: FAKE_UBIQUITI_BRAND_ID, driver: 'ubiquiti' as const };

describe('resolveTypeApplication', () => {
  test('firmware ada di bundel: dapat dipakai dan mengunci form (label jatuh ke kode bila kosong)', () => {
    const byName = { brand: 'Mikrotik', firmware: 'AC' };
    expect(resolveTypeApplication(byName, bundle, FAKE_MIKROTIK_BRAND_ID)).toEqual({
      ok: true,
      brand: 'mikrotik',
      brandId: FAKE_MIKROTIK_BRAND_ID,
      firmwareCode: 'AC',
      firmwareLabel: 'AC 6.x',
    });
    const noLabel = createFakeBundle({
      firmwares: [
        { brandId: FAKE_UBIQUITI_BRAND_ID, code: 'WA', label: '', scriptPath: 'U/wa.txt' },
      ],
    });
    const upper = { brand: ' UBIQUITI ', firmware: 'WA' };
    expect(resolveTypeApplication(upper, noLabel, FAKE_UBIQUITI_BRAND_ID)).toMatchObject({
      ok: true,
      brand: 'ubiquiti',
      firmwareLabel: 'WA',
    });
  });

  test('brandId Tipe memilih profil Merk yang tepat (bukan sekadar driver)', () => {
    const result = resolveTypeApplication(
      { brand: 'Ubiquiti', brandId: FAKE_UBIQUITI_BRAND_ID, firmware: 'XW' },
      bundle,
      null,
    );
    expect(result).toMatchObject({ ok: true, brandId: FAKE_UBIQUITI_BRAND_ID });
    // Firmware milik Merk lain tidak cocok walau kodenya ada di bundel.
    const other = resolveTypeApplication(
      { brand: 'Ubiquiti', brandId: FAKE_UBIQUITI_BRAND_ID, firmware: 'AC' },
      bundle,
      null,
    );
    expect(other).toEqual({ ok: false, message: 'Firmware ini belum ada di bundel aktif.' });
  });

  test('katalog lama tanpa brandId memakai Merk terpilih, tak pernah profil pertama driver', () => {
    const item = { brand: 'Mikrotik', firmware: 'AC' };
    const refused = { ok: false, message: 'Merk Mikrotik belum diatur di bundel aktif.' };
    expect(resolveTypeApplication(item, bundle, null)).toEqual(refused);
    // Merk terpilih bercara inject lain daripada nama Merk Tipe.
    expect(resolveTypeApplication(item, bundle, FAKE_UBIQUITI_BRAND_ID)).toEqual(refused);
  });

  test('tanpa bundel, Merk di luar bundel, firmware kosong/tak ada, atau tanpa skrip: tak dapat dipakai dengan alasan', () => {
    const resolve = (firmware: string | undefined, from = bundle) =>
      resolveTypeApplication({ brand: 'Ubiquiti', firmware }, from, FAKE_UBIQUITI_BRAND_ID);
    expect(resolveTypeApplication({ brand: 'Ubiquiti', firmware: 'XW' }, null, null)).toEqual({
      ok: false,
      message: 'Belum ada bundel Country Lock di komputer ini.',
    });
    const outside = resolveTypeApplication(
      { brand: 'Cambium', brandId: 'di-luar', firmware: 'AC' },
      bundle,
      FAKE_UBIQUITI_BRAND_ID,
    );
    expect(outside).toEqual({ ok: false, message: 'Merk Cambium belum diatur di bundel aktif.' });
    for (const firmware of ['', undefined]) {
      const result = resolve(firmware);
      expect(result.ok ? '' : result.message).toContain('belum diisi');
    }
    const absent = { ok: false, message: 'Firmware ini belum ada di bundel aktif.' };
    expect(resolve('ZZ')).toEqual(absent);
    const noScript = createFakeBundle({
      firmwares: [{ brandId: FAKE_UBIQUITI_BRAND_ID, code: 'XW', label: 'XW', scriptPath: null }],
    });
    expect(resolve('XW', noScript)).toEqual(absent);
  });
});

describe('tipeOptionsFor', () => {
  const item = (id: string, brand: string, model: string) =>
    ({
      id,
      brand,
      model,
      aliases: [],
      businessUnits: [],
      stickerIds: [],
      stickerPhotos: [],
    }) as CatalogItemDto;
  const items = [
    item('1', 'Ubiquiti', 'XW'),
    item('2', 'Mikrotik', 'RB-750'),
    item('3', 'Ubiquiti', 'af5xhd'),
    item('4', 'Cambium', 'ePMP'),
  ];

  test('tanpa brandId (katalog lama): menurut nama Merk, urut menurut model tanpa peduli huruf besar/kecil', () => {
    expect(tipeOptionsFor(items, ubiquiti).map((entry) => entry.model)).toEqual(['af5xhd', 'XW']);
    expect(tipeOptionsFor(items, mikrotik).map((entry) => entry.id)).toEqual(['2']);
  });
  test('brandId harus sama dengan Merk terpilih, apa pun nama Merk atau drivernya', () => {
    const withIds = [
      { ...item('5', 'Merk Lain', 'RB-X'), brandId: FAKE_MIKROTIK_BRAND_ID },
      { ...item('6', 'Mikrotik', 'RB-Y'), brandId: 'merk-mikrotik-lain' },
      { ...item('7', 'Mikrotik', 'RB-Z'), brandId: FAKE_UBIQUITI_BRAND_ID },
    ];
    expect(tipeOptionsFor(withIds, mikrotik).map((entry) => entry.id)).toEqual(['5']);
    expect(tipeOptionsFor(withIds, ubiquiti).map((entry) => entry.id)).toEqual(['7']);
  });
  test('tanpa merk terpilih = kosong; daftar masukan tidak diubah urutannya', () => {
    expect(tipeOptionsFor(items, null)).toEqual([]);
    tipeOptionsFor(items, ubiquiti);
    expect(items.map((entry) => entry.id)).toEqual(['1', '2', '3', '4']);
  });
});
