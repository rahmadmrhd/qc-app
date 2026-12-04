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

/** Keterangan area; `/temp` selalu disebut sebagai folder transfer di router jump. */
export const AREA_HINTS: Record<FileArea, string> = {
  computer: 'Pengaturan dan skrip yang dijalankan di komputer ini',
  router:
    'Berkas yang dikirim ke folder transfer /temp di router jump saat inject, dengan susunan folder yang sama',
};

/** Tujuan berkas router di router jump: susunannya sama dengan di bundel. */
export function tempTargetOf(path: string): string {
  return `/temp/${path}`;
}

/** Nama Merk untuk tampilan: nama saat ini, atau penanda bila Merk belum dipetakan atau sudah terhapus. */
export function brandNameOf(brandName: string, unmapped?: boolean): string {
  if (unmapped === true) return 'Merk belum dipetakan';
  return brandName === '' ? 'Merk dihapus' : brandName;
}
