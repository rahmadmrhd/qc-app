// Penilai murni hasil satu baris inject yang dikirim lewat `exec` SSH tanpa terminal
// (spek 2026-12-05 §5.3 dan §5.4). Tanpa I/O: pengirim mengamati bagaimana baris berakhir dan
// apakah penanda muncul, lalu fungsi di sini yang memutuskan.

import type { Brand } from '@countrylock/script-template';

/** Cara satu `exec` berakhir. */
export type LineEnd =
  | { kind: 'exit'; code: number | null; signal: string | null }
  /** Kanal/sambungan tertutup tanpa peristiwa exit, atau `exec` tak bisa dibuka karena sambungan tertutup. */
  | { kind: 'closed' }
  /** ssh2 menyatakan sambungan mati lewat keepalive. */
  | { kind: 'keepalive-dead' }
  /** Batas waktu baris/total habis selagi sambungan masih menjawab. */
  | { kind: 'timeout' };

/** `dropped` = putus; apakah itu dianggap sukses (hanya di baris terakhir) diputuskan pengirim. */
export type LineVerdict = 'ok' | 'failed' | 'dropped' | 'timeout';

export function judgeLine(input: {
  driver: Brand;
  end: LineEnd;
  markerSeen: boolean;
}): LineVerdict {
  const { driver, end, markerSeen } = input;
  // RouterOS selalu berkode 0, juga saat perintah gagal: hanya penanda yang berarti sukses, dan
  // penanda yang sudah terlihat tetap berlaku bagaimana pun `exec`-nya berakhir.
  if (driver === 'mikrotik' && markerSeen) return 'ok';
  if (end.kind === 'timeout') return 'timeout';
  if (end.kind !== 'exit') return 'dropped';
  // Tanpa kode keluar atau bersinyal = perintah tidak selesai sendiri.
  if (end.signal !== null || end.code === null) return 'dropped';
  // Mikrotik tanpa penanda: perintah selesai tetapi gagal, apa pun kodenya.
  if (driver === 'mikrotik') return 'failed';
  return end.code === 0 ? 'ok' : 'failed';
}

/**
 * Baris stdout (sesudah di-trim) sama persis dengan token. Token di dalam teks lain bukan penanda:
 * perangkat dapat menggemakan perintah di dalam pesan galatnya.
 */
export function isMarkerLine(line: string, token: string): boolean {
  return line.trim() === token;
}
