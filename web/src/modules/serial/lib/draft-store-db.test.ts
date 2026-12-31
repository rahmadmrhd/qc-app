import { SERIAL_LIMITS } from '@shared/serials';
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { makeRow } from '../test-support';
import { readDraftRecord, resetDraftDbForTests, writeDraftRecord } from './draft-db';
import { loadStoredDraft, saveDraftNow, storeDraft } from './draft-store';

const owner = 'a@x.com';
const rows = [makeRow('SN1', { mode: 'new' })];
const serials = async (who = owner) => (await loadStoredDraft(who)).rows.map((row) => row.serial);

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  resetDraftDbForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

test('draft tersimpan di IndexedDB per akun, tanpa bukti pencatat', async () => {
  const recorder = { name: 'A', email: owner, proof: 'rahasia-bukti' };
  expect(await storeDraft(owner, [{ ...makeRow('SN1', { mode: 'new' }), recorder }], 'new')).toBe(
    true,
  );
  expect(localStorage.length).toBe(0);
  expect(JSON.stringify(await readDraftRecord(owner))).not.toContain('rahasia-bukti');
  expect(await serials()).toEqual(['SN1']);
  expect(await serials('b@x.com')).toEqual([]);
});

test('mode ikut tersimpan; daftar kosong menghapus rekaman', async () => {
  await storeDraft(owner, rows, 'recheck');
  expect((await loadStoredDraft(owner)).mode).toBe('recheck');
  await storeDraft(owner, [], 'new');
  expect(await readDraftRecord(owner)).toBeNull();
});

test('draft localStorage lama pindah ke IndexedDB dan baru dihapus sesudah tersimpan', async () => {
  localStorage.setItem(`qc.serial.draft:${owner}`, JSON.stringify(rows));
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new Error('kuota');
  });
  expect(await serials()).toEqual(['SN1']);
  expect(localStorage.getItem(`qc.serial.draft:${owner}`)).not.toBeNull();
  put.mockRestore();
  expect(await serials()).toEqual(['SN1']);
  expect(localStorage.getItem(`qc.serial.draft:${owner}`)).toBeNull();
  expect(await readDraftRecord(owner)).toMatchObject({ owner });
});

test('isi localStorage (tulis terakhir saat tab ditutup) menang atas IndexedDB, termasuk yang kosong', async () => {
  await writeDraftRecord({ owner, rows, mode: 'new', savedAt: '' });
  localStorage.setItem(`qc.serial.draft:${owner}`, '[]');
  expect(await serials()).toEqual([]);
  expect(await readDraftRecord(owner)).toBeNull();
});

test('JSON localStorage rusak tidak membuang rekaman IndexedDB', async () => {
  await writeDraftRecord({ owner, rows, mode: 'new', savedAt: '' });
  localStorage.setItem(`qc.serial.draft:${owner}`, '{rusak');
  expect(await serials()).toEqual(['SN1']);
});

test('tulis sinkron langsung ada di localStorage, lalu dibersihkan sesudah IndexedDB menyimpan', async () => {
  saveDraftNow(owner, rows, 'new');
  expect(localStorage.getItem(`qc.serial.draft:${owner}`)).not.toBeNull();
  await vi.waitFor(() => expect(localStorage.length).toBe(0));
  expect(await serials()).toEqual(['SN1']);
});

test('penulisan lambat yang lebih lama tidak membuang tulis sinkron yang lebih baru', async () => {
  const slow = storeDraft(owner, rows, 'new');
  saveDraftNow(owner, [...rows, makeRow('SN2', { mode: 'new' })], 'new');
  await slow;
  expect(localStorage.getItem(`qc.serial.draft:${owner}`)).toContain('SN2');
  await vi.waitFor(async () => expect(await serials()).toEqual(['SN1', 'SN2']));
});

test('IndexedDB tidak tersedia: draft tetap tersimpan dan termuat', async () => {
  vi.stubGlobal('indexedDB', undefined);
  expect(await storeDraft(owner, rows, 'recheck')).toBe(true);
  expect(await loadStoredDraft(owner)).toMatchObject({ mode: 'recheck' });
  expect(await serials()).toEqual(['SN1']);
});

test('IndexedDB gagal dibuka: pemilik itu tetap di localStorage, rekaman yang belum terbaca tidak ditimpa', async () => {
  await writeDraftRecord({ owner, rows, mode: 'new', savedAt: '' });
  resetDraftDbForTests();
  const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(await serials()).toEqual([]);
  open.mockRestore();
  expect(await storeDraft(owner, [], 'new')).toBe(true);
  expect(await readDraftRecord(owner)).toMatchObject({ rows: [{ serial: 'SN1' }] });
  // Halaman dimuat ulang: penghapusan tadi tidak boleh membuang rekaman yang tidak pernah terbaca.
  vi.resetModules();
  const fresh = await import('./draft-store');
  expect((await fresh.loadStoredDraft(owner)).rows.map((row) => row.serial)).toEqual(['SN1']);
});

/** Rekaman lama ada, IndexedDB gagal dibuka saat memuat, lalu pengguna menulis draft baru dan halaman dimuat ulang. */
async function unreadableThenReload(old: string[], fresh: string[]) {
  const make = (list: string[]) => list.map((serial) => makeRow(serial, { mode: 'new' }));
  await writeDraftRecord({ owner, rows: make(old), mode: 'new', savedAt: '' });
  resetDraftDbForTests();
  const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.resetModules();
  const broken = await import('./draft-store');
  await broken.loadStoredDraft(owner);
  await broken.storeDraft(owner, make(fresh), 'new');
  open.mockRestore();
  vi.resetModules();
  return import('./draft-store');
}

test('rekaman yang tadi tak terbaca digabung, bukan diganti; serial ganda sekali', async () => {
  const store = await unreadableThenReload(['LAMA', 'SAMA'], ['BARU', 'SAMA']);
  const loaded = await store.loadStoredDraft(owner);
  expect(loaded.rows.map((row) => row.serial)).toEqual(['BARU', 'SAMA', 'LAMA']);
  expect(localStorage.length).toBe(0);
  // Sesudah tergabung, tulis sinkron kembali menggantikan: baris yang dihapus tidak muncul lagi.
  store.saveDraftNow(owner, loaded.rows.slice(0, 1), 'new');
  await vi.waitFor(() => expect(localStorage.length).toBe(0));
  expect((await store.loadStoredDraft(owner)).rows.map((row) => row.serial)).toEqual(['BARU']);
});

test('gabungan melebihi batas: sisanya disimpan dan muncul lagi setelah ada tempat', async () => {
  const many = Array.from({ length: SERIAL_LIMITS.tableRows }, (_, n) => `L${n}`);
  const store = await unreadableThenReload(many, ['BARU']);
  const loaded = await store.loadStoredDraft(owner);
  expect(loaded.rows).toHaveLength(SERIAL_LIMITS.tableRows);
  expect(loaded.held).toBe(1);
  await store.storeDraft(owner, loaded.rows.slice(1), 'new');
  const again = await store.loadStoredDraft(owner);
  expect(again.held ?? 0).toBe(0);
  expect(again.rows.at(-1)?.serial).toBe(`L${SERIAL_LIMITS.tableRows - 1}`);
});
