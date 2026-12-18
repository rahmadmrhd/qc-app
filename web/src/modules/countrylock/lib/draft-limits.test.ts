import { DRAFT_MAX_BYTES, DRAFT_MAX_ROWS } from '@countrylock/bridge-channels';
import { QC_FORM_LIMITS } from '@shared/qc-form';
import { SERIAL_LIMITS } from '@shared/serials';
import { expect, test } from 'vitest';

// `countrylock/` tak mengimpor nilai dari `shared/`: batas baris draft di jembatan harus sama dengan batas tabel web.
test('DRAFT_MAX_ROWS sama dengan SERIAL_LIMITS.tableRows', () => {
  expect(DRAFT_MAX_ROWS).toBe(SERIAL_LIMITS.tableRows);
});

// Satu batch penuh (200 baris) dengan jawaban Form QC batas maksimum (60 isian x 2000 karakter + catatan tidak lolos)
// harus tetap muat di bawah DRAFT_MAX_BYTES agar draft offline tidak ditolak secara tak terduga.
test('DRAFT_MAX_BYTES menampung satu batch penuh baris dengan qcForm batas maksimum', () => {
  const answers = Object.fromEntries(
    Array.from({ length: QC_FORM_LIMITS.fieldsMax }, (_, i) => [
      `field_${String(i).padStart(2, '0')}`,
      'x'.repeat(QC_FORM_LIMITS.textareaMax),
    ]),
  );
  const sampleRow = {
    clientId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    serial: 'AABBCCDDEE01',
    itemId: 'i1',
    itemLabel: 'Ubiquiti AF-5XHD',
    buId: 'bu1',
    buLabel: 'DEF - Default',
    testDate: '2026-12-18',
    locationId: 'loc1',
    locationLabel: 'QC-A - QC A',
    sample: false,
    note: '',
    capturedAt: '2026-12-18T08:00:00.000Z',
    source: 'countrylock',
    stickers: [],
    proofPhotos: [],
    selected: false,
    qcForm: {
      versionId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      version: 1,
      formName: 'Form QC',
      answers,
      verdict: 'fail',
      failNote: 'y'.repeat(QC_FORM_LIMITS.failNoteMax),
    },
  };
  const perRowBytes = JSON.stringify(sampleRow).length + 1;
  expect(perRowBytes * SERIAL_LIMITS.batchRows).toBeLessThanOrEqual(DRAFT_MAX_BYTES);
});
