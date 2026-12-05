// Penjawab pertanyaan saat login (spek 2026-12-05 §5.1, disetujui pemilik 2026-12-05): kata sandi hanya
// diberikan untuk SATU pertanyaan sandi biasa. Permintaan sandi baru atau beberapa pertanyaan sekaligus
// tidak dijawab, agar inject tidak pernah mengubah sandi perangkat; pemanggil memutus sambungannya.

import type { Client } from 'ssh2';

/** Dipakai progres dan pesan hasil; tidak boleh terbaca sebagai "kredensial ditolak" di renderer. */
export const LOGIN_PROMPT_MESSAGE =
  'Perangkat meminta isian login selain kata sandi biasa (mis. membuat sandi baru); selesaikan di perangkat lalu coba lagi';

// Daftar yang DIIZINKAN, bukan daftar kata terlarang: teks pertanyaan yang tak dikenal tidak dijawab.
// Menerima mis. `Password:`, `Password for admin:`, `admin's password:`, `admin@host's password:`,
// `(admin@host) Password:`. Pada bentuk `<pengguna>'s`, kata `new`, `old`, `current`, dan `confirm` bukan pengguna.
const PASSWORD_PROMPT =
  /^(?:\(?[^\s()]+@[^\s()]+?\)?(?:'s)? |(?!(?:new|old|current|confirm)'s )[^\s()@']+'s )?(?:enter )?(?:password|passwd|kata sandi|sandi)(?: for [^\s:?>]+)?\s*[:?>]?$/i;

/**
 * Pertanyaan yang lebih panjang tidak dijawab. Teksnya berasal dari perangkat dan diuji di proses utama, sedangkan
 * pola di atas bekerja kuadratik pada teks panjang berisi banyak `@`.
 */
export const PROMPT_MAX_LENGTH = 256;

export function isPlainPasswordPrompt(prompts: readonly { prompt: string }[]): boolean {
  const [only] = prompts;
  if (prompts.length !== 1 || only === undefined) return false;
  const text = only.prompt.trim();
  return text.length <= PROMPT_MAX_LENGTH && PASSWORD_PROMPT.test(text);
}

/**
 * Memasang penjawab login pada klien. Pertanyaan tanpa isian (hanya informasi) diteruskan. `onRefused`
 * dipanggil bila perangkat meminta hal lain; tidak ada jawaban yang dikirim, jadi pemanggil harus memutus
 * sambungan.
 */
export function answerLoginPrompts(client: Client, password: string, onRefused: () => void): void {
  client.on('keyboard-interactive', (_name, _instructions, _language, prompts, finish) => {
    if (prompts.length === 0) finish([]);
    else if (isPlainPasswordPrompt(prompts)) finish([password]);
    else onRefused();
  });
  // Permintaan ganti sandi pada autentikasi kata sandi: tidak pernah dijawab.
  client.on('change password', () => onRefused());
}
