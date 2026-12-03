import {
  type ClDriver,
  type ClProfile,
  type ClSettings,
  countryLockBrandOf,
  parseSettingsFile,
} from '@shared/countrylock-bundle';
import { defaultProfile } from './default-settings';

/** Label "Cara inject" (nilai data tetap `driver`). */
export const INJECT_STYLE_LABELS: Record<ClDriver, string> = {
  mikrotik: 'Seperti Mikrotik (RouterOS)',
  ubiquiti: 'Seperti Ubiquiti (airOS)',
};

/**
 * Field "Cara inject" hanya perlu bila nama Merk tidak menentukannya, atau profil tersimpan memakai cara yang berbeda
 * dari tebakan nama. Nama belum diketahui (`null`) = belum ditampilkan.
 */
export function showsInjectStyle(brandName: string | null, savedDriver: ClDriver | null): boolean {
  if (brandName === null) return false;
  const guess = countryLockBrandOf(brandName);
  return guess === null || (savedDriver !== null && savedDriver !== guess);
}

/** Mengganti profil ber-Merk sama di tempatnya; Merk baru ditambah di akhir. Profil lain tidak disentuh. */
export function upsertProfile(settings: ClSettings, profile: ClProfile): ClSettings {
  const known = settings.profiles.some((other) => other.brandId === profile.brandId);
  return {
    ...settings,
    profiles: known
      ? settings.profiles.map((other) => (other.brandId === profile.brandId ? profile : other))
      : [...settings.profiles, profile],
  };
}

export function removeProfiles(settings: ClSettings, brandIds: ReadonlySet<string>): ClSettings {
  return {
    ...settings,
    profiles: settings.profiles.filter((profile) => !brandIds.has(profile.brandId)),
  };
}

/** Ganti cara inject: username, sandi, dan alamat web ikut bawaan baru hanya bila masih bawaan yang lama. */
export function withDriver(profile: ClProfile, driver: ClDriver): ClProfile {
  const before = defaultProfile(profile.brandId, profile.driver);
  const after = defaultProfile(profile.brandId, driver);
  const follow = (key: 'username' | 'password' | 'web') =>
    profile[key] === before[key] ? after[key] : profile[key];
  return {
    ...profile,
    driver,
    username: follow('username'),
    password: follow('password'),
    web: follow('web'),
  };
}

/** Teks `settings.json` kanonik; divalidasi lewat parser yang sama dengan server. */
export function settingsText(
  settings: ClSettings,
): { ok: true; text: string } | { ok: false; error: string } {
  const parsed = parseSettingsFile(JSON.stringify(settings));
  if (!parsed.ok) return parsed;
  return { ok: true, text: `${JSON.stringify(parsed.settings, null, 2)}\n` };
}
