import { DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { newId } from '@server/core/id';
import { liveWhere } from '@server/core/soft-delete';

/**
 * Firmware awal Country Lock (17), disalin dari daftar tetap lama `FIRMWARE_BY_BRAND` (`shared/firmware.ts`) sebelum
 * berkas itu dihapus. Hanya bahan seed: sesudah ini daftar firmware dikelola admin di tabel `cl_firmwares`.
 */
const INITIAL_FIRMWARES: readonly {
  brand: 'mikrotik' | 'ubiquiti';
  code: string;
  label: string;
}[] = [
  { brand: 'mikrotik', code: 'AC', label: 'AC' },
  { brand: 'mikrotik', code: '5Ghz', label: '5GHz' },
  { brand: 'mikrotik', code: '2Ghz', label: '2GHz' },
  { brand: 'mikrotik', code: 'AC2', label: 'AC2' },
  { brand: 'mikrotik', code: 'ARM', label: 'ARM' },
  { brand: 'mikrotik', code: 'Mantbox 19s', label: 'Mantbox 19s' },
  { brand: 'mikrotik', code: 'AX', label: 'AX' },
  { brand: 'mikrotik', code: 'AX2', label: 'AX2' },
  { brand: 'ubiquiti', code: 'WA', label: 'WA Firmware' },
  { brand: 'ubiquiti', code: '2WA', label: '2WA Firmware' },
  { brand: 'ubiquiti', code: 'LAP120', label: 'LAP120 Firmware' },
  { brand: 'ubiquiti', code: 'XC', label: 'XC Firmware' },
  { brand: 'ubiquiti', code: '2XC', label: '2XC Firmware' },
  { brand: 'ubiquiti', code: 'M', label: 'airMAX M' },
  { brand: 'ubiquiti', code: 'af5xhd', label: 'AF-5XHD' },
  { brand: 'ubiquiti', code: 'XW', label: 'XW Firmware' },
  { brand: 'ubiquiti', code: 'XM', label: 'XM Firmware' },
];

/**
 * `INSERT ... SELECT ... WHERE NOT EXISTS` memegang kunci celah pada indeks unik, jadi dua proses yang start serentak
 * dapat saling menunggu (deadlock, galat 1213). Korban deadlock dicoba lagi: percobaan berikutnya melihat baris pemenang.
 */
async function retryDeadlock<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof DbError) || error.kind !== 'deadlock' || attempt >= 5) throw error;
    }
  }
}

/** Penanda di tabel `settings`: seed firmware awal sudah lengkap (satu kali seumur basis data). */
export const COUNTRYLOCK_FIRMWARE_SEEDED_KEY = 'COUNTRYLOCK_FIRMWARE_SEEDED';

const DRIVERS = ['mikrotik', 'ubiquiti'] as const;

/**
 * Mengisi `cl_firmwares` dengan firmware awal. Firmware dikenali lewat id Merk (Fase 1b): tiap driver dipetakan ke Merk
 * HIDUP berkunci 'mikrotik'/'ubiquiti' (yang tertua bila ada beberapa); driver yang Merknya belum ada DILEWATI dan penanda
 * `COUNTRYLOCK_FIRMWARE_SEEDED` tidak ditulis, sehingga start berikutnya melengkapinya setelah Merk dibuat. Driver yang
 * sudah punya baris firmware apa pun (hidup maupun terhapus; kolom berisi id Merk atau kunci lama yang belum dipetakan)
 * tidak diisi lagi: firmware yang kodenya diganti atau dihapus admin tak dihidupkan kembali. Sesudah penanda ada seed tak
 * pernah menulis lagi. Aman dijalankan serentak: sebuah `(brand, code)` hanya dimasukkan bila belum ada baris sama sekali,
 * bentrokan di indeks `cl_firmwares_code_live` diabaikan (`ON DUPLICATE KEY UPDATE id = id`), dan penanda ditulis
 * `INSERT IGNORE` SETELAH baris terisi. `script_path` kosong: admin/impor mengisinya kemudian. Dipanggil `createServer`
 * tiap start setelah migrasi (bukan migrasi SQL: pemeriksa dump pemulihan menolak DML biasa).
 */
export async function seedCountryLockFirmwares(env: Env): Promise<{ inserted: number }> {
  const marked = await env.DB.prepare('SELECT 1 AS ok FROM settings WHERE `key` = ?')
    .bind(COUNTRYLOCK_FIRMWARE_SEEDED_KEY)
    .first();
  if (marked !== null) return { inserted: 0 };
  const now = nowIso(env);
  let inserted = 0;
  let complete = true;
  for (const driver of DRIVERS) {
    const brand = await env.DB.prepare(
      `SELECT b.id FROM brands b WHERE b.\`key\` = ? AND ${liveWhere('b')} ORDER BY b.created_at, b.id LIMIT 1`,
    )
      .bind(driver)
      .first<{ id: string }>();
    if (brand === null) {
      complete = false;
      continue;
    }
    const existing = await env.DB.prepare(
      'SELECT 1 AS ok FROM cl_firmwares WHERE brand IN (?, ?) LIMIT 1',
    )
      .bind(brand.id, driver)
      .first();
    if (existing !== null) continue;
    let sort = 0;
    for (const firmware of INITIAL_FIRMWARES) {
      if (firmware.brand !== driver) continue;
      sort += 10;
      const result = await retryDeadlock(() =>
        env.DB.prepare(
          `INSERT INTO cl_firmwares (id, brand, code, label, script_path, sort, removed_at, created_at, updated_at)
       SELECT ?, ?, ?, ?, NULL, ?, '', ?, ? FROM DUAL
       WHERE NOT EXISTS (SELECT 1 FROM cl_firmwares WHERE brand = ? AND code = ?)
       ON DUPLICATE KEY UPDATE id = id`,
        )
          .bind(
            newId(),
            brand.id,
            firmware.code,
            firmware.label,
            sort,
            now,
            now,
            brand.id,
            firmware.code,
          )
          .run(),
      );
      inserted += result.meta.changes > 0 ? 1 : 0;
    }
  }
  if (complete) {
    await env.DB.prepare('INSERT IGNORE INTO settings (`key`, value) VALUES (?, ?)')
      .bind(COUNTRYLOCK_FIRMWARE_SEEDED_KEY, nowIso(env))
      .run();
  }
  return { inserted };
}
