import { type Db, DbError } from '@server/core/db';

/**
 * Nomor serial per unit (serial pair; keputusan pemilik 2026-12-13): tabel `serial_numbers (serial_id, slot, serial,
 * deleted_at, deleted_by)` memuat SEMUA nomor unit. Slot 1 = cermin `serials.serial` (kode lama tetap berlaku), slot 2
 * = nomor ke-2 unit berpasangan. Satu indeks unik `(serial, deleted_at)` menjaga keunikan lintas slot dan lintas unit.
 */

/** Nama dasar indeks unik nomor serial (dipetakan di `SERIAL_CONFLICTS`). */
export const SERIAL_NUMBERS_INDEX = 'serial_numbers_live';

/**
 * Pengisi idempoten: slot 1 untuk setiap catatan serial (hidup maupun terhapus) yang belum punya baris slot 1. Tidak
 * menyentuh `serials` sama sekali (jadi `updated_at` tak berubah). Dijalankan tiap start agar catatan yang ditulis image
 * lama (rollback) pulih saat maju lagi. Mengembalikan jumlah baris yang ditambah.
 */
export async function backfillSerialNumbers(db: Db): Promise<number> {
  const result = await db
    .prepare(
      'INSERT IGNORE INTO serial_numbers (serial_id, slot, serial, deleted_at, deleted_by) SELECT s.id, 1, s.serial, s.deleted_at, s.deleted_by FROM serials s WHERE NOT EXISTS (SELECT 1 FROM serial_numbers n WHERE n.serial_id = s.id AND n.slot = 1)',
    )
    .run();
  return result.meta.changes;
}

async function hasNumbersIndex(db: Db): Promise<boolean> {
  const present = await db
    .prepare(
      'SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?',
    )
    .bind('serial_numbers', SERIAL_NUMBERS_INDEX)
    .first<{ n: number | string }>();
  return Number(present?.n ?? 0) > 0;
}

/**
 * Memasang indeks unik `serial_numbers_live (serial, deleted_at)` bila belum ada dan tak ada nomor ganda
 * (kelompok `serial`, `deleted_at` yang sama). Ada ganda = `'duplicates'`: satu peringatan log (hanya jumlahnya), indeks
 * tak dibuat, start tidak digagalkan (keunikan dijaga aplikasi sampai ganda dibereskan). Idempoten; SATU-SATUNYA
 * pembuat indeks ini (migrasi tak boleh memuatnya: pemeriksa dump pemulihan menolak PREPARE/SET @var).
 */
export async function ensureSerialNumbersIndex(
  db: Db,
): Promise<'created' | 'exists' | 'duplicates'> {
  if (await hasNumbersIndex(db)) return 'exists';
  const dups = await db
    .prepare(
      'SELECT COUNT(*) AS n FROM (SELECT 1 FROM serial_numbers GROUP BY serial, deleted_at HAVING COUNT(*) > 1) AS d',
    )
    .first<{ n: number | string }>();
  const duplicateCount = Number(dups?.n ?? 0);
  if (duplicateCount > 0) {
    console.warn(
      `Indeks unik ${SERIAL_NUMBERS_INDEX} belum dibuat: ada ${duplicateCount} kelompok nomor Serial Number ganda (nomor sama dengan deleted_at sama).`,
    );
    return 'duplicates';
  }
  try {
    await db
      .prepare(`CREATE UNIQUE INDEX ${SERIAL_NUMBERS_INDEX} ON serial_numbers (serial, deleted_at)`)
      .run();
  } catch (error) {
    // Nomor ganda masuk di antara pemeriksaan dan pembuatan indeks: tetap tidak menggagalkan start.
    if (error instanceof DbError && error.kind === 'duplicate') {
      console.warn(
        `Indeks unik ${SERIAL_NUMBERS_INDEX} gagal dibuat: ada nomor Serial Number ganda.`,
      );
      return 'duplicates';
    }
    throw error;
  }
  return 'created';
}
