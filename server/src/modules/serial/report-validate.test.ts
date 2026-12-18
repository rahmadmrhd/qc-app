import { describe, expect, test } from 'bun:test';
import { isAppError } from '@server/core/errors';
import type { SerialChangeDto } from '@shared/contract';
import { SERIAL_LIMITS, SERIAL_REPORT_LIMITS } from '@shared/serials';
import { splitBatchChanges } from './report-read';
import {
  validateAddSerialReportNote,
  validateAddSerialReportUnits,
  validateCreateSerialReport,
  validateGetSerialReport,
  validateRemoveSerialReportUnits,
  validateSerialReportActBatch,
  validateSerialReportList,
  validateSerialReportServiceBatch,
  validateUpdateSerialReport,
  validateUpdateSerialReportUnit,
} from './report-validate';
import { SERIAL_PICKS_MAX } from './validate';

const UUID = '123e4567-e89b-12d3-a456-426614174000';

function validationFields(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (error) {
    expect(isAppError(error)).toBe(true);
    if (!isAppError(error)) throw error;
    expect(error.code).toBe('VALIDATION');
    return error.fields ?? {};
  }
  throw new Error('Diharapkan melempar VALIDATION');
}

describe('report-validate', () => {
  test('createSerialReport: menerima campuran unit baru & terdaftar + foto, menormalkan serial', () => {
    const out = validateCreateSerialReport({
      clientId: UUID,
      buId: 'bu-a',
      openedOn: '2026-12-16',
      note: 'Kendala batch @[SN-1] dan @AA:BB:CC:DD:EE:FF',
      photoIds: ['f-1'],
      units: [
        {
          kind: 'existing',
          serialId: 's-1',
          serial: '  sn-1  ',
          unitNote: 'Port mati',
          unitPhotoIds: ['f-2'],
        },
        {
          kind: 'new',
          serial: 'aa-bb-cc-dd-ee-ff',
          serial2: '11-22-33-44-55-66',
          itemId: 'item-1',
          locationId: 'loc-1',
          unitNote: '',
          unitPhotoIds: [],
        },
      ],
    });
    expect(out.units).toHaveLength(2);
    expect(out.units[0]?.serial).toBe('SN-1');
    expect(out.units[1]?.serial).toBe('AABBCCDDEEFF');
    expect(out.units[1]?.serial2).toBe('112233445566');
  });

  test('createSerialReport: menolak gambar inline qcfile di note dan unitNote', () => {
    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-16',
          note: 'Rusak ![g](qcfile:abc)',
          photoIds: [],
          units: [
            { kind: 'existing', serialId: 's-1', serial: 'SN-1', unitNote: '', unitPhotoIds: [] },
          ],
        }),
      ),
    ).toHaveProperty('note');

    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-16',
          note: 'Rusak',
          photoIds: [],
          units: [
            {
              kind: 'existing',
              serialId: 's-1',
              serial: 'SN-1',
              unitNote: 'Ini ![f](qcfile:f-1)',
              unitPhotoIds: [],
            },
          ],
        }),
      ),
    ).toHaveProperty('units');
  });

  test('createSerialReport: menolak serial ganda setelah normalisasi, unit > 100, foto > batas', () => {
    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-16',
          note: 'Ok',
          photoIds: [],
          units: [
            {
              kind: 'existing',
              serialId: 's-1',
              serial: 'AA:BB:CC:DD:EE:FF',
              unitNote: '',
              unitPhotoIds: [],
            },
            {
              kind: 'new',
              serial: 'aa-bb-cc-dd-ee-ff',
              itemId: 'i1',
              locationId: 'l1',
              unitNote: '',
              unitPhotoIds: [],
            },
          ],
        }),
      ),
    ).toHaveProperty('units');

    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-16',
          note: 'Ok',
          photoIds: Array.from(
            { length: SERIAL_REPORT_LIMITS.reportPhotosMax + 1 },
            (_, i) => `f-${i}`,
          ),
          units: [
            { kind: 'existing', serialId: 's-1', serial: 'SN-1', unitNote: '', unitPhotoIds: [] },
          ],
        }),
      ),
    ).toHaveProperty('photoIds');

    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-16',
          note: 'Ok',
          photoIds: [],
          units: Array.from({ length: SERIAL_REPORT_LIMITS.unitsMax + 1 }, (_, i) => ({
            kind: 'new' as const,
            serial: `SN-${i}`,
            itemId: 'i1',
            locationId: 'l1',
            unitNote: '',
            unitPhotoIds: [],
          })),
        }),
      ),
    ).toHaveProperty('units');
  });

  test('serviceBatch: menolak stage broken jika catatan baris dan catatan bersama keduanya kosong', () => {
    expect(
      validationFields(() =>
        validateSerialReportServiceBatch({
          id: 'rep-1',
          clientId: UUID,
          occurredOn: '2026-12-16',
          message: '   ',
          rows: [{ serialId: 's-1', stage: 'broken', message: '', photoIds: [] }],
        }),
      ),
    ).toHaveProperty('rows');

    const okWithGlobal = validateSerialReportServiceBatch({
      id: 'rep-1',
      clientId: UUID,
      occurredOn: '2026-12-16',
      message: 'Batch terbakar',
      rows: [{ serialId: 's-1', stage: 'broken', message: '', photoIds: [] }],
    });
    expect(okWithGlobal.rows).toHaveLength(1);
  });

  test('actBatch: menolak shipmentNote pada receive, menolak buId pada recheck_fail, memeriksa stiker maks', () => {
    expect(
      validationFields(() =>
        validateSerialReportActBatch({
          id: 'rep-1',
          clientId: UUID,
          action: 'receive',
          occurredOn: '2026-12-16',
          message: '',
          shipmentNote: 'Resi 123',
          rows: [{ serialId: 's-1' }],
        }),
      ),
    ).toHaveProperty('shipmentNote');

    expect(
      validationFields(() =>
        validateSerialReportActBatch({
          id: 'rep-1',
          clientId: UUID,
          action: 'recheck_fail',
          occurredOn: '2026-12-16',
          message: 'Gagal lagi',
          buId: 'bu-b',
          rows: [{ serialId: 's-1' }],
        }),
      ),
    ).toHaveProperty('buId');

    expect(
      validationFields(() =>
        validateSerialReportActBatch({
          id: 'rep-1',
          clientId: UUID,
          action: 'send',
          occurredOn: '2026-12-16',
          message: '',
          rows: [{ serialId: 's-1', stickerIds: ['st-1'] }],
        }),
      ),
    ).toHaveProperty('rows');

    expect(
      validationFields(() =>
        validateSerialReportActBatch({
          id: 'rep-1',
          clientId: UUID,
          action: 'recheck_pass',
          occurredOn: '2026-12-16',
          message: '',
          rows: [
            {
              serialId: 's-1',
              stickerIds: Array.from({ length: SERIAL_LIMITS.picksMax + 1 }, (_, i) => `st-${i}`),
            },
          ],
        }),
      ),
    ).toHaveProperty('rows');
    expect(SERIAL_PICKS_MAX).toBe(SERIAL_LIMITS.picksMax);
  });

  test('validator lain: list, get, update, note, addUnits, removeUnits, updateUnit', () => {
    const listed = validateSerialReportList({
      status: 'active',
      statuses: ['reported', 'diagnosis'],
    });
    expect(listed.statuses).toEqual(['reported', 'diagnosis']);
    expect(validateGetSerialReport({ id: 'rep-1' })).toEqual({ id: 'rep-1' });
    expect(
      validateUpdateSerialReport({
        id: 'rep-1',
        expectedUpdatedAt: '2026-12-16T00:00:00.000Z',
        note: 'Baru',
        photoIds: [],
      }).note,
    ).toBe('Baru');
    expect(
      validateAddSerialReportNote({
        id: 'rep-1',
        clientId: UUID,
        occurredOn: '2026-12-16',
        message: 'Catatan progres',
      }).message,
    ).toBe('Catatan progres');
    expect(
      validateAddSerialReportUnits({
        id: 'rep-1',
        clientId: UUID,
        occurredOn: '2026-12-16',
        note: '',
        units: [
          { kind: 'existing', serialId: 's-2', serial: 'SN-2', unitNote: '', unitPhotoIds: [] },
        ],
      }).units,
    ).toHaveLength(1);
    expect(
      validateRemoveSerialReportUnits({
        id: 'rep-1',
        clientId: UUID,
        occurredOn: '2026-12-16',
        reason: 'Salah input',
        serialIds: ['s-1'],
      }).serialIds,
    ).toEqual(['s-1']);
    expect(
      validateUpdateSerialReportUnit({
        id: 'rep-1',
        caseId: 'c-1',
        expectedUpdatedAt: '2026-12-16T00:00:00.000Z',
        unitNote: 'Catatan unit',
        unitPhotoIds: ['f-1'],
      }).unitPhotoIds,
    ).toEqual(['f-1']);
  });

  test('createSerialReport: unit baru menerima field opsional catat (clientId, testDate, sample, serialNote, stickers, proofPhotoIds, qcForm fail)', () => {
    const out = validateCreateSerialReport({
      clientId: UUID,
      buId: 'bu-a',
      openedOn: '2026-12-18',
      note: 'Batch QC gagal',
      photoIds: [],
      units: [
        {
          kind: 'new',
          clientId: 'row-cid-0001',
          serial: 'qc-fail-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          testDate: '2026-12-17',
          sample: true,
          serialNote: 'Catatan unit',
          stickers: [{ stickerId: 's1', qty: 2 }],
          proofPhotoIds: ['proof-1'],
          qcForm: {
            versionId: 'v1',
            answers: { a: 'buruk' },
            verdict: 'fail',
            failNote: 'Port LAN rusak',
          },
          unitNote: 'Port LAN rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(out.units[0]).toMatchObject({
      kind: 'new',
      clientId: 'row-cid-0001',
      serial: 'QC-FAIL-1',
      testDate: '2026-12-17',
      sample: true,
      serialNote: 'Catatan unit',
      stickers: [{ stickerId: 's1', qty: 2 }],
      proofPhotoIds: ['proof-1'],
      qcForm: {
        versionId: 'v1',
        answers: { a: 'buruk' },
        verdict: 'fail',
        failNote: 'Port LAN rusak',
      },
    });
  });

  test('createSerialReport: menolak qcForm pass, clientId/proofPhotoIds ganda, dan bentuk field baru yang rusak', () => {
    const baseUnit = {
      kind: 'new' as const,
      serial: 'SN-F1',
      itemId: 'i1',
      locationId: 'l1',
      unitNote: 'rusak',
      unitPhotoIds: [],
    };
    const basePayload = (units: unknown[]) => ({
      clientId: UUID,
      buId: 'bu-a',
      openedOn: '2026-12-18',
      note: 'Laporan gagal QC',
      photoIds: [],
      units,
    });

    // qcForm dengan verdict pass ditolak
    expect(
      validationFields(() =>
        validateCreateSerialReport(
          basePayload([
            {
              ...baseUnit,
              qcForm: { versionId: 'v1', answers: { a: 'ok' }, verdict: 'pass', failNote: '' },
            },
          ]),
        ),
      ),
    ).toHaveProperty('units');

    // clientId baris terlalu pendek / ganda antar unit
    expect(
      validationFields(() =>
        validateCreateSerialReport(basePayload([{ ...baseUnit, clientId: 'pendek' }])),
      ),
    ).toHaveProperty('units');
    expect(
      validationFields(() =>
        validateCreateSerialReport(
          basePayload([
            { ...baseUnit, serial: 'SN-1', clientId: 'row-dup-0001' },
            { ...baseUnit, serial: 'SN-2', clientId: 'row-dup-0001' },
          ]),
        ),
      ),
    ).toHaveProperty('units');

    // proofPhotoIds ganda lintas unit dalam satu laporan
    expect(
      validationFields(() =>
        validateCreateSerialReport(
          basePayload([
            { ...baseUnit, serial: 'SN-1', proofPhotoIds: ['p-same'] },
            { ...baseUnit, serial: 'SN-2', proofPhotoIds: ['p-same'] },
          ]),
        ),
      ),
    ).toHaveProperty('units');

    // testDate tidak valid atau serialNote memuat gambar inline
    expect(
      validationFields(() =>
        validateCreateSerialReport(basePayload([{ ...baseUnit, testDate: 'bukan-tanggal' }])),
      ),
    ).toHaveProperty('units');
    expect(
      validationFields(() =>
        validateCreateSerialReport(
          basePayload([{ ...baseUnit, serialNote: 'foto ![x](qcfile:f1)' }]),
        ),
      ),
    ).toHaveProperty('units');

    // F3 & G2: unit existing menerima testDate, locationId, stickerIds, note opsional; menolak bentuk tak sah.
    const existingOk = validateCreateSerialReport({
      clientId: UUID,
      buId: 'bu-a',
      openedOn: '2026-12-18',
      note: 'Laporan gagal',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: 's-1',
          serial: 'SN-1',
          testDate: '2026-12-17',
          locationId: 'loc-jkt',
          stickerIds: ['st-1', 'st-2'],
          note: 'Catatan cek ulang',
          unitNote: 'Port rusak',
          unitPhotoIds: [],
        },
      ],
    });
    expect(existingOk.units[0]).toMatchObject({
      kind: 'existing',
      testDate: '2026-12-17',
      locationId: 'loc-jkt',
      stickerIds: ['st-1', 'st-2'],
      note: 'Catatan cek ulang',
    });

    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-18',
          note: 'Laporan gagal',
          photoIds: [],
          units: [
            {
              kind: 'existing',
              serialId: 's-1',
              serial: 'SN-1',
              testDate: 'bukan-tanggal',
              unitNote: '',
              unitPhotoIds: [],
            },
          ],
        }),
      ),
    ).toHaveProperty('units');

    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-18',
          note: 'Laporan gagal',
          photoIds: [],
          units: [
            {
              kind: 'existing',
              serialId: 's-1',
              serial: 'SN-1',
              stickerIds: ['st-1', 'st-1'],
              unitNote: '',
              unitPhotoIds: [],
            },
          ],
        }),
      ),
    ).toHaveProperty('units');

    expect(
      validationFields(() =>
        validateCreateSerialReport({
          clientId: UUID,
          buId: 'bu-a',
          openedOn: '2026-12-18',
          note: 'Laporan gagal',
          photoIds: [],
          units: [
            {
              kind: 'existing',
              serialId: 's-1',
              serial: 'SN-1',
              note: 'Ada ![g](qcfile:f1)',
              unitNote: '',
              unitPhotoIds: [],
            },
          ],
        }),
      ),
    ).toHaveProperty('units');
  });

  test('F2: actBatch menerima rows[].proofPhotoIds untuk cek ulang; menolak di send, > batas, dan duplikat lintas baris', () => {
    const ok = validateSerialReportActBatch({
      id: 'rep-1',
      clientId: UUID,
      action: 'recheck_pass',
      occurredOn: '2026-12-18',
      message: '',
      rows: [
        { serialId: 's1', proofPhotoIds: ['p1', 'p2'] },
        { serialId: 's2', proofPhotoIds: ['p3'] },
      ],
    });
    expect(ok.rows).toEqual([
      { serialId: 's1', proofPhotoIds: ['p1', 'p2'] },
      { serialId: 's2', proofPhotoIds: ['p3'] },
    ]);

    // Aksi non-recheck menolak proofPhotoIds
    expect(
      validationFields(() =>
        validateSerialReportActBatch({
          id: 'rep-1',
          clientId: UUID,
          action: 'send',
          occurredOn: '2026-12-18',
          message: '',
          rows: [{ serialId: 's1', proofPhotoIds: ['p1'] }],
        }),
      ),
    ).toHaveProperty('rows');

    // Duplikat lintas baris ditolak
    expect(
      validationFields(() =>
        validateSerialReportActBatch({
          id: 'rep-1',
          clientId: UUID,
          action: 'recheck_fail',
          occurredOn: '2026-12-18',
          message: 'gagal',
          rows: [
            { serialId: 's1', proofPhotoIds: ['p-dup'] },
            { serialId: 's2', proofPhotoIds: ['p-dup'] },
          ],
        }),
      ),
    ).toHaveProperty('rows');

    // Melebihi perEntryMax (6 foto) ditolak
    expect(
      validationFields(() =>
        validateSerialReportActBatch({
          id: 'rep-1',
          clientId: UUID,
          action: 'recheck_pass',
          occurredOn: '2026-12-18',
          message: '',
          rows: [{ serialId: 's1', proofPhotoIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] }],
        }),
      ),
    ).toHaveProperty('rows');
  });

  test('G6: splitBatchChanges memisahkan perubahan identik ke group dan perubahan berbeda per unit ke units[].changes', () => {
    // 1 unit -> semua tetap di group, unit.changes dibuang agar tidak ganda.
    const singleGroup = {
      changes: [
        { field: 'status', from: 'Menunggu cek ulang', to: 'Lolos' },
        { field: 'sticker', from: 'Stiker A 1', to: 'Stiker A 2' },
      ],
    };
    const singleUnits: { serial: string; changes?: SerialChangeDto[] }[] = [
      { serial: 'SN-1', changes: [...singleGroup.changes] },
    ];
    splitBatchChanges(singleGroup, singleUnits);
    expect(singleGroup.changes).toEqual([
      { field: 'status', from: 'Menunggu cek ulang', to: 'Lolos' },
      { field: 'sticker', from: 'Stiker A 1', to: 'Stiker A 2' },
    ]);
    expect(singleUnits[0]?.changes).toBeUndefined();

    // >1 unit -> perubahan identik di semua unit masuk group.changes, sisanya menempel di unit masing-masing.
    const multiGroup = {
      changes: [
        { field: 'status', from: 'Menunggu cek ulang', to: 'Lolos' },
        { field: 'sticker', from: 'Stiker A 1', to: 'Stiker A 2' },
      ],
    };
    const multiUnits: { serial: string; changes?: SerialChangeDto[] }[] = [
      {
        serial: 'SN-1',
        changes: [
          { field: 'status', from: 'Menunggu cek ulang', to: 'Lolos' },
          { field: 'sticker', from: 'Stiker A 1', to: 'Stiker A 2' },
        ],
      },
      {
        serial: 'SN-2',
        changes: [
          { field: 'status', from: 'Menunggu cek ulang', to: 'Lolos' },
          { field: 'sticker', from: 'Stiker B 0', to: 'Stiker B 1' },
        ],
      },
    ];
    splitBatchChanges(multiGroup, multiUnits);
    expect(multiGroup.changes).toEqual([
      { field: 'status', from: 'Menunggu cek ulang', to: 'Lolos' },
    ]);
    expect(multiUnits[0]?.changes).toEqual([
      { field: 'sticker', from: 'Stiker A 1', to: 'Stiker A 2' },
    ]);
    expect(multiUnits[1]?.changes).toEqual([
      { field: 'sticker', from: 'Stiker B 0', to: 'Stiker B 1' },
    ]);
  });
});
