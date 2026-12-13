// Aturan nama berkas migrasi (`server/migrations/*.sql`). Murni dan TANPA impor: dipakai migrator
// (`migrate.ts`), pagar downgrade CI (`scripts/deploy-tag-check.ts`), generator CLI, dan tes.
//
// Dua format hidup berdampingan (rancangan docs/superpowers/specs/2026-12-03-dev-tooling-cli-design.md):
//  - lama   `NNNN_nama.sql`            (4 digit berurutan; 52 berkas pertama, BEKU: tidak diganti nama
//                                        karena nama tercatat di `schema_migrations`, dan tidak ditambah lagi)
//  - baru   `YYYYMMDDHHMMSS_nama.sql`  (waktu pembuatan UTC, 14 digit rapat, seperti Laravel; dua orang yang
//                                        membuat migrasi di cabang berbeda tidak lagi berebut nomor)
// Urutan terapan = urut nama berkas (byte). Nama lama selalu mendahului nama baru karena digit pertamanya
// `0`, sedangkan nama baru diawali `2`. Migrator menerapkan SEMUA migrasi yang belum tercatat (bukan hanya
// yang lebih baru dari yang terakhir diterapkan), jadi migrasi berstempel lebih awal yang di-merge belakangan
// tetap diterapkan.
//
// Pola bentuk (bukan validitas tanggal) HARUS sama dengan pola di `deploy/deploy.sh` (`schema_guard`) dan
// `.github/workflows/deploy-tag.yml`; `scripts/migration-names.test.ts` menjaganya.

/** Bentuk nama migrasi yang diterima: lama (4 digit) atau baru (14 digit), huruf kecil/angka/garis bawah. */
export const MIGRATION_NAME_PATTERN = /^(?:\d{4}|\d{14})_[a-z0-9_]+\.sql$/;

const LEGACY_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;
const TIMESTAMP_PATTERN = /^(\d{14})_[a-z0-9_]+\.sql$/;

/** Nama berformat lama `NNNN_nama.sql`. */
export function isLegacyMigrationName(name: string): boolean {
  return LEGACY_PATTERN.test(name);
}

/** Nama berformat baru `YYYYMMDDHHMMSS_nama.sql` (hanya bentuk; tanggal diperiksa `isValidMigrationStamp`). */
export function isTimestampMigrationName(name: string): boolean {
  return TIMESTAMP_PATTERN.test(name);
}

/** 14 digit stempel dari nama berformat baru; `null` bila bukan format baru. */
export function migrationStampOf(name: string): string | null {
  return TIMESTAMP_PATTERN.exec(name)?.[1] ?? null;
}

/** Stempel 14 digit adalah tanggal dan jam kalender UTC yang nyata (bukan bulan 13, 30 Februari, jam 25). */
export function isValidMigrationStamp(stamp: string): boolean {
  if (!/^\d{14}$/.test(stamp)) return false;
  const year = Number(stamp.slice(0, 4));
  const month = Number(stamp.slice(4, 6));
  const day = Number(stamp.slice(6, 8));
  const hour = Number(stamp.slice(8, 10));
  const minute = Number(stamp.slice(10, 12));
  const second = Number(stamp.slice(12, 14));
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    year >= 1000 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

/**
 * Alasan nama migrasi ditolak (kalimat siap tampil), atau `null` bila sah: bentuknya cocok dan, untuk
 * format baru, stempelnya tanggal nyata. Pesan menyebut NAMA berkas, bukan isinya.
 */
export function migrationNameProblem(name: string): string | null {
  if (!MIGRATION_NAME_PATTERN.test(name)) {
    return `Nama migrasi "${name}" tidak sah: harus NNNN_nama.sql (format lama, tidak dipakai lagi untuk migrasi baru) atau YYYYMMDDHHMMSS_nama.sql (14 digit waktu UTC, lalu garis bawah dan nama huruf kecil/angka/garis bawah).`;
  }
  const stamp = migrationStampOf(name);
  if (stamp !== null && !isValidMigrationStamp(stamp)) {
    return `Nama migrasi "${name}" tidak sah: ${stamp} bukan tanggal dan jam UTC yang nyata (format YYYYMMDDHHMMSS).`;
  }
  return null;
}

/** Stempel 14 digit (UTC) dari sebuah waktu, untuk nama migrasi baru. */
export function formatMigrationStamp(date: Date): string {
  const pad = (value: number, width: number) => String(value).padStart(width, '0');
  return (
    pad(date.getUTCFullYear(), 4) +
    pad(date.getUTCMonth() + 1, 2) +
    pad(date.getUTCDate(), 2) +
    pad(date.getUTCHours(), 2) +
    pad(date.getUTCMinutes(), 2) +
    pad(date.getUTCSeconds(), 2)
  );
}

/** Stempel terbesar di antara nama berformat baru; `null` bila belum ada satu pun. */
export function newestMigrationStamp(names: readonly string[]): string | null {
  let newest: string | null = null;
  for (const name of names) {
    const stamp = migrationStampOf(name);
    if (stamp !== null && (newest === null || stamp > newest)) newest = stamp;
  }
  return newest;
}
