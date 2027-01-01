import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { expect, test, vi } from 'vitest';
import { makeRow } from '../test-support';
import { RETARGETED_SAVED_MESSAGE, type StagingRow, sendKeyOf } from './draft';
import { readDraftRecord, resetDraftDbForTests, writeDraftRecord } from './draft-db';
import {
  dropSavedRows,
  loadDraft,
  markAttemptedRows,
  parseDraftRows,
  saveDraft,
  unsaved,
} from './draft-store';
import { forgetAnswers, recordAnswers } from './saved-rows';

test('baris tersimpan disaring sampai diimpor lagi', () => {
  const rows = [makeRow('A', { clientId: 'a' }), makeRow('B', { clientId: 'b' })];
  recordAnswers(rows);
  expect(unsaved(rows)).toEqual([]);
  forgetAnswers(['a']);
  expect(unsaved(rows)).toEqual([rows[0]]);
});

const sent = makeRow('AA', { mode: 'new', stickers: [{ stickerId: 's', name: 'S', qty: 1 }] });

test('stiker bawaan yang belum disentuh sama dengan yang terkirim', () => {
  recordAnswers([sent]);
  expect(unsaved([{ ...sent, stickers: null }])).toEqual([]);
});

test.each([
  ['serial', { serial: 'BB' }],
  ['catatan', { note: 'lain' }],
  ['tanggal uji', { testDate: '2020-01-01' }],
  ['stiker', { stickers: [] }],
])('%s diganti sesudah terkirim: dilepas, bukan dibuang', (_label, change) => {
  recordAnswers([sent]);
  const [kept] = unsaved([{ ...sent, ...change }]);
  expect(kept).toMatchObject({ ...change, result: 'error', message: RETARGETED_SAVED_MESSAGE });
  expect(kept?.clientId).not.toBe(sent.clientId);
});

test('kiriman tak pasti: ditandai sekali; baris yang sudah diganti dilepas', () => {
  recordAnswers([sent], { message: 'putus', attempted: true });
  const [marked] = unsaved([{ ...sent, stickers: null }]);
  expect(marked).toMatchObject({
    clientId: sent.clientId,
    attempted: true,
    sentKey: sendKeyOf(sent),
    result: 'error',
    message: 'putus',
  });
  const same = [marked as StagingRow];
  expect(unsaved(same)).toBe(same);
  const [edited] = unsaved([{ ...sent, serial: 'BB' }]);
  expect(edited?.clientId).not.toBe(sent.clientId);
  expect(edited?.maybeSavedUnit).toContain('AA');
});

test('jawaban diterapkan juga pada salinan localStorage dan rekaman sisa IndexedDB', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  resetDraftDbForTests();
  const edited = { ...sent, clientId: 'e', serial: 'EE' };
  await writeDraftRecord({ owner: 'o#sisa', rows: [sent, edited], mode: 'new', savedAt: '' });
  saveDraft('o', [sent, edited]);
  dropSavedRows('o', [sent, { ...edited, serial: 'E0' }]);
  expect(loadDraft('o')).toMatchObject([{ serial: 'EE' }]);
  await vi.waitFor(async () =>
    expect((await readDraftRecord('o#sisa'))?.rows).toMatchObject([
      { serial: 'EE', message: RETARGETED_SAVED_MESSAGE },
    ]),
  );
  localStorage.clear();
  vi.unstubAllGlobals();
});

// Berform: hasilnya hanya di `qcForm` (`applyRowVerdict`); tanpa form: di baris.
test.each([
  ['berform', {}],
  ['tanpa form', { qcForm: undefined, verdict: 'fail' as const, failNote: 'rusak' }],
])('baris %s tetap cocok sesudah disimpan dan dimuat ulang', async (_label, variant) => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  resetDraftDbForTests();
  const base = makeRow('FULL', {
    mode: 'recheck',
    serial2: 'FULL2',
    serialCount: 2,
    note: 'catatan',
    stickers: [
      { stickerId: 's2', name: 'B', qty: 2 },
      { stickerId: 's1', name: 'A', qty: 1 },
    ],
    proofPhotos: [{ id: 'p1', mime: 'image/jpeg', size: 10, thumbUrl: '' }],
    qcForm: {
      formName: 'Form',
      versionId: 'v',
      version: 1,
      answers: { t: 'isi', m: ['y', 'x'], m__note: 'catat' },
      verdict: 'fail',
      failNote: 'rusak',
    },
  });
  const full = { ...base, ...variant } as StagingRow;
  if (full.qcForm === undefined) delete full.qcForm;
  expect(sendKeyOf(parseDraftRows(JSON.parse(JSON.stringify([full])))[0] as StagingRow)).toBe(
    sendKeyOf(full),
  );
  await writeDraftRecord({ owner: 'f', rows: [full], mode: 'new', savedAt: '' });
  dropSavedRows('f', [full]);
  await vi.waitFor(async () => expect(await readDraftRecord('f')).toBeNull());
  forgetAnswers();
  saveDraft('f', [full]);
  markAttemptedRows('f', [full], 'putus', false);
  const [marked] = loadDraft('f');
  expect(marked).toMatchObject({ clientId: full.clientId, sentKey: sendKeyOf(full) });
  expect(marked?.attempted).toBeUndefined();
  forgetAnswers();
  saveDraft('f', [full]);
  dropSavedRows('f', [full]);
  expect(loadDraft('f')).toEqual([]);
  localStorage.clear();
  vi.unstubAllGlobals();
});
