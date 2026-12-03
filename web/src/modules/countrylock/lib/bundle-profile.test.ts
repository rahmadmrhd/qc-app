import type { ClProfile } from '@shared/countrylock-bundle';
import { describe, expect, test } from 'vitest';
import { createFakeBundle, FAKE_MIKROTIK_BRAND_ID, FAKE_UBIQUITI_BRAND_ID } from '../fake-bridge';
import { driversOf, effectiveProfile, firmwaresOf, profilesOf } from './bundle-profile';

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

describe('bundle-profile', () => {
  test('driversOf dan profilesOf', () => {
    expect(driversOf(bundle)).toEqual(['mikrotik', 'ubiquiti']);
    expect(driversOf(null)).toEqual([]);
    expect(profilesOf(two, 'mikrotik').map((p) => p.brandId)).toEqual([
      FAKE_MIKROTIK_BRAND_ID,
      'm2',
    ]);
  });

  test('firmwaresOf: hanya yang punya skrip, tanpa kode ganda, lintas profil satu driver', () => {
    expect(firmwaresOf(two, 'mikrotik').map((f) => f.code)).toEqual(['AC', 'WA', 'ZZ']);
    expect(firmwaresOf(two, 'ubiquiti').map((f) => f.code)).toEqual(['XW']);
    expect(firmwaresOf(null, 'mikrotik')).toEqual([]);
  });

  test('firmwaresOf dengan Merk Tipe: hanya firmware Merk itu; Merk di luar driver diabaikan', () => {
    expect(firmwaresOf(two, 'mikrotik', 'm2').map((f) => f.code)).toEqual(['ZZ', 'AC']);
    expect(firmwaresOf(two, 'mikrotik', 'tak-dikenal').map((f) => f.code)).toEqual([
      'AC',
      'WA',
      'ZZ',
    ]);
    expect(firmwaresOf(two, 'ubiquiti', 'm2').map((f) => f.code)).toEqual(['XW']);
  });

  test('effectiveProfile: Merk Tipe, lalu pemilik firmware, lalu profil pertama driver', () => {
    expect(effectiveProfile(two, 'mikrotik', { tipeBrandId: 'm2' })?.brandId).toBe('m2');
    expect(effectiveProfile(two, 'mikrotik', { firmwareCode: 'ZZ' })?.brandId).toBe('m2');
    expect(effectiveProfile(two, 'mikrotik')?.brandId).toBe(FAKE_MIKROTIK_BRAND_ID);
    // Merk Tipe dari driver lain diabaikan.
    expect(effectiveProfile(two, 'ubiquiti', { tipeBrandId: 'm2' })?.brandId).toBe(
      FAKE_UBIQUITI_BRAND_ID,
    );
    expect(effectiveProfile(two, null)).toBeNull();
    expect(effectiveProfile(null, 'mikrotik')).toBeNull();
  });
});
