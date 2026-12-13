// Kunci masukan layanan router yang berasal dari jaringan komputer: hanya jenis verdict dan pintasannya yang berarti bagi
// router. Perubahan lain di `NetworkStatus` (busy, held, pesan, planText, checkedAt) tidak boleh membatalkan pemeriksaan
// router yang sedang berjalan (mis. pencarian MNDP 65 detik).

import type { NetworkStatus } from '@countrylock/network';

export function networkInputKey(status: NetworkStatus): string {
  return `${status.verdict.kind}:${status.bypassed}`;
}
