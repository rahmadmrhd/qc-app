import type { ClFileRole } from '@shared/countrylock-bundle';
import type { FileArea } from './file-tree';

export const ROLE_LABELS: Record<ClFileRole, string> = {
  settings: 'Pengaturan',
  script: 'Skrip',
  router: 'Berkas router jump (/temp)',
};

/** Area berkas di halaman Berkas: yang dipakai komputer dan yang dikirim ke router jump. */
export const AREA_LABELS: Record<FileArea, string> = {
  computer: 'Komputer',
  router: 'Router jump',
};

/** Pilihan area untuk `Select` (daftar tetap, bukan relasi). */
export const AREA_OPTIONS = (Object.keys(AREA_LABELS) as FileArea[]).map((value) => ({
  value,
  label: AREA_LABELS[value],
}));

/** Tujuan berkas router di router jump: susunannya sama dengan di bundel. */
export function tempTargetOf(path: string): string {
  return `/temp/${path}`;
}

/** Nama Merk untuk tampilan: nama saat ini, atau penanda bila Merk belum dipetakan atau sudah terhapus. */
export function brandNameOf(brandName: string, unmapped?: boolean): string {
  if (unmapped === true) return 'Merk belum dipetakan';
  return brandName === '' ? 'Merk dihapus' : brandName;
}
