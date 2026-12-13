import type { ClProfile } from '@shared/countrylock-bundle';
import { describe, expect, test } from 'vitest';
import { createFakeBundle, FAKE_MIKROTIK_BRAND_ID, FAKE_UBIQUITI_BRAND_ID } from '../fake-bridge';
import { driversOf, firmwaresOf, profileChoices, profileOf } from './bundle-profile';

const bundle = createFakeBundle();
const second = { ...(bundle.settings.profiles[0] as ClProfile), brandId: 'm2', username: 'op2' };
const two = createFakeBundle({
  settings: { ...bundle.settings, profiles: [...bundle.settings.profiles, second] },
  firmwares: [
    ...bundle.firmwares,
    { brandId: 'm2', code: 'ZZ', label: 'ZZ', scriptPath: 'M2/zz.txt' },
    { brandId: 'm2', code: 'AC', label: 'AC dup', scriptPath: 'M2/ac.txt' },
    { brandId: 'm2', code: 'NOSCRIPT', label: 'x', scriptPath: null },
  ],
});

/** Bundel berisi profil menurut pasangan id Merk dan driver. */
function bundleWith(pairs: [string, ClProfile['driver']][]) {
  const base = bundle.settings.profiles[0] as ClProfile;
  return createFakeBundle({
    settings: {
      ...bundle.settings,
      profiles: pairs.map(([brandId, driver]) => ({ ...base, brandId, driver })),
    },
  });
}

describe('bundle-profile', () => {
  test('driversOf dan profileOf: tak pernah jatuh ke profil pertama', () => {
    expect(driversOf(bundle)).toEqual(['mikrotik', 'ubiquiti']);
    expect(driversOf(null)).toEqual([]);
    expect(profileOf(two, 'm2')?.username).toBe('op2');
    expect(profileOf(two, 'tak-dikenal')).toBeNull();
    expect(profileOf(two, null)).toBeNull();
    expect(profileOf(null, 'm2')).toBeNull();
  });

  test('firmwaresOf: hanya Merk itu, yang punya skrip, tanpa kode ganda', () => {
    expect(firmwaresOf(two, 'mikrotik', FAKE_MIKROTIK_BRAND_ID).map((f) => f.code)).toEqual([
      'AC',
      'WA',
    ]);
    expect(firmwaresOf(two, 'mikrotik', 'm2').map((f) => f.code)).toEqual(['ZZ', 'AC']);
    expect(firmwaresOf(two, 'ubiquiti', FAKE_UBIQUITI_BRAND_ID).map((f) => f.code)).toEqual(['XW']);
    // Belum dipilih, tak dikenal, atau cara inject lain: kosong, bukan gabungan.
    expect(firmwaresOf(two, 'mikrotik', null)).toEqual([]);
    expect(firmwaresOf(two, 'mikrotik', 'tak-dikenal')).toEqual([]);
    expect(firmwaresOf(two, 'ubiquiti', 'm2')).toEqual([]);
    expect(firmwaresOf(null, 'mikrotik', 'm2')).toEqual([]);
  });

  test('nama Merk diambil dari katalog, cadangan nama cara inject, kembar diberi nomor', () => {
    const named = bundleWith([
      ['m1', 'mikrotik'],
      ['m2', 'mikrotik'],
      ['r1', 'mikrotik'],
    ]);
    expect(
      profileChoices(named, [{ brand: 'Ruijie', brandId: 'r1' }]).map((c) => [c.brandId, c.name]),
    ).toEqual([
      ['m1', 'Mikrotik (1)'],
      ['m2', 'Mikrotik (2)'],
      ['r1', 'Ruijie'],
    ]);
    expect(profileChoices(null, [])).toEqual([]);
  });

  test('profileChoices menyertakan bridge Mode Tunggal profil (K2, Task 7 Ruling: dipakai gerbang Merk rotasi)', () => {
    const base = bundle.settings.profiles[0] as ClProfile;
    const withBridges = createFakeBundle({
      settings: {
        ...bundle.settings,
        profiles: [
          {
            ...base,
            brandId: 'm1',
            modes: {
              ...base.modes,
              single: { ...base.modes.single, interfaceBridge: 'BridgeAll' },
            },
          },
          {
            ...base,
            brandId: 'm2',
            modes: {
              ...base.modes,
              single: { ...base.modes.single, interfaceBridge: 'UBNTSingle' },
            },
          },
        ],
      },
    });
    expect(profileChoices(withBridges, []).map((c) => [c.brandId, c.bridge])).toEqual([
      ['m1', 'BridgeAll'],
      ['m2', 'UBNTSingle'],
    ]);
  });
});
