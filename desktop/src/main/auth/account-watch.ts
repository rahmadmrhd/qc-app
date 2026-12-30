// Ganti akun lewat serah-terima peramban memuat ulang tampilan, jadi renderer tak pernah melihat akun lama. Mesin Multi
// hidup di proses utama, jadi di sini pula ia dihentikan (keputusan pemilik 2026-12-30).

/**
 * Memanggil `onLeave` saat akun yang sedang masuk keluar atau berganti. `initial` = akun yang sudah tersimpan saat
 * aplikasi dibuka; status yang baru selesai dimuat bukan pergantian akun.
 */
export function createAccountWatch(
  initial: string | null,
  onLeave: () => void,
): (email: string | null) => void {
  let current = initial?.toLowerCase() ?? null;
  return (email) => {
    const next = email?.toLowerCase() ?? null;
    const previous = current;
    current = next;
    if (previous !== null && previous !== next) onLeave();
  };
}
