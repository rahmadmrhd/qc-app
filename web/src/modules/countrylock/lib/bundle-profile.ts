// Memilih profil Merk dan daftar firmware dari bundel aktif (`BundleDto`). Profil dikunci ke id Merk (`brandId`), sedangkan
// `driver` ('mikrotik' | 'ubiquiti') menentukan cara inject; satu driver dapat dipakai lebih dari satu Merk. Murni: tanpa efek
// samping, dites tersendiri.

import type { BundleDto } from '@countrylock/bridge-contract';
import type { Brand } from '@countrylock/script-template';
import type { ClProfile } from '@shared/countrylock-bundle';

type BundleLike = Pick<BundleDto, 'settings' | 'firmwares'>;
export type BundleFirmware = BundleDto['firmwares'][number];

/** Nama tampilan driver di pilihan Merk (bundel tidak membawa nama Merk, hanya id). */
export const DRIVER_LABEL: Record<Brand, string> = { mikrotik: 'Mikrotik', ubiquiti: 'Ubiquiti' };

/** Profil berdriver `driver`, urut seperti di bundel. */
export function profilesOf(bundle: Pick<BundleDto, 'settings'> | null, driver: Brand): ClProfile[] {
  return (bundle?.settings.profiles ?? []).filter((profile) => profile.driver === driver);
}

/** Driver yang punya minimal satu profil di bundel (urut: Mikrotik lalu Ubiquiti). */
export function driversOf(bundle: Pick<BundleDto, 'settings'> | null): Brand[] {
  return (['mikrotik', 'ubiquiti'] as const).filter(
    (driver) => profilesOf(bundle, driver).length > 0,
  );
}

/**
 * Firmware yang dapat dipakai (punya skrip) untuk semua profil berdriver `driver`, tanpa kode ganda. Dengan `brandId`
 * (Merk Tipe terpilih) yang termasuk driver itu, hanya firmware Merk tersebut.
 */
export function firmwaresOf(
  bundle: BundleLike | null,
  driver: Brand,
  brandId?: string | null,
): BundleFirmware[] {
  if (!bundle) return [];
  const all = profilesOf(bundle, driver);
  const own = brandId ? all.filter((profile) => profile.brandId === brandId) : [];
  const ids = new Set((own.length > 0 ? own : all).map((profile) => profile.brandId));
  const seen = new Set<string>();
  const result: BundleFirmware[] = [];
  for (const firmware of bundle.firmwares) {
    if (!ids.has(firmware.brandId) || firmware.scriptPath === null) continue;
    if (seen.has(firmware.code)) continue;
    seen.add(firmware.code);
    result.push(firmware);
  }
  return result;
}

/**
 * Profil yang dipakai untuk satu inject. Urutan: Merk Tipe terpilih (`tipeBrandId`), lalu Merk pemilik firmware yang
 * dipilih manual, lalu profil pertama berdriver itu. `null` bila bundel tak punya profil untuk driver itu.
 */
export function effectiveProfile(
  bundle: BundleLike | null,
  driver: Brand | null,
  options: { tipeBrandId?: string | null; firmwareCode?: string | null } = {},
): ClProfile | null {
  if (!bundle || !driver) return null;
  const candidates = profilesOf(bundle, driver);
  const { tipeBrandId, firmwareCode } = options;
  if (tipeBrandId) {
    const byTipe = candidates.find((profile) => profile.brandId === tipeBrandId);
    if (byTipe) return byTipe;
  }
  if (firmwareCode) {
    const owner = bundle.firmwares.find(
      (firmware) =>
        firmware.code === firmwareCode &&
        candidates.some((profile) => profile.brandId === firmware.brandId),
    );
    const byFirmware = owner && candidates.find((profile) => profile.brandId === owner.brandId);
    if (byFirmware) return byFirmware;
  }
  return candidates[0] ?? null;
}
