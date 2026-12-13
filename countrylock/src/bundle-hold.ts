// Penahanan inject selama bundel Country Lock diunduh (keputusan pemilik 2026-12-03). Satu definisi untuk proses utama
// (yang menahan mesin Multi dari status sinkronnya sendiri) dan renderer (yang menahan mode tunggal dan tombol Mulai Multi).

import type { BundleStatus } from './bundle-types';

export const BUNDLE_DOWNLOAD_BLOCK =
  'Bundel Country Lock sedang diunduh. Inject dapat dipakai lagi setelah selesai.';

/**
 * Alasan inject ditahan oleh sinkron bundel: selama unduh, verifikasi, dan aktivasi. Pemeriksaan manifest tidak mengunci
 * (sinkron berkala tak boleh membuat tombol berkedip), dan keadaan akhir apa pun (berhasil, gagal, nonaktif) melepas.
 */
export function bundleBlockerOf(
  status: Pick<BundleStatus, 'state' | 'phase'> | null,
): string | null {
  return status?.state === 'syncing' && status.phase !== 'manifest' ? BUNDLE_DOWNLOAD_BLOCK : null;
}
