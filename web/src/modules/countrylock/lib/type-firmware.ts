// Mencocokkan Tipe katalog (Data Item `isCountryLock`) dengan pilihan Merk + Firmware di form inject (spek desktop §6.6,
// keputusan pemilik 2026-11-18): Tipe yang punya kode firmware dan ada di bundel aktif mengisi dan mengunci form, seperti
// aplikasi lama. Firmware dan profil Merk datang dari bundel server (`BundleDto`). Murni: tanpa efek samping, dites tersendiri.

import type { BundleDto } from '@countrylock/bridge-contract';
import type { Brand } from '@countrylock/script-template';
import { countryLockBrandOf } from '@shared/countrylock-bundle';
import type { CatalogItemDto } from '@shared/desktop-catalog';
import { effectiveProfile } from './bundle-profile';

export type TypeApplication =
  | { ok: true; brand: Brand; brandId: string; firmwareCode: string; firmwareLabel: string }
  | { ok: false; message: string };

/** Apakah Tipe ini dapat dipakai untuk mengisi form inject, dan bila tidak, mengapa (pesan untuk operator). */
export function resolveTypeApplication(
  item: Pick<CatalogItemDto, 'brand' | 'brandId' | 'firmware'>,
  bundle: Pick<BundleDto, 'settings' | 'firmwares'> | null,
): TypeApplication {
  if (!bundle) return { ok: false, message: 'Belum ada bundel Country Lock di komputer ini.' };
  const driver = countryLockBrandOf(item.brand);
  // Merk Tipe: id Merk bila katalog membawanya (server baru), selain itu profil pertama berdriver yang sama dengan namanya.
  const profile = item.brandId
    ? bundle.settings.profiles.find((candidate) => candidate.brandId === item.brandId)
    : effectiveProfile(bundle, driver);
  if (!profile) {
    return { ok: false, message: `Merk ${item.brand} belum diatur di bundel aktif.` };
  }
  const code = item.firmware ?? '';
  if (code === '') {
    return {
      ok: false,
      message: 'Firmware belum diisi di Data Item. Pilih merk dan firmware secara manual.',
    };
  }
  const entry = bundle.firmwares.find(
    (firmware) => firmware.brandId === profile.brandId && firmware.code === code,
  );
  // Firmware tanpa skrip diperlakukan sama dengan tidak ada: inject-nya pasti ditolak.
  if (!entry || entry.scriptPath === null) {
    return { ok: false, message: 'Firmware ini belum ada di bundel aktif.' };
  }
  return {
    ok: true,
    brand: profile.driver,
    brandId: profile.brandId,
    firmwareCode: entry.code,
    firmwareLabel: entry.label || entry.code,
  };
}

/**
 * Tipe katalog yang boleh dipilih untuk Merk tertentu (daftar Tipe di form inject, seperti `UpdateListTipe` aplikasi
 * lama: hanya Tipe milik merk terpilih), diurut menurut nama Tipe (model) agar stabil antar sinkron.
 */
export function tipeOptionsFor(
  items: readonly CatalogItemDto[],
  brand: Brand | null,
): CatalogItemDto[] {
  if (!brand) return [];
  return items
    .filter((item) => countryLockBrandOf(item.brand) === brand)
    .sort((a, b) => a.model.localeCompare(b.model, 'id', { sensitivity: 'base' }));
}
