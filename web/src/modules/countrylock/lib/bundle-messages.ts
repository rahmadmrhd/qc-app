// Teks status sinkron bundel Country Lock untuk pengguna (santai, tanpa istilah teknis). Murni.

import type { BundleStatus } from '@countrylock/bridge-contract';

/** Judul tahap sinkron yang sedang berjalan (`null` = tak ada tahap yang perlu ditampilkan). */
export function bundlePhaseLabel(status: BundleStatus): string {
  const { phase, progress } = status;
  switch (phase) {
    case 'manifest':
      return 'Memeriksa bundel';
    case 'download':
      return progress && progress.total > 0
        ? `Mengunduh ${progress.done} dari ${progress.total} berkas`
        : 'Mengunduh berkas';
    case 'verify':
      return 'Memverifikasi';
    case 'activate':
      return 'Mengaktifkan';
    default:
      return 'Menyinkronkan bundel';
  }
}

/** Persentase unduhan 0-100 (`null` bila belum ada hitungan). */
export function bundleProgressPercent(status: BundleStatus): number | null {
  const { progress } = status;
  if (!progress || progress.total <= 0) return null;
  return Math.min(100, Math.round((progress.done / progress.total) * 100));
}

/** Pesan galat sinkron terakhir; `null` bila tak ada galat. */
export function bundleErrorMessage(status: BundleStatus): string | null {
  if (status.state === 'disabled') return 'Sinkron bundel tidak aktif pada build ini.';
  switch (status.error) {
    case null:
      return null;
    case 'UNAVAILABLE':
      return 'Tidak dapat menghubungi server. Cek koneksi lalu coba lagi.';
    case 'REJECTED':
    case 'NO_BUNDLE':
      return 'Server belum punya bundel Country Lock untuk komputer ini, atau aksesnya ditolak. Hubungi admin.';
    case 'APP_TOO_OLD':
      return 'Aplikasi desktop ini terlalu lama untuk bundel terbaru. Perbarui aplikasinya dulu.';
    case 'RATE_LIMITED':
      return status.retryAfterSeconds !== null
        ? `Terlalu banyak permintaan. Coba lagi sekitar ${status.retryAfterSeconds} detik.`
        : 'Terlalu banyak permintaan. Coba lagi sebentar lagi.';
    case 'CORRUPT':
      return 'Bundel di komputer ini rusak. Sinkronkan ulang dari server.';
    case 'INVALID':
      return 'Bundel dari server tidak valid. Hubungi admin.';
    default:
      return 'Sinkron bundel gagal.';
  }
}
