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

  test('mengubah tanggal kedatangan saat retry mereset attempt (clientId baru, entryId baru, mulai dari chunk 0)', async () => {
    let startSeq = 0;
    let failOnce = true;
    const starts: Array<{ clientId: string; arrivedOn: string }> = [];
    const chunkCalls: Array<{ id: string; chunkIndex: number }> = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.importStart') {
        const req = input as { clientId: string; arrivedOn: string };
        starts.push({ clientId: req.clientId, arrivedOn: req.arrivedOn });
        startSeq++;
        return { entryId: `arr-${startSeq}` };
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
    const firstClientId = attempt.clientId;
    const rows = makeRows(1250);

    await expect(runImport({ header, rows, attempt })).rejects.toThrow('Koneksi terputus');
    expect(attempt.entryId).toBe('arr-1');
    expect(attempt.nextChunkIndex).toBe(1);

    const updatedHeader = { ...header, arrivedOn: '2026-12-17' };
    await runImport({ header: updatedHeader, rows, attempt });

    expect(starts).toHaveLength(2);
    expect(starts[0]).toEqual({ clientId: firstClientId, arrivedOn: '2026-12-18' });
    expect(starts[1]?.arrivedOn).toBe('2026-12-17');
    expect(starts[1]?.clientId).not.toBe(firstClientId);
    expect(chunkCalls).toEqual([
      { id: 'arr-1', chunkIndex: 0 },
      { id: 'arr-1', chunkIndex: 1 },
      { id: 'arr-2', chunkIndex: 0 },
      { id: 'arr-2', chunkIndex: 1 },
      { id: 'arr-2', chunkIndex: 2 },
    ]);
  });

  test('memotong fileName > 255 karakter sambil mempertahankan ekstensi sebelum mengirim importStart', async () => {
    let sentFileName = '';
    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.importStart') {
        sentFileName = (input as { fileName: string }).fileName;
        return { entryId: 'arr-long-name' };
      }
      if (id === 'arrivals.importRows') {
        const req = input as { rows: unknown[] };
        return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return finishedDto;
      throw new Error(`unexpected api: ${id}`);
    });

    const longName = `KEDATANGAN_${'A'.repeat(270)}.xlsx`;
    await runImport({
      header: { ...header, fileName: longName },
      rows: makeRows(2),
    });

    expect(sentFileName.length).toBe(255);
    expect(sentFileName.startsWith('KEDATANGAN_')).toBe(true);
    expect(sentFileName.endsWith('.xlsx')).toBe(true);
  });

  test('mengirim skuMap lokal per potongan importRows dan mereset attempt bila skuMap berubah', async () => {
    let startSeq = 0;
    let failChunk1 = true;
    const starts: Array<{ clientId: string }> = [];
    const sentRowMaps: Array<{
      id: string;
      chunkIndex: number;
      skuMap?: Array<{ sku: string; itemId: string }>;
    }> = [];

    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'arrivals.importStart') {
        starts.push({ clientId: (input as { clientId: string }).clientId });
        startSeq++;
        return { entryId: `arr-map-${startSeq}` };
      }
      if (id === 'arrivals.importRows') {
        const req = input as {
          id: string;
          chunkIndex: number;
          rows: unknown[];
          skuMap?: Array<{ sku: string; itemId: string }>;
        };
        sentRowMaps.push({ id: req.id, chunkIndex: req.chunkIndex, skuMap: req.skuMap });
        if (req.chunkIndex === 1 && failChunk1) {
          failChunk1 = false;
          throw new Error('Gagal sementara');
        }
        return { accepted: req.rows.length, duplicates: 0, invalid: 0 };
      }
      if (id === 'arrivals.importFinish') return finishedDto;
      throw new Error(`unexpected api: ${id}`);
    });

    const rows: ParsedImportRow[] = [
      ...makeRows(500),
      { serial: 'SN-EXTRA-1', sku: 'SKU-ALT', cartonId: 'CTN-2' },
    ];
    const attempt = createImportAttempt();
    const firstClientId = attempt.clientId;

    await expect(
      runImport({
        header,
        rows,
        skuMap: [{ sku: 'SKU-ALT', itemId: 'item-alt-1' }],
        attempt,
      }),
    ).rejects.toThrow('Gagal sementara');

    // Potongan 0 tidak memuat SKU-ALT sehingga skuMap dihilangkan; potongan 1 memuat SKU-ALT.
    expect(sentRowMaps[0]).toEqual({ id: 'arr-map-1', chunkIndex: 0, skuMap: undefined });
    expect(sentRowMaps[1]).toEqual({
      id: 'arr-map-1',
      chunkIndex: 1,
      skuMap: [{ sku: 'SKU-ALT', itemId: 'item-alt-1' }],
    });

    // Ubah skuMap lalu retry: harus membuat clientId & entryId baru dari chunk 0.
    await runImport({
      header,
      rows,
      skuMap: [{ sku: 'SKU-ALT', itemId: 'item-alt-2' }],
      attempt,
    });

    expect(starts).toHaveLength(2);
    expect(starts[1]?.clientId).not.toBe(firstClientId);
    expect(sentRowMaps.slice(2)).toEqual([
      { id: 'arr-map-2', chunkIndex: 0, skuMap: undefined },
      {
        id: 'arr-map-2',
        chunkIndex: 1,
        skuMap: [{ sku: 'SKU-ALT', itemId: 'item-alt-2' }],
      },
    ]);
  });
});
