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

/**
 * Keluaran RouterOS saat target `ssh-exec reboot` benar-benar reboot (uji perangkat 2026-12-05, RouterOS 7.22.2).
 * Daftar yang DIIZINKAN: galat lain, mis. `<connection failed>`, tetap gagal.
 */
const TARGET_GONE =
  /^failure: closing connection: <peer disconnected> \S+:\d{1,5}(?: \(\d+\))?(?: \(\/system\/ssh-exec; line \d+\))?$/;

/** Seluruh keluaran baris itu tepat satu baris "target memutus sambungan". */
export function isTargetGoneOutput(output: string): boolean {
  const lines = output
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.length === 1 && TARGET_GONE.test(lines[0] as string);
}

/** `dropped` = putus; apakah itu dianggap sukses (hanya di baris terakhir) diputuskan pengirim. */
export type LineVerdict = 'ok' | 'failed' | 'dropped' | 'timeout';

export function judgeLine(input: {
  driver: Brand;
  end: LineEnd;
  markerSeen: boolean;
  /** Keluaran mentah perangkat; diisi HANYA untuk baris reboot target (`InjectCommand.rebootTarget`). */
  rebootOutput?: string;
}): LineVerdict {
  const { driver, end, markerSeen, rebootOutput } = input;
  // Kode keluar RouterOS tidak dipercaya (perintah gagal pun dapat berkode 0): penanda yang berarti sukses, dan
  // penanda yang sudah terlihat tetap berlaku bagaimana pun `exec`-nya berakhir.
  if (driver === 'mikrotik' && markerSeen) return 'ok';
  if (end.kind === 'timeout') return 'timeout';
  if (end.kind !== 'exit') return 'dropped';
  // Tanpa kode keluar atau bersinyal = perintah tidak selesai sendiri.
  if (end.signal !== null || end.code === null) return 'dropped';
  // Mikrotik tanpa penanda: perintah selesai tetapi gagal, apa pun kodenya. Kecuali baris reboot target: target
  // yang reboot memutus sambungan `ssh-exec`, sehingga penandanya tidak pernah tampil (spek §5.3).
  if (driver === 'mikrotik') {
    return rebootOutput !== undefined && isTargetGoneOutput(rebootOutput) ? 'ok' : 'failed';
  }
  return end.code === 0 ? 'ok' : 'failed';
}

/**
 * Baris stdout (sesudah di-trim) sama persis dengan token. Token di dalam teks lain bukan penanda:
 * perangkat dapat menggemakan perintah di dalam pesan galatnya.
 */
export function isMarkerLine(line: string, token: string): boolean {
  return line.trim() === token;
}
