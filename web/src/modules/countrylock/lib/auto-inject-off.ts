// Auto Inject yang mati di luar kemauan operator diberitahukan SESUDAH tampilan dimuat ulang (keputusan pemilik
// 2026-12-30): penandanya disimpan di `sessionStorage`, yang bertahan melewati muat ulang, lalu dibaca sekali.
const KEY = 'qc.countrylock.autoOff';

const MESSAGES = {
  reload: 'Auto Inject dimatikan karena tampilan dimuat ulang',
  account: 'Auto Inject dimatikan karena akun berganti',
  signedOut: 'Auto Inject dimatikan karena akun keluar',
  accountQueue: 'Antrean Multi dijeda karena akun berganti',
  signedOutQueue: 'Antrean Multi dijeda karena akun keluar',
} as const;

export type AutoInjectOffReason = keyof typeof MESSAGES;

export const autoInjectOffMessage = (reason: AutoInjectOffReason): string => MESSAGES[reason];

/** Penanda yang sudah ada tidak ditimpa: alasan pertama yang benar. */
export function markAutoInjectOff(reason: AutoInjectOffReason): void {
  try {
    if (sessionStorage.getItem(KEY) === null) sessionStorage.setItem(KEY, reason);
  } catch {
    // Penyimpanan diblokir: hanya pemberitahuannya yang hilang.
  }
}

export function takeAutoInjectOff(): AutoInjectOffReason | null {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return value !== null && value in MESSAGES ? (value as AutoInjectOffReason) : null;
  } catch {
    return null;
  }
}
