// Kunci Country Lock selama bundel diunduh (keputusan pemilik 2026-12-03): alasannya masuk ke penahan inject yang sama
// dengan blokir draft (`blockerOf` di mode tunggal, `multi.setBlocked` ke mesin di mode Multi).

import type { BundleStatus, QcBridge } from '@countrylock/bridge-contract';

export const BUNDLE_DOWNLOAD_BLOCK =
  'Bundel Country Lock sedang diunduh. Inject dapat dipakai lagi setelah selesai.';

/**
 * Alasan inject ditahan oleh sinkron bundel: selama unduh, verifikasi, dan aktivasi. Pemeriksaan manifest tidak mengunci
 * (sinkron berkala tak boleh membuat tombol berkedip), dan keadaan akhir apa pun melepas.
 */
export function bundleBlockerOf(status: BundleStatus | null): string | null {
  return status?.state === 'syncing' && status.phase !== 'manifest' ? BUNDLE_DOWNLOAD_BLOCK : null;
}

/**
 * Selama halaman Country Lock tak terpasang, batch Multi tetap berjalan di proses utama: teruskan kunci unduhan ke mesin
 * (pasang saat unduhan mulai, lepas saat berakhir; selain itu alasan draft terakhir). Mengembalikan fungsi berhenti.
 */
export function followBundleHold(bridge: QcBridge, draftReason: string | null): () => void {
  let stopped = false;
  let heard = false;
  let sent: string | null | undefined;
  const push = (status: BundleStatus): void => {
    if (stopped) return;
    const reason = bundleBlockerOf(status) ?? draftReason;
    if (reason === sent) return;
    sent = reason;
    void bridge.multi.setBlocked(reason).catch(() => {
      sent = undefined;
    });
  };
  const unsubscribe = bridge.bundle.onChange((status) => {
    heard = true;
    push(status);
  });
  void bridge.bundle
    .status()
    .then((status) => {
      // Pengumuman yang sudah datang lebih baru daripada pembacaan ini.
      if (!heard) push(status);
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    unsubscribe();
  };
}
