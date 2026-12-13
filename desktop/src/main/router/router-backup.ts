// `router-backup.ts` -- cadangan JSON lokal SEBELUM `applyPlan` (Task 4) menulis ke router. BUKAN cadangan
// konfigurasi penuh router (firewall/routing/VLAN tak tersentuh fitur ini, jadi tak dicadangkan): hanya
// `RouterInventory` AKTUAL (hasil baca langkah 2, sebelum diubah) + `diff` yang disetujui, yaitu objek yang BISA
// disentuh fitur ini (bridge/IP/DHCP/NAT). Tanpa fitur baca-balik/pulihkan di aplikasi (N1) -- operator yang baca
// manual dan menata ulang lewat WinBox/terminal bila diperlukan. Lihat spek
// `docs/superpowers/specs/2026-12-10-country-lock-router-terapkan-design.md` §5.3.

import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RouterDiff, RouterInventory } from '@countrylock/router';

export interface RouterBackupInput {
  userDataDir: string;
  routerIdentity: string;
  actual: RouterInventory;
  diff: RouterDiff;
  operator: string;
  at: string; // ISO timestamp
}

const BACKUP_DIR_NAME = 'router-backups';

/** Karakter yang dilarang Windows pada nama berkas/folder, selain karakter kontrol (ditangani terpisah di bawah). */
const FORBIDDEN_FILENAME_CHARS = /[<>:"/\\|?*]/g;

/**
 * Karakter yang dilarang Windows pada nama berkas/folder (`<>:"/\|?*` dan kontrol 0-31) diganti `-`. `at` (timestamp
 * ISO) hanya butuh ini karena satu-satunya karakter bermasalah adalah `:`; `routerIdentity` (MAC/serial router,
 * pola sama dengan kandidat interface fase 6, §5.3 spek) diberi perlakuan sama agar aman dipakai sebagai segmen
 * folder walau isinya memuat separator MAC (`:`) atau karakter tak terduga lain.
 */
function sanitizeSegment(value: string): string {
  let withoutControlChars = '';
  for (const ch of value) {
    withoutControlChars += (ch.codePointAt(0) ?? 0) < 0x20 ? '-' : ch;
  }
  return withoutControlChars.replace(FORBIDDEN_FILENAME_CHARS, '-');
}

/**
 * `routerIdentity` jadi SATU segmen folder berdiri sendiri (bukan diikuti akhiran seperti `at`), jadi setelah
 * `/` dan `\` diganti `-` ia tetap bisa berupa `.`/`..` murni -- `join` akan menafsirkannya sebagai jalur relatif
 * ("folder ini sendiri"/"folder induk"), BUKAN sebagai nama folder literal, dan cadangan dapat lolos keluar dari
 * `router-backups/` (mis. menimpa berkas di `userDataDir`). `routerIdentity` datang dari router (MAC/serial,
 * kadang lewat MNDP) sehingga tak sepenuhnya di bawah kendali aplikasi; ditolak secara eksplisit di sini.
 */
function assertSafeIdentitySegment(sanitized: string): void {
  if (sanitized === '' || /^\.+$/.test(sanitized)) {
    throw new Error(
      `writeRouterBackup: identitas router tidak valid untuk jalur berkas: ${JSON.stringify(sanitized)}`,
    );
  }
}

/**
 * Menulis cadangan `{ actual, diff, operator, at }` ke
 * `<userDataDir>/router-backups/<routerIdentity>/<at>.json`, atomik: tulis ke nama sementara DI FOLDER YANG SAMA
 * lalu `rename` (atomik pada filesystem yang sama), jadi berkas tak pernah teramati dalam keadaan separuh
 * tertulis. Membuat folder tujuan bila belum ada. Dipanggil SEBELUM `applyPlan` (tugas pengawatan lain,
 * `bridge.routerSync.backupAndApply`) -- fungsi ini sendiri tidak memanggil `applyPlan`.
 */
export async function writeRouterBackup(input: RouterBackupInput): Promise<{ path: string }> {
  const identitySegment = sanitizeSegment(input.routerIdentity);
  assertSafeIdentitySegment(identitySegment);
  const dir = join(input.userDataDir, BACKUP_DIR_NAME, identitySegment);
  await mkdir(dir, { recursive: true });
  const fileName = `${sanitizeSegment(input.at)}.json`;
  const path = join(dir, fileName);
  const temp = join(dir, `${fileName}.${process.pid}.tmp`);
  const body = {
    actual: input.actual,
    diff: input.diff,
    operator: input.operator,
    at: input.at,
  };
  try {
    await writeFile(temp, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
    await rename(temp, path);
  } catch (error) {
    // Bersihkan berkas sementara (bila sempat tertulis) supaya galat tengah jalan tak meninggalkan `.tmp` yatim di
    // folder cadangan selamanya; lempar ulang galat ASLI (bukan galat `unlink`) agar pemanggil tetap tahu kenapa
    // penulisan gagal.
    await unlink(temp).catch(() => undefined); // ENOENT (belum sempat tertulis) atau galat unlink lain = diabaikan
    throw error;
  }
  return { path };
}
