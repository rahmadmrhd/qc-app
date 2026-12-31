import type { MeDto } from '@shared/contract';
import { afterEach, expect, test } from 'vitest';
import { proofRef, testMe } from '../test-support';
import {
  completesPair,
  detachEditedRow,
  existingBuProblem,
  existingFailReportProblem,
  existingProblem,
  isDuplicateNew,
  modeProblem,
  type RowRecorder,
  type StagingExisting,
  type StagingRow,
  sendKeyOf,
  stickerPairOf,
  toRowInput,
} from './draft';
import { loadDraft, parseDraftRows, saveDraft } from './draft-store';
import { applyRowVerdict, buildNewReportChunks, toPendingFailedUnits } from './qc-form';
import { exportQcsn } from './qcsn';
import { saveConfirmSummaryOf } from './save-confirm';

const A: RowRecorder = { name: 'Ani', email: 'ani@x.com', proof: 'BUKTI-RAHASIA-A' };

const existing = (over: Partial<StagingExisting> = {}): StagingExisting => ({
  id: 's1',
  itemId: 'i1',
  itemLabel: 'Cisco',
  buId: 'gdg',
  buCode: 'GDG',
  status: 'good',
  hasOpenCase: false,
  recheckBuIds: ['gdg', 'b1'],
  proofMin: 0,
  ...over,
});

const row = (over: Partial<StagingRow> = {}): StagingRow => ({
  clientId: 'c-00000001',
  serial: 'AAA111',
  mode: 'new',
  itemId: 'i1',
  itemLabel: 'Cisco',
  buId: 'b1',
  buLabel: 'B1 - Satu',
  testDate: '2026-11-12',
  locationId: 'l1',
  locationLabel: 'Jakarta',
  sample: false,
  note: '',
  capturedAt: '2026-11-12T10:00:00.000Z',
  source: 'manual',
  stickers: [],
  proofPhotos: [],
  selected: false,
  ...over,
});

afterEach(() => localStorage.clear());

test('Catat Baru ganda hanya bila BU sama; BU lain boleh dikirim', () => {
  expect(isDuplicateNew(row({ existing: existing({ buId: 'b1' }) }))).toBe(true);
  expect(isDuplicateNew(row({ existing: existing() }))).toBe(false);
  expect(isDuplicateNew(row({ buId: '', existing: existing() }))).toBe(false);
  const inject = row({ source: 'countrylock', existing: existing() });
  expect(modeProblem(inject)).toBeNull();
  expect(modeProblem({ ...inject, buId: 'gdg' })).not.toBeNull();
});

test('laporan aktif menahan juga lintas BU; Rusak hanya menahan di BU yang sama', () => {
  const open = existing({ hasOpenCase: true });
  expect(existingProblem(row({ existing: open }))).toContain('laporan aktif');
  expect(existingProblem(row({ mode: 'recheck', existing: open }))).toContain('laporan aktif');
  expect(existingProblem(row({ attempted: true, existing: open }))).toBeNull();
  const broken = existing({ status: 'broken' });
  expect(existingProblem(row({ existing: broken }))).toBeNull();
  expect(existingProblem(row({ mode: 'recheck', existing: broken }))).toBeNull();
  expect(existingProblem(row({ mode: 'recheck', buId: 'gdg', existing: broken }))).toContain(
    'rusak',
  );
});

test('unit satu nomor yang pindah BU ke Item pair wajib SN 2 (juga Catat Baru)', () => {
  expect(completesPair(row({ itemId: 'i2', serialCount: 2, existing: existing() }))).toBe(true);
  expect(
    completesPair(row({ itemId: 'i2', serialCount: 2, existing: existing({ buId: 'b1' }) })),
  ).toBe(false);
});

test('Tidak lolos tidak mengembalikan BU baris', () => {
  const next = applyRowVerdict(row({ mode: 'recheck', existing: existing() }), 'fail', 'mati');
  expect(next.buId).toBe('b1');
  expect(next.stickers).toEqual([]);
});

test('Tidak lolos lintas BU dikirim sebagai kind new dengan buId baris', () => {
  const failed = row({
    mode: 'recheck',
    verdict: 'fail',
    failNote: 'mati',
    serialCount: 2,
    existing: existing({ serials: ['AAA111', 'AAA222'] }),
    recorder: A,
  });
  const [chunk] = buildNewReportChunks(
    [failed],
    { note: '', openedOn: '2026-11-12', photoIds: [] },
    () => 'r1',
  );
  expect(chunk?.input.buId).toBe('b1');
  expect(chunk?.input.units[0]).toMatchObject({
    kind: 'new',
    serial: 'AAA111',
    serial2: 'AAA222',
    itemId: 'i1',
    recorder: A.proof,
  });
  expect(toPendingFailedUnits([failed])[0]).toMatchObject({ buId: 'b1', serial2: 'AAA222' });
  expect(toPendingFailedUnits([failed])[0]?.isExisting).toBeUndefined();
  const same = buildNewReportChunks(
    [
      row({
        mode: 'recheck',
        verdict: 'fail',
        failNote: 'x',
        buId: 'gdg',
        existing: existing(),
        recorder: A,
      }),
    ],
    { note: '', openedOn: '2026-11-12', photoIds: [] },
    () => 'r2',
  );
  expect(same[0]?.input.units[0]).toMatchObject({ kind: 'existing', recorder: A.proof });
});

test('larangan beda Tipe dan hak BU laporan hanya berlaku bila BU tidak berubah', () => {
  const me = testMe() as MeDto;
  const fail = row({ mode: 'recheck', verdict: 'fail', itemId: 'i9', existing: existing() });
  expect(existingFailReportProblem(fail, me)).toBeNull();
  expect(existingFailReportProblem({ ...fail, buId: 'gdg' }, me)).toContain('Tipe berbeda');
  // Baris pencatat lain: hak BU penyimpan tidak dipakai menahan.
  const foreign = row({
    mode: 'recheck',
    verdict: 'fail',
    buId: 'gdg',
    existing: existing({ recheckBuIds: [] }),
    recorder: A,
  });
  expect(existingFailReportProblem(foreign, me)).toBeNull();
  expect(existingBuProblem(foreign, me.email)).toBeNull();
  expect(existingBuProblem(foreign, A.email)).not.toBeNull();
});

test('toRowInput membawa bukti; tanpa pencatat tidak ada field recorder', () => {
  expect(toRowInput(row({ recorder: A })).recorder).toBe(A.proof);
  expect(toRowInput(row({ recorder: null }))).not.toHaveProperty('recorder');
  expect(toRowInput(row())).not.toHaveProperty('recorder');
});

test('pencatat tidak ikut sendKeyOf, dan clientId baru membawa pencatat', () => {
  expect(sendKeyOf(row({ recorder: A }))).toBe(sendKeyOf(row()));
  const sent = row({ recorder: A });
  const edited = detachEditedRow({ ...sent, note: 'ubah', sentKey: sendKeyOf(sent) });
  expect(edited.clientId).not.toBe(sent.clientId);
  expect(edited.recorder).toEqual(A);
  const legacy = row();
  const next = detachEditedRow({ ...legacy, note: 'ubah', sentKey: sendKeyOf(legacy) });
  expect(next).not.toHaveProperty('recorder');
});

test('localStorage dan .qcsn tidak memuat bukti; snapshot desktop mempertahankannya', async () => {
  saveDraft('ani@x.com', [row({ recorder: A, proofPhotos: [proofRef('p1')] })]);
  expect(localStorage.getItem('qc.serial.draft:ani@x.com')).not.toContain('BUKTI');
  localStorage.setItem('qc.serial.draft:b', JSON.stringify([row({ recorder: A })]));
  expect(loadDraft('b')[0]).not.toHaveProperty('recorder');
  expect(parseDraftRows([row({ recorder: A })])[0]?.recorder).toEqual(A);
  expect(parseDraftRows([row({ recorder: null })])[0]?.recorder).toBeNull();
  expect(parseDraftRows([row()])[0]).not.toHaveProperty('recorder');
  expect(parseDraftRows([{ ...row(), recorder: { proof: 1 } }])[0]?.recorder).toBeNull();
  const file = await exportQcsn([row({ recorder: A })], { name: 'QC', version: '1' }, new Date());
  expect(file).toContain('AAA111');
  expect(file).not.toContain('BUKTI');
});

test('stiker baris pencatat lain memakai jalur dan kunci sendiri', () => {
  const own = stickerPairOf(row({ recorder: A }), A.email);
  const other = stickerPairOf(row({ recorder: A }), 'b@x.com');
  expect(own.recorder).toBeUndefined();
  expect(other.recorder).toEqual({ email: A.email, proof: A.proof });
  expect(other.key).not.toBe(own.key);
  expect(other.key).not.toContain(A.proof);
});

test('ringkasan Simpan menyebut perpindahan BU dan memakai BU baris', () => {
  const summary = saveConfirmSummaryOf([
    row({ existing: existing() }),
    row({
      clientId: 'c-00000002',
      serial: 'BBB',
      mode: 'recheck',
      verdict: 'fail',
      existing: existing(),
    }),
  ]);
  expect(
    summary.groups.every((group) => group.bu === 'B1 - Satu' && group.movedFrom === 'GDG'),
  ).toBe(true);
});
