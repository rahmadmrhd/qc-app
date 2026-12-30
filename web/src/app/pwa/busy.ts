// Registri penulisan yang sedang berjalan (bukan formulir kotor): memuat ulang halaman saat ini akan memotongnya
// (mis. centang checklist yang masih antre, atau permintaan tulis yang belum dijawab server). Dipakai
// `isSafeToReload` (muat ulang otomatis hanya bila aman). Tiap pemanggil memegang tokennya sendiri.
const tokens = new Set<symbol>();
/** Penahan muat ulang saja (sesi terminal, batch Multi): bukan penulisan. */
const reloadHolds = new Set<symbol>();
const autoInjects = new Set<symbol>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeBusy(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function hold(set: Set<symbol>): () => void {
  const token = Symbol('busy');
  set.add(token);
  emit();
  return () => {
    if (set.delete(token)) emit();
  };
}

/**
 * Menandai "ada penulisan berjalan"; `'reload'` = hanya menahan muat ulang UI, tak dilaporkan sebagai penulisan.
 * Mengembalikan fungsi penutup (aman dipanggil berulang).
 */
export function beginBusy(kind: 'write' | 'reload' = 'write'): () => void {
  return hold(kind === 'write' ? tokens : reloadHolds);
}

/**
 * Auto Inject Tunggal menyala: dilaporkan ke proses utama desktop dan menahan muat ulang UI otomatis. Bukan penulisan,
 * jadi klik notifikasi tetap boleh memuat halaman.
 */
export function holdAutoInject(): () => void {
  return hold(autoInjects);
}

export function isAutoInjectOn(): boolean {
  return autoInjects.size > 0;
}

export function isWriting(): boolean {
  return tokens.size > 0;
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
  return tokens.size > 0 || reloadHolds.size > 0;
}

export function resetBusyForTests(): void {
  tokens.clear();
  reloadHolds.clear();
  autoInjects.clear();
}
