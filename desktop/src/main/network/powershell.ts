// Runner PowerShell untuk jaringan komputer. Array argumen tanpa shell (pola `device/ping.ts`): skrip tak pernah melewati
// cmd.exe. Dipisah dari pembaca/pelaksana agar tes memakai runner palsu tanpa menyentuh Windows.

import { execFile } from 'node:child_process';

/**
 * Menjalankan skrip dan mengembalikan stdout. Kode keluar bukan nol = penolakan dengan `code` angka pada galat
 * (dipakai `applyIp`); kegagalan menjalankan proses (ENOENT, timeout) = penolakan dengan `code` bukan angka.
 */
export type PowerShellRunner = (script: string, opts: { timeoutMs: number }) => Promise<string>;

/**
 * Jalur absolut `powershell.exe` bawaan Windows (tiru `auth/login-window.ts`): tak dicari lewat PATH atau folder kerja, jadi
 * program bernama sama di tempat yang dapat ditulis pengguna tak ikut terjalan.
 */
export function powershellPath(env: NodeJS.ProcessEnv = process.env): string {
  return `${env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

/**
 * Awal skrip yang mengunci modul jaringan ke System32 SEBELUM cmdlet apa pun dipanggil: `PSModulePath` hanya menunjuk modul
 * sistem (bukan ditambah ke yang ada, yang dapat memuat folder tulis-pengguna) dan modul diimpor dari jalur absolutnya.
 * Gagal mengimpor = kode keluar 4. Tanpa tanda kutip ganda dan tanpa baris baru; dipakai skrip baca dan skrip admin.
 */
export const MODULE_PRELUDE = [
  "$env:PSModulePath=$env:SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\Modules'",
  "try{Import-Module ($env:SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\Modules\\NetAdapter\\NetAdapter.psd1') -ErrorAction Stop;Import-Module ($env:SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\Modules\\NetTCPIP\\NetTCPIP.psd1') -ErrorAction Stop}catch{exit 4}",
].join(';');

export const defaultRunner: PowerShellRunner = (script, { timeoutMs }) =>
  new Promise((resolve, reject) => {
    execFile(
      powershellPath(),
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
