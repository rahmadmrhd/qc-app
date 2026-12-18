import { ARRIVAL_LIMITS } from '@shared/arrival';
import type { ArrivalDto } from '@shared/contract';
import { api } from '@/lib/api';
import { newUuid } from '@/lib/uuid';
import type { ParsedImportRow } from './column-guess';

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
}

export interface RunImportInput {
  header: ImportHeader;
  rows: readonly ParsedImportRow[];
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
  attempt,
  onProgress,
  signal,
}: RunImportInput): Promise<ArrivalDto> {
  const state = attempt ?? createImportAttempt();
  const chunkSize = ARRIVAL_LIMITS.chunkRows;
  const total = rows.length;
  const totalChunks = Math.ceil(total / chunkSize);

  throwIfAborted(signal);

  if (!state.entryId) {
    const started = await api('arrivals.importStart', {
      clientId: state.clientId,
      arrivedOn: header.arrivedOn,
      poNumber: header.poNumber,
      brandId: header.brandId,
      buId: header.buId,
      note: header.note,
      fileName: header.fileName,
    });
    state.entryId = started.entryId;
  }

  onProgress?.(Math.min(state.nextChunkIndex * chunkSize, total), total);

  for (let chunkIndex = state.nextChunkIndex; chunkIndex < totalChunks; chunkIndex++) {
    throwIfAborted(signal);
    const start = chunkIndex * chunkSize;
    const chunkRows = rows.slice(start, start + chunkSize);
    const result = await api('arrivals.importRows', {
      id: state.entryId,
      chunkIndex,
      rows: chunkRows.map((row) =>
        row.serial2 !== undefined
          ? { serial: row.serial, serial2: row.serial2, sku: row.sku, cartonId: row.cartonId }
          : { serial: row.serial, sku: row.sku, cartonId: row.cartonId },
      ),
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
