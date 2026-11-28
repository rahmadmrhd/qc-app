import type { ClDriver, ClFileRole } from '@shared/countrylock-bundle';

export const ROLE_LABELS: Record<ClFileRole, string> = {
  settings: 'Pengaturan',
  script: 'Skrip',
  router: 'Berkas router',
};

/** Jenis driver inject (cara skrip dijalankan), bukan identitas Merk. */
export const DRIVER_LABELS: Record<ClDriver, string> = {
  mikrotik: 'Mikrotik',
  ubiquiti: 'Ubiquiti',
};

export const DRIVER_OPTIONS: { value: ClDriver; label: string }[] = [
  { value: 'mikrotik', label: DRIVER_LABELS.mikrotik },
  { value: 'ubiquiti', label: DRIVER_LABELS.ubiquiti },
];

/** Nama Merk untuk tampilan: nama saat ini, atau penanda bila Merk belum dipetakan atau sudah terhapus. */
export function brandNameOf(brandName: string, unmapped?: boolean): string {
  if (unmapped === true) return 'Merk belum dipetakan';
  return brandName === '' ? 'Merk dihapus' : brandName;
}
