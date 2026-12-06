// Runner PowerShell untuk jaringan komputer. Array argumen tanpa shell (pola `device/ping.ts`): skrip tak pernah melewati
// cmd.exe. Dipisah dari pembaca/pelaksana agar tes memakai runner palsu tanpa menyentuh Windows.

import { execFile } from 'node:child_process';

/**
 * Menjalankan skrip dan mengembalikan stdout. Kode keluar bukan nol = penolakan dengan `code` angka pada galat
 * (dipakai `applyIp`); kegagalan menjalankan proses (ENOENT, timeout) = penolakan dengan `code` bukan angka.
 */
export type PowerShellRunner = (script: string, opts: { timeoutMs: number }) => Promise<string>;

export const defaultRunner: PowerShellRunner = (script, { timeoutMs }) =>
  new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: timeoutMs, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      },
    );
  });

/** Teks skrip ke bentuk `-EncodedCommand` (UTF-16LE, base64). */
export function encodeCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}
