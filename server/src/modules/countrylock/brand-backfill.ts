import type { Db } from '@server/core/db';
import { liveWhere } from '@server/core/soft-delete';

/** Nilai kolom `cl_firmwares.brand` era Fase 1 (kunci Merk bawaan) yang diisi ulang menjadi id Merk. */
const LEGACY_BRAND_VALUES = ['mikrotik', 'ubiquiti'] as const;

/**
 * Mengisi ulang `cl_firmwares.brand` dari nilai lama ('mikrotik' | 'ubiquiti') menjadi `brands.id` (Fase 1b: firmware
 * dikenali lewat id Merk). Merk dicocokkan lewat `brands.key`; hanya Merk HIDUP, dan bila ada beberapa yang hidup dipilih
 * yang tertua. Merk yang tak ditemukan = baris dibiarkan (tampil sebagai "belum dipetakan" di admin). Baris yang akan
 * bentrok dengan firmware ber-id Merk yang sama (kode kembar) dilewati `UPDATE IGNORE`. Idempoten (nilai yang sudah id Merk
 * tak cocok lagi); mengembalikan jumlah baris yang berubah. Dipanggil `createServer` tiap start setelah migrasi dan seed.
 */
export async function backfillFirmwareBrands(db: Db): Promise<number> {
  let changed = 0;
  for (const legacy of LEGACY_BRAND_VALUES) {
    const brand = await db
      .prepare(
        `SELECT b.id FROM brands b WHERE b.\`key\` = ? AND ${liveWhere('b')} ORDER BY b.created_at, b.id LIMIT 1`,
      )
      .bind(legacy)
      .first<{ id: string }>();
    if (brand === null) continue;
    const result = await db
      .prepare('UPDATE IGNORE cl_firmwares SET brand = ? WHERE brand = ?')
      .bind(brand.id, legacy)
      .run();
    changed += result.meta.changes;
  }
  return changed;
}
