// Registri penulisan yang sedang berjalan (bukan formulir kotor): memuat ulang halaman saat ini akan memotongnya
// (mis. centang checklist yang masih antre, atau permintaan tulis yang belum dijawab server). Dipakai
// `isSafeToReload` (muat ulang otomatis hanya bila aman). Tiap pemanggil memegang tokennya sendiri.
const tokens = new Set<symbol>();

/** Menandai "ada penulisan berjalan"; mengembalikan fungsi penutup (aman dipanggil berulang). */
export function beginBusy(): () => void {
  const token = Symbol('busy');
  tokens.add(token);
  return () => {
    tokens.delete(token);
  };
}

/** Menjalankan `fn` dengan registri sibuk menyala sampai selesai (berhasil atau gagal). */
export async function runBusy<T>(fn: () => Promise<T>): Promise<T> {
  const end = beginBusy();
  try {
    return await fn();
  } finally {
    end();
  }
}

export function isBusy(): boolean {
  return tokens.size > 0;
}

export function resetBusyForTests(): void {
  tokens.clear();
}
