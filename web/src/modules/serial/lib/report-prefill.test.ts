import { beforeEach, expect, test } from 'vitest';
import {
  isReportableRow,
  loadReportPrefill,
  reportBlocker,
  saveReportPrefill,
} from './report-prefill';

const base = { status: 'good', custody: 'qc', openCaseNumber: null };

beforeEach(() => sessionStorage.clear());

test('isReportableRow: hanya Lolos di QC tanpa laporan terbuka dan belum terhapus', () => {
  expect(isReportableRow(base)).toBe(true);
  expect(isReportableRow({ ...base, status: 'reported' })).toBe(false);
  expect(isReportableRow({ ...base, custody: 'transit' })).toBe(false);
  expect(isReportableRow({ ...base, openCaseNumber: 'LP/X/2612-0001' })).toBe(false);
  expect(isReportableRow({ ...base, deleted: { deletedAt: 'x', deletedBy: 'y' } })).toBe(false);
});

test('reportBlocker: kosong, lintas BU, dan melebihi batas', () => {
  expect(reportBlocker([])).toMatch(/memenuhi syarat/);
  expect(reportBlocker([{ buId: 'a' }, { buId: 'b' }])).toMatch(/satu Business Unit/);
  expect(reportBlocker(Array.from({ length: 101 }, () => ({ buId: 'a' })))).toMatch(/Maksimal 100/);
  expect(reportBlocker([{ buId: 'a' }, { buId: 'a' }])).toBeUndefined();
});

test('prefill: nomor serial dibaca menurut urutan id, id tak dikenal dilewati', () => {
  saveReportPrefill([
    { id: '1', serial: 'SN1' },
    { id: '2', serial: 'SN2' },
  ]);
  expect(loadReportPrefill(['2', 'x', '1'])).toEqual(['SN2', 'SN1']);
});
