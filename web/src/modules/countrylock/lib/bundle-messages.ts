// Teks status sinkron bundel Country Lock untuk pengguna (santai, tanpa istilah teknis). Murni.

import type { BundleActiveDownload, BundleStatus } from '@countrylock/bridge-contract';
import { formatBytes } from '@/modules/desktop-download/lib/format';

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

/** Hasil sinkron yang baru berakhir, untuk dialog; `null` selama belum berakhir dengan hasil. */
export function bundleSyncResult(
  status: BundleStatus,
): { title: string; description: string } | null {
  if (status.state === 'error') {
    return {
      title: 'Sinkron belum berhasil',
      description: bundleErrorMessage(status) ?? 'Sinkron bundel gagal.',
    };
  }
  if (status.state !== 'ok') return null;
  const title = 'Sinkron selesai';
  if (status.readyNumber !== null) {
    return {
      title,
      description: `Bundel nomor ${status.readyNumber} sudah diunduh, tetapi belum dipakai.`,
    };
  }
  return {
    title,
    description:
      status.activeNumber !== null
        ? `Bundel nomor ${status.activeNumber} dipakai.`
        : 'Bundel sudah disinkronkan.',
  };
}

/** Persen menurut byte, dibulatkan ke bawah agar 100% tak tampil sebelum benar-benar selesai. */
function bytePercent(received: number, size: number): number {
  return size > 0 ? Math.min(100, Math.floor((received / size) * 100)) : 0;
}

/**
 * Persentase unduhan 0-100 (`null` bila belum ada hitungan): menurut ukuran, atau menurut jumlah berkas pada desktop
 * lama yang tak mengirim ukuran.
 */
export function bundleProgressPercent(status: BundleStatus): number | null {
  const { progress } = status;
  if (!progress || progress.total <= 0) return null;
  if (progress.totalBytes) return bytePercent(progress.doneBytes ?? 0, progress.totalBytes);
  return Math.min(100, Math.round((progress.done / progress.total) * 100));
}

/** Judul tahap beserta persen dan ukuran terunduh selama unduhan (spek bundel §5.9). */
export function bundleProgressDetail(status: BundleStatus): string {
  const label = bundlePhaseLabel(status);
  const { phase, progress } = status;
  if (phase !== 'download' || !progress?.totalBytes) return label;
  const sizes = `${formatBytes(progress.doneBytes ?? 0)} dari ${formatBytes(progress.totalBytes)}`;
  return `${label} · ${bundleProgressPercent(status)}% (${sizes})`;
}

/**
 * Label segmen bundel di bilah status: progres selama sinkron, selain itu nomor aktif dan nomor yang masih menunggu.
 * `pendingNumber` = menunggu tombol Terapkan; bundel siap lainnya dipakai sendiri begitu proses yang berjalan selesai.
 */
export function bundleBarLabel(
  status: BundleStatus | null,
  activeNumber: number,
  pendingNumber: number | null,
): string {
  if (status?.state === 'syncing') {
    const percent = status.phase === 'download' ? bundleProgressPercent(status) : null;
    return percent === null ? `${bundlePhaseLabel(status)}…` : `Mengunduh bundel ${percent}%`;
  }
  const waiting = status?.readyNumber ?? null;
  const label = `Bundel nomor ${activeNumber}`;
  return waiting === null || waiting === activeNumber
    ? label
    : `${label} · nomor ${waiting} ${waiting === pendingNumber ? 'siap diterapkan' : 'menunggu proses selesai'}`;
}

/** Persentase satu berkas yang sedang diunduh. */
export function bundleFilePercent(file: BundleActiveDownload): number {
  return bytePercent(file.received, file.size);
}

/** Keterangan satu berkas yang sedang diunduh. */
export function bundleFileDetail(file: BundleActiveDownload): string {
  const text = `${bundleFilePercent(file)}% · ${formatBytes(file.received)} dari ${formatBytes(file.size)}`;
  return file.stalled ? `${text} · menunggu server…` : text;
}

/** Pesan galat sinkron terakhir; `null` bila tak ada galat. */
export function bundleErrorMessage(status: BundleStatus): string | null {
  if (status.state === 'disabled') return 'Sinkron bundel tidak aktif pada build ini.';
  switch (status.error) {
    case null:
      return null;
    case 'UNAVAILABLE':
      return 'Tidak dapat menghubungi server. Cek koneksi lalu coba lagi.';
    case 'DISK':
      return 'Berkas bundel di komputer ini tidak dapat dibaca atau disimpan. Periksa ruang disk dan pastikan berkasnya tidak dikunci program lain.';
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
