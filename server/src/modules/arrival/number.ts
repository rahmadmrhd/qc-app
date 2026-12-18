import { CAS_FAIL_SQL } from '@server/core/cas';
import type { DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { arrivalEntryNumber } from '@shared/arrival';
import { wibParts } from '@shared/wib';

export interface ArrivalNumberReservation {
  number: string;
  statements: DbStatement[];
}

/**
 * Memesan SATU nomor entry Barang Masuk `BM/<kode BU>/<YYMM>-<NNNN>` (bulan WIB).
 * Penghitung CAS di `counters` berkunci `arr:<kode BU>:<YYMM>`, pola sama dengan `serialwh/number.ts`:
 * `statements` WAJIB ikut `batch()` penyelesaian impor; dua `finish` serentak tidak pernah mendapat nomor sama.
 * Tanpa baris penghitung, urutan dilanjutkan dari nomor tertinggi yang ada (termasuk terhapus agar nomor tak pernah dipakai ulang).
 */
export async function reserveArrivalNumber(
  env: Env,
  buCode: string,
  now: Date,
): Promise<ArrivalNumberReservation> {
  const { year, month } = wibParts(now.getTime());
  const period = `${String(year % 100).padStart(2, '0')}${String(month).padStart(2, '0')}`;
  const key = `arr:${buCode}:${period}`;
  const row = await env.DB.prepare('SELECT value FROM counters WHERE `key` = ?')
    .bind(key)
    .first<{ value: number | string }>();
  let base: number;
  let expected: number;
  if (row) {
    base = Number(row.value);
    expected = Number(row.value);
  } else {
    // '.' tepat setelah '-' (ASCII) menutup rentang awalan; kode BU diakhiri '/', jadi 'A' dan 'A-1' tak berbagi rentang.
    const start = `BM/${buCode}/${period}-`;
    const max = await env.DB.prepare(
      'SELECT MAX(CAST(SUBSTR(number, ?) AS UNSIGNED)) AS m FROM arrival_entries WHERE number >= ? AND number < ?',
    )
      .bind(start.length + 1, start, `${start.slice(0, -1)}.`)
      .first<{ m: number | string | null }>();
    base = max?.m === null || max?.m === undefined ? 0 : Number(max.m);
    expected = -1;
  }
  return {
    number: arrivalEntryNumber(buCode, now, base + 1),
    statements: [
      env.DB.prepare(
        `INSERT INTO counters (\`key\`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = CASE WHEN value = ? THEN VALUES(value) ELSE ${CAS_FAIL_SQL} END`,
      ).bind(key, base + 1, expected),
    ],
  };
}
