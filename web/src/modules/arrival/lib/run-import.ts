import { ARRIVAL_LIMITS, skuKeyOf } from '@shared/arrival';
import type { ArrivalDto, ArrivalSkuMapEntry } from '@shared/contract';
import { api } from '@/lib/api';
import { newUuid } from '@/lib/uuid';
import { serializeSkuMap } from '../import-queries';
import type { ParsedImportRow } from './column-guess';
import { normalizeArrivalFileName } from './read-sheet';

export interface ImportHeader {
  arrivedOn: string;
  poNumber: string;
  brandId: string;
  buId: string;
  note: string;
  fileName: string;
}

/**
 * Status satu percobaan impor agar percobaan ulang memakai `clientId` dan `chunkIndex` yang sama
 * tanpa menggandakan baris yang sudah diterima server.
 */
export interface ImportAttemptState {
  clientId: string;
  entryId?: string;
  nextChunkIndex: number;
  acceptedRows: number;
  /** Sidik kepala entry + pemetaan SKU saat percobaan dimulai; berubah -> percobaan diulang dari awal. */
  headerKey?: string;
}

function attemptFingerprint(header: ImportHeader, skuMap?: readonly ArrivalSkuMapEntry[]): string {
  return JSON.stringify([
    header.arrivedOn,
    header.poNumber,
    header.brandId,
    header.buId,
    header.note,
    header.fileName,
    serializeSkuMap(skuMap),
  ]);
}

function skuMapForChunk(
  chunkRows: readonly ParsedImportRow[],
  skuMap?: readonly ArrivalSkuMapEntry[],
): ArrivalSkuMapEntry[] {
  if (!skuMap || skuMap.length === 0) return [];
  const wanted = new Set(chunkRows.map((row) => skuKeyOf(row.sku)));
  const out: ArrivalSkuMapEntry[] = [];
  const seen = new Set<string>();
  for (const entry of skuMap) {
    const key = skuKeyOf(entry.sku);
    if (!wanted.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({ sku: entry.sku, itemId: entry.itemId });
  }
  return out;
}

export interface RunImportInput {
  header: ImportHeader;
  rows: readonly ParsedImportRow[];
  /** Pemetaan manual SKU -> Item lokal (keputusan pemilik D1), ikut dikirim per potongan `importRows`. */
  skuMap?: readonly ArrivalSkuMapEntry[];
  /** Opsional: diteruskan agar retry melanjutkan dari potongan yang gagal dengan `clientId` sama. */
  attempt?: ImportAttemptState;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export function createImportAttempt(): ImportAttemptState {
  return {
    clientId: newUuid(),
    nextChunkIndex: 0,
    acceptedRows: 0,
  };
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Impor dibatalkan', 'AbortError');
  }
}

/**
 * Mengirim impor Barang Masuk secara bertahap: `importStart` -> potongan `importRows`
 * (`ARRIVAL_LIMITS.chunkRows` baris per potongan) -> `importFinish`.
 */
export async function runImport({
  header,
  rows,
  skuMap,
  attempt,
  onProgress,
  signal,
}: RunImportInput): Promise<ArrivalDto> {
  const state = attempt ?? createImportAttempt();
  const normalizedHeader: ImportHeader = {
    ...header,
    fileName: normalizeArrivalFileName(header.fileName),
  };
  const nextHeaderKey = attemptFingerprint(normalizedHeader, skuMap);
  if (state.headerKey !== undefined && state.headerKey !== nextHeaderKey) {
    state.clientId = newUuid();
    state.entryId = undefined;
    state.nextChunkIndex = 0;
    state.acceptedRows = 0;
  }
  state.headerKey = nextHeaderKey;

  const chunkSize = ARRIVAL_LIMITS.chunkRows;
  const total = rows.length;
  const totalChunks = Math.ceil(total / chunkSize);

  throwIfAborted(signal);

  if (!state.entryId) {
    const started = await api('arrivals.importStart', {
      clientId: state.clientId,
      arrivedOn: normalizedHeader.arrivedOn,
      poNumber: normalizedHeader.poNumber,
      brandId: normalizedHeader.brandId,
      buId: normalizedHeader.buId,
      note: normalizedHeader.note,
      fileName: normalizedHeader.fileName,
    });
    state.entryId = started.entryId;
  }

  onProgress?.(Math.min(state.nextChunkIndex * chunkSize, total), total);

  for (let chunkIndex = state.nextChunkIndex; chunkIndex < totalChunks; chunkIndex++) {
    throwIfAborted(signal);
    const start = chunkIndex * chunkSize;
    const chunkRows = rows.slice(start, start + chunkSize);
    const chunkSkuMap = skuMapForChunk(chunkRows, skuMap);
    const result = await api('arrivals.importRows', {
      id: state.entryId,
      chunkIndex,
      rows: chunkRows.map((row) =>
        row.serial2 !== undefined
          ? { serial: row.serial, serial2: row.serial2, sku: row.sku, cartonId: row.cartonId }
          : { serial: row.serial, sku: row.sku, cartonId: row.cartonId },
      ),
      ...(chunkSkuMap.length > 0 ? { skuMap: chunkSkuMap } : {}),
    });
    state.acceptedRows += result.accepted;
    state.nextChunkIndex = chunkIndex + 1;
    onProgress?.(Math.min((chunkIndex + 1) * chunkSize, total), total);
  }

  throwIfAborted(signal);
  return api('arrivals.importFinish', {
    id: state.entryId,
    rowCount: state.acceptedRows,
  });
}
