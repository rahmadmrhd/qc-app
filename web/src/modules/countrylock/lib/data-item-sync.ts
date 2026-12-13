// Label dan keterangan sinkron Data Item (Tipe/BU/Lokasi offline) untuk `StatusBar` (Task 9, menggantikan
// `CatalogSyncButton` inline di badan halaman — butir 61, satu-satunya tempat sinkron itu tampil, kini di bilah
// status). Murni: tidak membaca jembatan atau hook apa pun, hanya mengubah `CatalogStatus` jadi teks.

import type { CatalogStatus } from '@countrylock/bridge-contract';
import { formatStamp } from '@/lib/format-stamp';

/** Waktu sinkron terakhir untuk tampilan ringkas ("18 Nov 2026 15.30"); `null` bila belum pernah atau tak terbaca. */
export function formatSyncedAt(iso: string | null): string | null {
  if (!iso) return null;
  return Number.isNaN(new Date(iso).getTime()) ? null : formatStamp(iso);
}

export interface DataItemSyncDescription {
  /** Label singkat untuk segmen bilah status. */
  text: string;
  /** Keterangan lebih panjang (judul/tooltip). */
  hint: string;
  warn: boolean;
}

/** `status.state === 'disabled'`/`null` ditangani pemanggil (segmen tak dirender sama sekali); ini hanya untuk sisanya. */
export function describeDataItemSync(status: CatalogStatus): DataItemSyncDescription {
  if (status.state === 'syncing') {
    return { text: 'Menyinkronkan...', hint: 'Sedang menyinkronkan data offline.', warn: false };
  }
  const when = formatSyncedAt(status.syncedAt);
  const last = when ? `Sinkron terakhir: ${when}` : 'Belum pernah sinkron';
  if (status.state === 'error') {
    return {
      text: last,
      hint:
        status.error === 'REJECTED'
          ? 'Server menolak sinkron (token tidak cocok atau Data Item dinonaktifkan di server). Data tersimpan terakhir tetap dipakai.'
          : 'Tidak dapat terhubung ke server. Data tersimpan terakhir tetap dipakai.',
      warn: true,
    };
  }
  return {
    text: last,
    hint: `${last}. Data offline: Tipe, BU, dan Lokasi (${status.itemCount} Tipe).`,
    warn: false,
  };
}
