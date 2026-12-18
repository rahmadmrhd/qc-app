import type { ArrivalDto } from '@shared/contract';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<object>('@/lib/api')),
  api: apiMock,
}));

import type { ParsedImportRow } from './column-guess';
import { createImportAttempt, isAbortError, runImport } from './run-import';

const header = {
  arrivedOn: '2026-12-18',
  poNumber: 'CO1021215',
  brandId: 'brand-1',
  buId: 'bu-1',
  note: 'Catatan kedatangan',
  fileName: 'BK91608.xls',
};

const finishedDto: ArrivalDto = {
  id: 'arr-1',
  number: 'BM/UNF/2612-0001',
  status: 'active',
  arrivedOn: '2026-12-18',
  poNumber: 'CO1021215',
  brandId: 'brand-1',
  brandName: 'Ubiquiti',
  buId: 'bu-1',
  buCode: 'UNF',
  buName: 'Ubiquiti',
  fileName: 'BK91608.xls',
  rowCount: 1250,
  itemCount: 1,
  cartonCount: 1,
  createdAt: '2026-12-18T00:00:00.000Z',
  createdBy: 'dev@test',
  updatedAt: '2026-12-18T00:00:00.000Z',
  updatedBy: 'dev@test',
  note: 'Catatan kedatangan',
  groups: [],
  canEdit: true,
};

function makeRows(count: number): ParsedImportRow[] {
  return Array.from({ length: count }, (_, idx) => ({
    serial: `SN${String(idx + 1).padStart(6, '0')}`,
    sku: 'RD-5G30-LW',
    cartonId: 'CTN-1',
  }));
}

beforeEach(() => {
  apiMock.mockReset();
});

describe('runImport', () => {
  test('mengirim 1.250 baris dalam tiga potongan 500/500/250 berurutan lalu finish({ rowCount: 1250 })', async () => {
    const progress: Array<[number, number]> = [];
    const calls: Array<{ id: string; input: unknown }> = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      calls.push({ id, input });
      if (id === 'arrivals.importStart') return { entryId: 'arr-1' };
      if (id === 'arrivals.importRows') {
        const rows = (input as { rows: unknown[] }).rows;
        return { accepted: rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return finishedDto;
      throw new Error(`unexpected api: ${id}`);
    });

    const result = await runImport({
      header,
      rows: makeRows(1250),
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(result).toEqual(finishedDto);
    const rowCalls = calls.filter((call) => call.id === 'arrivals.importRows');
    expect(rowCalls).toHaveLength(3);
    const chunkInputs = rowCalls.map(
      (call) => call.input as { chunkIndex: number; rows: unknown[] },
    );
    expect(chunkInputs[0]?.chunkIndex).toBe(0);
    expect(chunkInputs[0]?.rows).toHaveLength(500);
    expect(chunkInputs[1]?.chunkIndex).toBe(1);
    expect(chunkInputs[1]?.rows).toHaveLength(500);
    expect(chunkInputs[2]?.chunkIndex).toBe(2);
    expect(chunkInputs[2]?.rows).toHaveLength(250);

    const finishCall = calls.find((call) => call.id === 'arrivals.importFinish');
    expect(finishCall?.input).toEqual({ id: 'arr-1', rowCount: 1250 });
    expect(progress).toEqual([
      [0, 1250],
      [500, 1250],
      [1000, 1250],
      [1250, 1250],
    ]);
  });

  test('gagal di potongan kedua lalu coba ulang memakai clientId dan chunkIndex yang sama', async () => {
    let failOnce = true;
    const chunkCalls: Array<{ id: string; chunkIndex: number }> = [];
    const startClientIds: string[] = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.importStart') {
        startClientIds.push((input as { clientId: string }).clientId);
        return { entryId: 'arr-retry' };
      }
      if (id === 'arrivals.importRows') {
        const req = input as { id: string; chunkIndex: number; rows: unknown[] };
        chunkCalls.push({ id: req.id, chunkIndex: req.chunkIndex });
        if (req.chunkIndex === 1 && failOnce) {
          failOnce = false;
          throw new Error('Koneksi terputus');
        }
        return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return finishedDto;
      throw new Error(`unexpected api: ${id}`);
    });

    const attempt = createImportAttempt();
    const rows = makeRows(1250);

    await expect(runImport({ header, rows, attempt })).rejects.toThrow('Koneksi terputus');
    expect(attempt.nextChunkIndex).toBe(1);
    expect(attempt.acceptedRows).toBe(500);

    const saved = await runImport({ header, rows, attempt });
    expect(saved).toEqual(finishedDto);
    // Start hanya sekali dengan clientId yang sama, dan retry mulai di chunkIndex 1 (bukan 0).
    expect(startClientIds).toHaveLength(1);
    expect(startClientIds[0]).toBe(attempt.clientId);
    expect(chunkCalls).toEqual([
      { id: 'arr-retry', chunkIndex: 0 },
      { id: 'arr-retry', chunkIndex: 1 },
      { id: 'arr-retry', chunkIndex: 1 },
      { id: 'arr-retry', chunkIndex: 2 },
    ]);
  });

  test('AbortSignal menghentikan sebelum potongan berikutnya', async () => {
    const controller = new AbortController();
    const sentChunks: number[] = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.importStart') return { entryId: 'arr-abort' };
      if (id === 'arrivals.importRows') {
        const req = input as { chunkIndex: number; rows: unknown[] };
        sentChunks.push(req.chunkIndex);
        if (req.chunkIndex === 0) controller.abort();
        return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
      }
      throw new Error(`unexpected api: ${id}`);
    });

    let caught: unknown;
    try {
      await runImport({ header, rows: makeRows(1250), signal: controller.signal });
    } catch (error) {
      caught = error;
    }

    expect(isAbortError(caught)).toBe(true);
    expect(sentChunks).toEqual([0]);
  });
});
