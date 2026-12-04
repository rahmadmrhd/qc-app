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

/** Keterangan area; `/temp` selalu disebut sebagai folder transfer di router jump. */
export const AREA_HINTS: Record<FileArea, string> = {
  computer: 'Pengaturan dan skrip yang dijalankan di komputer ini',
  router: 'Berkas yang dikirim ke folder transfer /temp di router jump saat inject',
};

/** Tujuan berkas router di router jump: selalu datar di `/temp/<nama dasar>`. */
export function tempTargetOf(path: string): string {
  return `/temp/${path.slice(path.lastIndexOf('/') + 1)}`;
}

/** Nama Merk untuk tampilan: nama saat ini, atau penanda bila Merk belum dipetakan atau sudah terhapus. */
export function brandNameOf(brandName: string, unmapped?: boolean): string {
  if (unmapped === true) return 'Merk belum dipetakan';
  return brandName === '' ? 'Merk dihapus' : brandName;
}
