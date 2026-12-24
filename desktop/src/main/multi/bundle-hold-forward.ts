// Penahan inject dari status sinkron bundel milik proses utama sendiri (keputusan pemilik 2026-12-03): mesin Multi
// ditahan selama bundel diunduh, diverifikasi, atau diaktifkan, dan dilepas pada keadaan akhir apa pun, TANPA bergantung
// pada renderer. Batch yang SEDANG berjalan tidak ditahan (keputusan pemilik 2026-12-23): bundel baru tak dipakai di batch
// itu, jadi unduhannya tak mengubah apa pun. (Jendela yang dimuat ulang atau halaman Country Lock yang ditinggalkan tak boleh meninggalkan kunci.)

import type { BundleStatus } from '@countrylock/bridge-contract';
import { bundleBlockerOf } from '@countrylock/bundle-hold';
import type { MultiHost } from './host';

/** Pendengar `onStatus` sinkron bundel yang meneruskan alasan tahan ke host Multi. */
export function forwardBundleHold(host: Pick<MultiHost, 'setBundleHold' | 'isRunning'>) {
  return (status: BundleStatus): void =>
    host.setBundleHold(host.isRunning() ? null : bundleBlockerOf(status));
}
