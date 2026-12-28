import { formatBuLabel } from '@shared/business-units';
import type { StagingRow } from './draft';
import { rowVerdict } from './qc-form';

/** Satu kartu ringkasan: kombinasi unik BU, Item, Lokasi, dan Tanggal uji, beserta jumlah serialnya. */
export interface SaveConfirmGroup {
  bu: string;
  item: string;
  location: string;
  testDate: string;
  /** Stiker yang tertempel pada kelompok ini (sama untuk semua serial di dalamnya), qty > 0. */
  stickers: { name: string; qty: number }[];
  count: number;
}

/** Ringkasan isian yang ditampilkan di konfirmasi sebelum Simpan (langkah konfirmasi, sama dengan Catat WH). */
export interface SaveConfirmSummary {
  total: number;
  newCount: number;
  /** Baris Form QC "Tidak lolos" (baru maupun cek ulang): wajib dibuatkan laporan rusak sebelum disimpan (tidak ada = 0). */
  failCount?: number;
  groups: SaveConfirmGroup[];
}

/** Ringkasan baris draf yang akan dikirim (hanya baris yang dikirim: `rows` sudah disaring pemanggil). */
export function saveConfirmSummaryOf(rows: readonly StagingRow[]): SaveConfirmSummary {
  const groups = new Map<string, SaveConfirmGroup>();
  for (const row of rows) {
    const existingFail =
      row.mode === 'recheck' && row.existing !== undefined && rowVerdict(row) === 'fail';
    // Cek ulang Tidak lolos tidak memindahkan BU: selalu tampilkan BU serial saat ini, bukan BU tujuan lain.
    const bu =
      existingFail && row.existing?.buCode
        ? formatBuLabel({ code: row.existing.buCode, name: row.existing.buName })
        : row.buLabel;
    const stickers = (row.stickers ?? [])
      .filter((sticker) => sticker.qty > 0)
      .map((sticker) => ({ name: sticker.name, qty: existingFail ? 1 : sticker.qty }));
    const key = JSON.stringify([
      bu,
      row.itemLabel,
      row.locationLabel,
      row.testDate,
      ...stickers.map((sticker) => [sticker.name, sticker.qty]),
    ]);
    const found = groups.get(key);
    if (found) {
      found.count++;
    } else {
      groups.set(key, {
        bu,
        item: row.itemLabel,
        location: row.locationLabel,
        testDate: row.testDate,
        stickers,
        count: 1,
      });
    }
  }
  const failCount = rows.filter((row) => rowVerdict(row) === 'fail').length;
  return {
    total: rows.length,
    newCount: rows.filter((row) => row.mode !== 'recheck' || row.existing === undefined).length,
    ...(failCount > 0 ? { failCount } : {}),
    groups: [...groups.values()],
  };
}
