// Tipe status sinkron dan DTO bundel Country Lock yang dibagi proses utama desktop dan UI web (lewat jembatan). Hanya tipe:
// tanpa nilai runtime, tanpa zod, agar preload tak menarik apa pun dari sini.

import type { ClManifest, ClSettings } from '../../shared/countrylock-bundle';

/**
 * Galat sinkron bundel yang sampai ke UI. `RATE_LIMITED` membawa `retryAfterSeconds` pada status. `DISK` = operasi berkas
 * lokal gagal, baca maupun tulis (disk penuh, berkas terkunci, izin ditolak; berkas yang memang tak ada bukan `DISK`),
 * saat sinkron maupun saat bundel dimuat; `UNAVAILABLE` hanya untuk jaringan/server.
 */
export type BundleSyncError =
  | 'UNAVAILABLE'
  | 'DISK'
  | 'REJECTED'
  | 'NO_BUNDLE'
  | 'APP_TOO_OLD'
  | 'CORRUPT'
  | 'RATE_LIMITED'
  | 'INVALID';

/** Tahap sinkron yang sedang berjalan. */
export type BundlePhase = 'manifest' | 'download' | 'verify' | 'activate';

/** Satu berkas yang sedang diunduh. */
export interface BundleActiveDownload {
  /** Jalur berkas di bundel (jalur pertama bila beberapa jalur berisi sama). */
  name: string;
  /** Byte yang sudah ada di disk, termasuk sisa unduhan yang dilanjutkan. */
  received: number;
  size: number;
  /** 10 detik tidak menerima data. */
  stalled?: boolean;
}

/**
 * Kemajuan unduhan: berkas selesai dari total yang perlu diunduh. Field ukuran opsional karena desktop berjembatan lama
 * hanya mengirim hitungan berkas.
 */
export interface BundleProgress {
  done: number;
  total: number;
  doneBytes?: number;
  totalBytes?: number;
  active?: BundleActiveDownload[];
}

export interface BundleStatus {
  state: 'disabled' | 'idle' | 'syncing' | 'ok' | 'error';
  phase: BundlePhase | null;
  /** Kemajuan unduhan; `null` di luar tahap unduh. */
  progress: BundleProgress | null;
  /** Nomor bundel yang sedang dipakai (aktif); `null` bila belum ada. */
  activeNumber: number | null;
  /** Nomor bundel yang sudah terunduh dan menunggu dipakai; `null` bila tak ada. */
  readyNumber: number | null;
  /** Waktu sinkron sukses terakhir (ISO UTC); `null` bila belum pernah. */
  syncedAt: string | null;
  error: BundleSyncError | null;
  /** Sisa penahanan 429 dalam detik; `null` di luar `RATE_LIMITED`. */
  retryAfterSeconds: number | null;
  /**
   * Bundel lokal ada tetapi tak satu pun lolos verifikasi saat dimuat. Bertahan walau sinkron berikutnya gagal karena hal
   * lain, sampai pemuat berhasil lagi.
   */
  damaged?: boolean;
}

/** Bundel aktif untuk renderer. `settings.router.password` SELALU dikosongkan sebelum sampai ke renderer. */
export interface BundleDto {
  number: number;
  computerHash: string;
  routerHash: string;
  settings: ClSettings;
  firmwares: ClManifest['firmwares'];
  routerFileCount: number;
}
