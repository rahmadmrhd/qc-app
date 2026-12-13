import { parseSettingsFile } from '@shared/countrylock-bundle';
import { describe, expect, test } from 'vitest';
import { defaultProfile, defaultSettings } from './default-settings';
import {
  INJECT_STYLE_LABELS,
  removeProfiles,
  settingsText,
  showsInjectStyle,
  upsertProfile,
  withDriver,
} from './profiles';
import { readServerSettings } from './server-settings';

describe('profil Merk', () => {
  test('label cara inject', () => {
    expect(INJECT_STYLE_LABELS).toEqual({
      mikrotik: 'Seperti Mikrotik (RouterOS)',
      ubiquiti: 'Seperti Ubiquiti (airOS)',
    });
  });

  test('cara inject disembunyikan bila nama Merk menentukannya', () => {
    expect(showsInjectStyle('Mikrotik', null)).toBe(false);
    expect(showsInjectStyle('UBIQUITI', 'ubiquiti')).toBe(false);
    expect(showsInjectStyle('Ruijie', null)).toBe(true);
    expect(showsInjectStyle('Mikrotik', 'ubiquiti')).toBe(true);
    expect(showsInjectStyle(null, null)).toBe(false);
  });

  test('ganti driver hanya menimpa nilai yang masih bawaan', () => {
    const base = defaultProfile('b1', 'mikrotik');
    expect(withDriver(base, 'ubiquiti')).toMatchObject({
      driver: 'ubiquiti',
      username: 'ubnt',
      password: 'ubnt',
      web: 'https://{ip}/',
    });
    const own = { ...base, password: 'rahasia' };
    expect(withDriver(own, 'ubiquiti')).toMatchObject({ username: 'ubnt', password: 'rahasia' });
  });

  test('upsert dan hapus tidak menyentuh profil lain', () => {
    const settings = {
      ...defaultSettings(),
      profiles: [defaultProfile('a', 'mikrotik'), defaultProfile('b', 'ubiquiti')],
    };
    const changed = upsertProfile(settings, { ...defaultProfile('a', 'mikrotik'), username: 'x' });
    expect(changed.profiles.map((p) => p.brandId)).toEqual(['a', 'b']);
    expect(changed.profiles[0]?.username).toBe('x');
    expect(changed.profiles[1]).toBe(settings.profiles[1]);
    expect(removeProfiles(changed, new Set(['a'])).profiles.map((p) => p.brandId)).toEqual(['b']);
  });

  test('upsert Merk baru menambah di akhir', () => {
    const settings = { ...defaultSettings(), profiles: [defaultProfile('a', 'mikrotik')] };
    const changed = upsertProfile(settings, defaultProfile('c', 'ubiquiti'));
    expect(changed.profiles.map((p) => p.brandId)).toEqual(['a', 'c']);
  });
});

describe('teks settings.json', () => {
  test('kanonik dan dibaca kembali sama', () => {
    const settings = { ...defaultSettings(), profiles: [defaultProfile('a', 'mikrotik')] };
    const built = settingsText(settings);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.text.endsWith('}\n')).toBe(true);
    expect(parseSettingsFile(built.text)).toEqual({ ok: true, settings });
  });

  test('isian tak sah ditolak dengan pesan parser', () => {
    const settings = defaultSettings();
    const built = settingsText({
      ...settings,
      router: { ...settings.router, ip: 'bukan alamat' },
    });
    expect(built.ok).toBe(false);
  });

  test('pembaca: skema 2, skema 1 (profil kosong), dan rusak', () => {
    const settings = defaultSettings();
    expect(readServerSettings(JSON.stringify(settings))).toEqual({ kind: 'ok', settings });
    const old = JSON.stringify({
      schema: 1,
      router: settings.router,
      network: settings.network,
    });
    expect(readServerSettings(old)).toEqual({ kind: 'legacy', settings });
    expect(readServerSettings('{').kind).toBe('bad');
  });
});
