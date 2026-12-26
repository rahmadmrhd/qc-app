// Merk mode Multi-Device. Keadaannya hidup di halaman, bukan di form: form dilepas saat bundel tak punya lagi Merk yang
// bisa dipakai di Multi, dan Merk yang sudah dikosongkan harus tetap kosong sesudah form itu kembali. Sama dengan mode tunggal,
// Merk yang hilang tak pernah diganti Merk lain diam-diam (keputusan pemilik 2026-12-04).

import type { BundleDto } from '@countrylock/bridge-contract';
import type { CatalogItemDto } from '@shared/desktop-catalog';
import { useCallback, useState } from 'react';
import { type ProfileChoice, profileChoices } from './lib/bundle-profile';
import { tipeOptionsFor } from './lib/type-firmware';

/** Tipe yang boleh dipakai di Multi. Mikrotik hanya yang boleh paralel: yang lain beralamat pabrik sama semua. */
export function multiTipeOptions(
  items: readonly CatalogItemDto[],
  choice: Pick<ProfileChoice, 'brandId' | 'driver'> | null,
): CatalogItemDto[] {
  const options = tipeOptionsFor(items, choice);
  return choice?.driver === 'mikrotik'
    ? options.filter((item) => item.parallelInject === true)
    : options;
}

/** Merk untuk mode Multi: semua Ubiquiti, dan Mikrotik yang punya Tipe paralel (`mikrotik` = didukung aplikasi). */
export function multiChoices(
  bundle: BundleDto | null,
  items: readonly CatalogItemDto[],
  mikrotik: boolean,
): ProfileChoice[] {
  return profileChoices(bundle, items).filter(
    (choice) =>
      choice.driver === 'ubiquiti' || (mikrotik && multiTipeOptions(items, choice).length > 0),
  );
}

interface Held {
  /** Merk yang sedang berlaku di form. */
  brandId: string | null;
  /** Sudah pernah ada Merk yang berlaku: sejak itu hanya operator yang boleh mengisinya. */
  used: boolean;
}

const UNUSED: Held = { brandId: null, used: false };

export interface UseMultiBrand {
  /** Merk yang bisa dipakai di Multi (`multiChoices`). */
  choices: ProfileChoice[];
  brand: ProfileChoice | null;
  pick(brandId: string): void;
  /** Operator menutup form (kembali ke mode Tunggal): form berikutnya mulai baru, kecuali Merk-nya dikosongkan. */
  close(): void;
}

export function useMultiBrand(
  bundle: BundleDto | null,
  choices: ProfileChoice[],
  /** Form Multi sedang tampil. */
  open: boolean,
): UseMultiBrand {
  const [held, setHeld] = useState<Held>(UNUSED);
  const brand = choices.find((choice) => choice.brandId === held.brandId) ?? null;
  // Disesuaikan saat render agar form tak pernah melihat Merk basi. Tanpa bundel daftar Merk belum diketahui.
  if (bundle !== null) {
    const only = choices.length === 1 ? choices[0] : undefined;
    if (held.brandId !== null && brand === null) setHeld({ brandId: null, used: true });
    else if (open && !held.used && only) setHeld({ brandId: only.brandId, used: true });
  }

  const pick = useCallback((brandId: string) => setHeld({ brandId, used: true }), []);
  const close = useCallback(
    () => setHeld((current) => (current.used && current.brandId === null ? current : UNUSED)),
    [],
  );

  return { choices, brand, pick, close };
}
