import { draftLogoutPending } from './draft-store';

/**
 * Perlu menahan navigasi keluar dari halaman Catat Serial? Tidak bila tabel kosong, dan tidak saat keluar dari aplikasi
 * (Keluar tidak boleh ditahan; drafnya tetap tersimpan atas nama akun itu).
 */
export function shouldBlockLeave(dirty: boolean, confirmLeave: () => boolean): boolean {
  if (!dirty || draftLogoutPending()) return false;
  return !confirmLeave();
}

export function shouldWarnBeforeUnload(dirty: boolean): boolean {
  return dirty && !draftLogoutPending();
}

/**
 * Ada foto bukti QC yang perlu dijaga: baris draft yang memuat foto (sudah terunggah ke server dengan status draft),
 * atau unggahan yang masih berjalan atau gagal (`blocking`: foto yang belum menempel pada baris mana pun).
 */
export function hasProofPhotos(
  rows: readonly { proofPhotos: readonly unknown[] }[],
  uploadsBusy = false,
): boolean {
  return uploadsBusy || rows.some((row) => row.proofPhotos.length > 0);
}

/**
 * Cara menahan navigasi keluar dari halaman Catat Serial:
 *  - `none`: tidak ditahan (tabel kosong, atau keluar dari aplikasi);
 *  - `confirm`: draft biasa, `window.confirm` seperti semula;
 *  - `dialog`: draft memuat foto bukti: dialog tegas dengan pilihan Simpan dulu (foto sementara hanya bertahan 7 hari di
 *    server, sedangkan draft barisnya hanya ada di perangkat ini).
 */
export type LeaveMode = 'none' | 'confirm' | 'dialog';

export function leaveMode(dirty: boolean, hasProof: boolean): LeaveMode {
  if (!dirty || draftLogoutPending()) return 'none';
  return hasProof ? 'dialog' : 'confirm';
}
