import type { CatalogItemDto } from '@shared/desktop-catalog';
import { describe, expect, test } from 'vitest';
import { createFakeBundle, FAKE_MIKROTIK_BRAND_ID, FAKE_UBIQUITI_BRAND_ID } from '../fake-bridge';
import { resolveTypeApplication, tipeBrandIdOf, tipeOptionsFor } from './type-firmware';

const bundle = createFakeBundle();

describe('resolveTypeApplication', () => {
  test('firmware ada di bundel: dapat dipakai dan mengunci form (label jatuh ke kode bila kosong)', () => {
    expect(resolveTypeApplication({ brand: 'Mikrotik', firmware: 'AC' }, bundle)).toEqual({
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
    expect(resolveTypeApplication({ brand: ' UBIQUITI ', firmware: 'WA' }, noLabel)).toMatchObject({
      ok: true,
      brand: 'ubiquiti',
      firmwareLabel: 'WA',
    });
  });

  test('brandId Tipe memilih profil Merk yang tepat (bukan sekadar driver)', () => {
    const result = resolveTypeApplication(
      { brand: 'Ubiquiti', brandId: FAKE_UBIQUITI_BRAND_ID, firmware: 'XW' },
      bundle,
    );
    expect(result).toMatchObject({ ok: true, brandId: FAKE_UBIQUITI_BRAND_ID });
    // Firmware milik Merk lain tidak cocok walau kodenya ada di bundel.
    const other = resolveTypeApplication(
      { brand: 'Ubiquiti', brandId: FAKE_UBIQUITI_BRAND_ID, firmware: 'AC' },
      bundle,
    );
    expect(other).toEqual({ ok: false, message: 'Firmware ini belum ada di bundel aktif.' });
  });

  test('tanpa bundel, Merk di luar bundel, firmware kosong/tak ada, atau tanpa skrip: tak dapat dipakai dengan alasan', () => {
    expect(resolveTypeApplication({ brand: 'Ubiquiti', firmware: 'XW' }, null)).toEqual({
      ok: false,
      message: 'Belum ada bundel Country Lock di komputer ini.',
    });
    const outside = resolveTypeApplication({ brand: 'Cambium', firmware: 'AC' }, bundle);
    expect(outside).toEqual({ ok: false, message: 'Merk Cambium belum diatur di bundel aktif.' });
    for (const firmware of ['', undefined]) {
      const result = resolveTypeApplication({ brand: 'Ubiquiti', firmware }, bundle);
      expect(result.ok ? '' : result.message).toContain('belum diisi');
    }
    const missing = resolveTypeApplication({ brand: 'Ubiquiti', firmware: 'ZZ' }, bundle);
    expect(missing).toEqual({ ok: false, message: 'Firmware ini belum ada di bundel aktif.' });
    const noScript = createFakeBundle({
      firmwares: [{ brandId: FAKE_UBIQUITI_BRAND_ID, code: 'XW', label: 'XW', scriptPath: null }],
    });
    expect(resolveTypeApplication({ brand: 'Ubiquiti', firmware: 'XW' }, noScript)).toEqual({
      ok: false,
      message: 'Firmware ini belum ada di bundel aktif.',
    });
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
    expect(tipeOptionsFor(items, 'ubiquiti', bundle).map((entry) => entry.model)).toEqual([
      'af5xhd',
      'XW',
    ]);
    expect(tipeOptionsFor(items, 'mikrotik', bundle).map((entry) => entry.id)).toEqual(['2']);
  });
  test('brandId menentukan driver lewat profil bundel, apa pun nama Merk-nya', () => {
    const withIds = [
      { ...item('5', 'Merk Lain', 'RB-X'), brandId: FAKE_MIKROTIK_BRAND_ID },
      { ...item('6', 'Mikrotik', 'RB-Y'), brandId: 'brand-di-luar-bundel' },
      { ...item('7', 'Mikrotik', 'RB-Z'), brandId: FAKE_UBIQUITI_BRAND_ID },
    ];
    expect(tipeOptionsFor(withIds, 'mikrotik', bundle).map((entry) => entry.id)).toEqual(['5']);
    expect(tipeOptionsFor(withIds, 'ubiquiti', bundle).map((entry) => entry.id)).toEqual(['7']);
  });
  test('tanpa merk terpilih = kosong; daftar masukan tidak diubah urutannya', () => {
    expect(tipeOptionsFor(items, null, bundle)).toEqual([]);
    tipeOptionsFor(items, 'ubiquiti', bundle);
    expect(items.map((entry) => entry.id)).toEqual(['1', '2', '3', '4']);
  });
});

describe('tipeBrandIdOf', () => {
  test('Merk hasil pencocokan; bila tak dapat dipakai, brandId dari Data Item; tanpa keduanya null', () => {
    const withId = { brand: 'Ubiquiti', brandId: FAKE_UBIQUITI_BRAND_ID, firmware: '' };
    expect(
      tipeBrandIdOf({ item: withId, application: resolveTypeApplication(withId, bundle) }),
    ).toBe(FAKE_UBIQUITI_BRAND_ID);
    const byName = { brand: 'Mikrotik', firmware: 'AC' };
    expect(
      tipeBrandIdOf({ item: byName, application: resolveTypeApplication(byName, bundle) }),
    ).toBe(FAKE_MIKROTIK_BRAND_ID);
    const neither = { brand: 'Mikrotik', firmware: '' };
    expect(
      tipeBrandIdOf({ item: neither, application: resolveTypeApplication(neither, bundle) }),
    ).toBeNull();
    expect(tipeBrandIdOf(null)).toBeNull();
  });
});
