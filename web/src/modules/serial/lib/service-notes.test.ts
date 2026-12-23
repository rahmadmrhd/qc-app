import type { SerialReportTimelineItemDto } from '@shared/contract';
import { expect, test } from 'vitest';
import { reportServiceNotes, unitServiceNotes } from './service-notes';

const item = (over: Partial<SerialReportTimelineItemDto>): SerialReportTimelineItemDto => ({
  id: 'e1',
  kind: 'batch',
  seq: 1,
  type: 'service_diagnosis',
  occurredOn: '2026-11-14',
  createdAt: '2026-11-14T03:00:00.000Z',
  actorName: 'Sari',
  actorTeam: 'service',
  message: '',
  changes: [],
  units: [],
  photoIds: [],
  proofPhotos: [],
  data: {},
  ...over,
});
const unit = (n: number, stage: string, message?: string) => ({
  caseId: `c${n}`,
  serialId: `s${n}`,
  serial: `SN${n}`,
  itemLabel: 'X',
  stage,
  ...(message ? { message } : {}),
});

test('satu update campuran jadi satu catatan; baris bertahap dan bercatatan sama digabung', () => {
  const timeline = [
    item({
      message: 'Bersama',
      data: { batchId: 'b1' },
      units: [unit(1, 'diagnosis'), unit(2, 'diagnosis'), unit(3, 'done', 'Beres')],
    }),
    item({
      id: 'e2',
      type: 'declare_broken',
      message: 'Bersama',
      data: { batchId: 'b1' },
      units: [unit(4, 'broken', 'Terbakar')],
    }),
  ];
  const notes = reportServiceNotes(timeline);
  expect(notes).toHaveLength(1);
  expect(notes[0]?.message).toBe('Bersama');
  expect(notes[0]?.rows).toEqual([
    { serials: ['SN1', 'SN2'], stage: 'diagnosis', message: '' },
    { serials: ['SN3'], stage: 'done', message: 'Beres' },
    { serials: ['SN4'], stage: 'broken', message: 'Terbakar' },
  ]);
  expect(unitServiceNotes(timeline, 'c1').map((n) => n.message)).toEqual(['Bersama']);
  expect(unitServiceNotes(timeline, 'c4').map((n) => n.message)).toEqual(['Terbakar']);
});

test('tanpa catatan bersama hanya baris bercatatan; aksi satuan tidak dobel; kejadian lain diabaikan', () => {
  const notes = reportServiceNotes([
    item({ data: { batchId: 'b1' }, units: [unit(1, 'diagnosis'), unit(2, 'done', 'Beres')] }),
    item({ id: 'e2', data: { batchId: 'b2' }, units: [unit(1, 'done')] }),
    item({ id: 'e3', kind: 'unit', message: 'Satuan', units: [unit(1, 'diagnosis', 'Satuan')] }),
    item({ id: 'e4', type: 'send', message: 'Kirim', units: [unit(1, '')] }),
  ]);
  expect(notes.map((n) => [n.message, n.rows.map((r) => r.message)])).toEqual([
    ['', ['Beres']],
    ['', ['Satuan']],
  ]);
});
