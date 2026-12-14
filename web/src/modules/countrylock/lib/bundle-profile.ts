// Memilih profil Merk dan daftar firmware dari bundel aktif (`BundleDto`). Profil dikunci ke id Merk (`brandId`), sedangkan
// `driver` ('mikrotik' | 'ubiquiti') menentukan cara inject; satu driver dapat dipakai lebih dari satu Merk. Operator
// memilih Merk, jadi tak ada fungsi di sini yang jatuh ke "profil pertama" suatu driver. Murni: tanpa efek samping,
// dites tersendiri.

import type { BundleDto } from '@countrylock/bridge-contract';
import type { Brand } from '@countrylock/script-template';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CatalogItemDto } from '@shared/desktop-catalog';

type BundleLike = Pick<BundleDto, 'settings' | 'firmwares'>;
export type BundleFirmware = BundleDto['firmwares'][number];

/** Nama cadangan Merk bila katalog tak mengenalnya (bundel tidak membawa nama Merk, hanya id). */
export const DRIVER_LABEL: Record<Brand, string> = { mikrotik: 'Mikrotik', ubiquiti: 'Ubiquiti' };

/** Satu pilihan Merk di desktop: Merk yang punya profil di bundel. */
export interface ProfileChoice {
  brandId: string;
  driver: Brand;
  name: string;
  /** Bridge Mode Tunggal profil (`modes.single.interfaceBridge`); dipakai gerbang K2 (Task 7 Ruling, rotasi
   *  interface): opsi Merk berbeda bridge dinonaktifkan di `LinkField` saat rotasi sudah pernah terjadi. */
  bridge: string;
}

/**
 * Pilihan Merk, satu per profil, urut menurut nama. Nama diambil dari katalog Tipe (`brand` item ber-`brandId` sama);
 * tanpa itu nama cara inject. Nama kembar diberi akhiran ` (1)`, ` (2)` menurut urutan profil di bundel.
 */
export function profileChoices(
  bundle: Pick<BundleDto, 'settings'> | null,
  items: readonly Pick<CatalogItemDto, 'brand' | 'brandId'>[],
): ProfileChoice[] {
  const choices = (bundle?.settings.profiles ?? []).map((profile) => ({
    brandId: profile.brandId,
    driver: profile.driver,
    name:
      items.find((item) => item.brandId === profile.brandId)?.brand || DRIVER_LABEL[profile.driver],
    bridge: profile.modes.single.interfaceBridge,
  }));
  const total = new Map<string, number>();
  for (const choice of choices) total.set(choice.name, (total.get(choice.name) ?? 0) + 1);
  const used = new Map<string, number>();
  return choices
    .map((choice) => {
      if (total.get(choice.name) === 1) return choice;
      const index = (used.get(choice.name) ?? 0) + 1;
      used.set(choice.name, index);
      return { ...choice, name: `${choice.name} (${index})` };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
}

/** Profil Merk `brandId`; `null` bila belum dipilih atau bundel tak lagi memuatnya. */
export function profileOf(
  bundle: Pick<BundleDto, 'settings'> | null,
  brandId: string | null,
): ClProfile | null {
  return bundle?.settings.profiles.find((profile) => profile.brandId === brandId) ?? null;
}

/** Driver yang punya minimal satu profil di bundel (urut: Mikrotik lalu Ubiquiti). */
export function driversOf(bundle: Pick<BundleDto, 'settings'> | null): Brand[] {
  return (['mikrotik', 'ubiquiti'] as const).filter((driver) =>
    (bundle?.settings.profiles ?? []).some((profile) => profile.driver === driver),
  );
}

/**
 * Firmware yang dapat dipakai (punya skrip) untuk profil Merk `brandId` bercara inject `driver`, tanpa kode ganda.
 * Kosong bila Merk belum dipilih atau tak punya profil dengan driver itu.
 */
export function firmwaresOf(
  bundle: BundleLike | null,
  driver: Brand,
  brandId: string | null,
): BundleFirmware[] {
  if (!bundle || profileOf(bundle, brandId)?.driver !== driver) return [];
  const seen = new Set<string>();
  const result: BundleFirmware[] = [];
  for (const firmware of bundle.firmwares) {
    if (firmware.brandId !== brandId || firmware.scriptPath === null) continue;
    if (seen.has(firmware.code)) continue;
    seen.add(firmware.code);
    result.push(firmware);
  }
  return result;
}
