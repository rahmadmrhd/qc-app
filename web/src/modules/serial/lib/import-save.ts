/** Aturan halaman impor Serial Number: baris yang ditolak sebelum dikirim dan pembagian kiriman. Murni. */
import type { SerialItemOptionDto, SerialRowInput } from '@shared/contract';
import { SERIAL_LIMITS, type SerialRecordMode } from '@shared/serials';

export type ImportItemRule = Pick<SerialItemOptionDto, 'proofRequired' | 'qcForm' | 'serialCount'>;

/**
 * Alasan baris tidak dapat diimpor, atau `null`. Item wajib foto atau berform QC harus dicatat manual (spek
 * 2026-12-26 §7); server tetap penegak.
 */
export function importRejection(
  row: { serial2?: string | undefined },
  item: ImportItemRule | undefined,
  mode: SerialRecordMode,
): string | null {
  if (!item) return 'Item belum dipilih atau tidak bisa dipakai';
  if (item.proofRequired) return 'Item ini wajib foto bukti; catat manual';
  if (item.qcForm) return 'Item ini memakai Form QC; catat manual';
  // Cek ulang atas unit yang sudah ada boleh menyebut satu nomor saja.
  if (mode === 'new' && item.serialCount === 2 && !row.serial2) {
    return 'Item berpasangan: SN 2 kosong';
  }
  if (mode === 'new' && item.serialCount !== 2 && row.serial2) {
    return 'Item ini hanya punya satu nomor, SN 2 terisi';
  }
  return null;
}

export function importChunks(
  rows: readonly SerialRowInput[],
  size: number = SERIAL_LIMITS.batchRows,
): SerialRowInput[][] {
  const chunks: SerialRowInput[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    chunks.push(rows.slice(start, start + size));
  }
  return chunks;
}
