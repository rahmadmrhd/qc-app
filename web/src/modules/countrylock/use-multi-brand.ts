// Merk mode Multi-Device. Keadaannya hidup di halaman, bukan di form: form dilepas saat bundel tak punya lagi Merk bercara
// inject Ubiquiti, dan Merk yang sudah dikosongkan harus tetap kosong sesudah form itu kembali. Sama dengan mode tunggal,
// Merk yang hilang tak pernah diganti Merk lain diam-diam (keputusan pemilik 2026-12-04).

import type { BundleDto } from '@countrylock/bridge-contract';
import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { useCallback, useMemo, useState } from 'react';
import { type ProfileChoice, profileChoices } from './lib/bundle-profile';

/** Cara inject mode Multi: selalu Ubiquiti (aplikasi lama juga tidak mendukung Mikrotik di Multi). */
export const MULTI_BRAND = 'ubiquiti' as const;

interface Held {
  /** Merk yang sedang berlaku di form. */
  brandId: string | null;
  /** Sudah pernah ada Merk yang berlaku: sejak itu hanya operator yang boleh mengisinya. */
  used: boolean;
}

const UNUSED: Held = { brandId: null, used: false };

export interface UseMultiBrand {
  /** Merk yang punya profil bercara inject Ubiquiti di bundel. */
  choices: ProfileChoice[];
  brand: ProfileChoice | null;
  pick(brandId: string): void;
  /** Operator menutup form (kembali ke mode Tunggal): form berikutnya mulai baru, kecuali Merk-nya dikosongkan. */
  close(): void;
}

export function useMultiBrand(
  bundle: BundleDto | null,
  catalog: DesktopCatalogDto | null,
  /** Form Multi sedang tampil. */
  open: boolean,
): UseMultiBrand {
  const choices = useMemo(
    () =>
      profileChoices(bundle, catalog?.items ?? []).filter(
        (choice) => choice.driver === MULTI_BRAND,
      ),
    [bundle, catalog],
  );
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
