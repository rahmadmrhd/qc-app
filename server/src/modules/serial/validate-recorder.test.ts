// Validator izin pencatat dan mode impor (tanpa basis data).
import { describe, expect, test } from 'bun:test';
import type { Env } from '@server/core/env';
import type { UserContext } from '@server/modules/access/context';
import { validateAddSerialReportUnits, validateCreateSerialReport } from './report-validate';
import { saveSerialBatch } from './service';
import {
  parseSerialRow,
  validateSaveSerialBatch,
  validateSerialImportPreview,
  validateSerialRowStickerOptions,
  validateUpdateSerialInject,
} from './validate';

const row = {
  clientId: 'c0ffee00-1111',
  serial: 'sn-1',
  itemId: 'i',
  buId: 'b',
  testDate: '2026-01-01',
  locationId: 'l',
  sample: false,
  note: '',
};
const TOO_LONG = 'R'.repeat(301);
const inject = {
  outcome: 'success',
  at: '2026-11-12T00:00:00.000Z',
  model: 'hAP',
  country: 'indonesia',
  firmware: '7.1',
  interface: 'ether3',
};

/** Teks galat lengkap; dipakai untuk memastikan bukti tak ikut tercetak. */
function failureOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return `${String(error)} ${JSON.stringify(error)}`;
  }
  throw new Error('seharusnya gagal');
}

describe('baris saveBatch', () => {
  test('mode import diteruskan, bersama recorder dan sameDate', () => {
    expect(validateSaveSerialBatch({ rows: [row], mode: 'import' }).mode).toBe('import');
    const parsed = parseSerialRow(
      { ...row, recorder: 'bukti', sameDate: 'move' },
      '2026-02-02',
      'import',
    );
    expect(parsed.ok && [parsed.row.recorder, parsed.row.sameDate]).toEqual(['bukti', 'move']);
  });

  test('sameDate di luar mode import ditolak', () => {
    expect(parseSerialRow({ ...row, sameDate: 'move' }, '2026-02-02', 'new').ok).toBe(false);
    expect(parseSerialRow({ ...row, sameDate: 'move' }, '2026-02-02').ok).toBe(false);
  });

  test('bukti terlalu panjang: baris invalid tanpa memuat nilainya', () => {
    const parsed = parseSerialRow({ ...row, recorder: TOO_LONG }, '2026-02-02');
    expect(!parsed.ok && parsed.message).toBe('Bukti pencatat tidak valid');
  });

  test('saveSerialBatch menolak mode import sebelum menyentuh apa pun', () => {
    const run = saveSerialBatch({} as Env, { rows: [row], mode: 'import' }, {} as UserContext);
    expect(run).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe('recorder pada rute lain', () => {
  const report = (recorder: string) => ({
    clientId: 'c0ffee00-1111-2222-3333-444455556666',
    buId: 'b',
    openedOn: '2026-11-14',
    note: 'catatan',
    photoIds: [],
    units: [
      {
        kind: 'existing',
        serialId: 's1',
        serial: 'SN-1',
        unitNote: '',
        unitPhotoIds: [],
        recorder,
      },
      {
        kind: 'new',
        serial: 'SN-2',
        itemId: 'i',
        locationId: 'l',
        unitNote: '',
        unitPhotoIds: [],
        recorder,
      },
    ],
  });

  test('tiap unit laporan membawa recorder', () => {
    const out = validateCreateSerialReport(report('bukti'));
    expect(out.units.map((unit) => unit.recorder)).toEqual(['bukti', 'bukti']);
    const added = validateAddSerialReportUnits({
      id: 'r1',
      occurredOn: '2026-11-14',
      expectedUpdatedAt: '2026-11-14T00:00:00.000Z',
      ...report('bukti'),
    });
    expect(added.units.map((unit) => unit.recorder)).toEqual(['bukti', 'bukti']);
  });

  test('bukti laporan terlalu panjang ditolak tanpa memuat nilainya', () => {
    expect(failureOf(() => validateCreateSerialReport(report(TOO_LONG)))).not.toContain('RRRR');
  });

  test('inject: recorder diteruskan; bukti salah ditolak tanpa memuat nilainya', () => {
    expect(validateUpdateSerialInject({ serial: 'A1', inject, recorder: 'bukti' }).recorder).toBe(
      'bukti',
    );
    const failure = failureOf(() =>
      validateUpdateSerialInject({ serial: 'A1', inject, recorder: TOO_LONG }),
    );
    expect(failure).not.toContain('RRRR');
  });

  test('pilihan stiker baris: recorder wajib', () => {
    const input = { itemId: 'i', buId: 'b', serialId: 's' };
    expect(validateSerialRowStickerOptions({ ...input, recorder: 'bukti' })).toEqual({
      ...input,
      recorder: 'bukti',
    });
    expect(() => validateSerialRowStickerOptions(input)).toThrow();
  });

  test('pratinjau impor: baris ganda dipertahankan, baris rusak menolak seluruhnya', () => {
    const item = { serial: 'sn-1', testDate: '2026-01-01' };
    expect(validateSerialImportPreview({ buId: 'b', rows: [item, item] }).rows).toHaveLength(2);
    expect(() =>
      validateSerialImportPreview({ buId: 'b', rows: [item, { ...item, serial: '' }] }),
    ).toThrow();
  });
});
