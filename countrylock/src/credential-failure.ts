// Aturan bersama pesan hasil inject: proses utama desktop menyusun pesannya, renderer memutuskan dari pesan itu
// apakah kredensial baru perlu diminta. Ditaruh di sini agar tes kedua sisi berjalan saat aturannya berubah.

/**
 * Galat kredensial (aturan lama, spek §7): pesan memuat "Permission denied" atau "username" meminta
 * kredensial baru; galat jaringan lain tidak. Proses utama melapor "Perangkat menolak kredensial".
 */
export function isCredentialFailure(message: string): boolean {
  return /permission denied|username|menolak kredensial/i.test(message);
}
