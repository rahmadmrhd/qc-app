/** Pintasan editor teks yang ditampilkan tombol "Pintasan" (tabel spek 2026-12-05 §5.7). */
export const EDITOR_SHORTCUTS: { keys: string; use: string }[] = [
  { keys: 'Ctrl+F, Ctrl+H', use: 'cari; ganti' },
  { keys: 'F3, Shift+F3', use: 'hasil berikutnya, sebelumnya' },
  { keys: 'Ctrl+G', use: 'ke nomor baris' },
  { keys: 'Ctrl+D, Ctrl+Shift+L', use: 'pilih kemunculan berikutnya; semua' },
  { keys: 'Alt+klik, Ctrl+Alt+↑/↓', use: 'banyak kursor' },
  { keys: 'Alt+↑/↓, Shift+Alt+↑/↓, Ctrl+Shift+K', use: 'geser, salin, hapus baris' },
  { keys: 'Ctrl+/', use: 'komentar' },
  { keys: 'Ctrl+], Ctrl+[', use: 'tambah, kurangi indentasi' },
  { keys: 'Ctrl+Shift+[, Ctrl+Shift+]', use: 'lipat, buka blok' },
  { keys: 'Ctrl+S', use: 'simpan' },
];
