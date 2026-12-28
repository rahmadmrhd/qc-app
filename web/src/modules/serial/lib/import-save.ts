/** Aturan halaman impor Serial Number: baris yang ditolak sebelum dikirim dan pembagian kiriman. Murni. */
import type {
  SerialExistingDto,
  SerialItemOptionDto,
  SerialRowInput,
  SerialStickerPick,
} from '@shared/contract';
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
  /** Unit tersimpan baris ini (Cek Ulang) dan Item yang dipilih untuknya. */
  unit?: { itemId: string; serials?: string[] | undefined } | undefined,
  itemId?: string,
): string | null {
  if (!item) return 'Item belum dipilih atau tidak bisa dipakai';
  if (item.proofRequired) return 'Item ini wajib foto bukti; catat manual';
  if (item.qcForm) return 'Item ini memakai Form QC; catat manual';
  // Unit bernomor satu pindah ke Item berpasangan: nomor ke-2 wajib disertakan.
  const toPair = mode === 'recheck' && unit !== undefined && unit.itemId !== itemId;
  if (toPair && item.serialCount === 2 && !row.serial2 && (unit.serials?.length ?? 1) < 2) {
    return 'Item berpasangan: unit ini punya satu nomor, isi SN 2';
  }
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

/** Pilihan stiker satu Item menjadi isi kiriman; `null` = melebihi batas per baris (jangan dipotong diam-diam). */
export function stickerPicks(choice: ReadonlyMap<string, number>): SerialStickerPick[] | null {
  if (choice.size > SERIAL_LIMITS.picksMax) return null;
  return [...choice].map(([stickerId, qty]) => ({ stickerId, qty }));
}

export const TOO_MANY_STICKERS_MESSAGE = `Maksimal ${SERIAL_LIMITS.picksMax} stiker per Item; kurangi pilihan stiker`;

/** Data tersimpan per nomor (`serials.lookupMany`); tiap nomor unit menjadi kunci. */
export function existingByNumber(
  found: readonly SerialExistingDto[],
): Map<string, SerialExistingDto> {
  return new Map(
    found.flatMap((dto) => (dto.serials ?? [dto.serial]).map((number) => [number, dto] as const)),
  );
}
