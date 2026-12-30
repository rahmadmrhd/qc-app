import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActiveInject, InjectRequest } from '@countrylock/bridge-contract';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../test-support/safe-rm';
import { createInjectJournal } from './inject-journal';
import { openSingleEventStore } from './store/multi-event-store';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-journal-'));
});
afterEach(() => {
  removeTempDirSync(dir);
});

const request: InjectRequest = {
  id: 'inj-1',
  brand: 'mikrotik',
  brandId: 'brand-1',
  firmwareCode: 'AC',
  target: { ip: '192.168.88.1' },
  knownInfo: { model: 'RB941', serial: 'SERI1', country: 'united states' },
  record: {
    itemId: 'item-1',
    itemLabel: 'RB941',
    serialCount: 1,
    buId: 'bu-1',
    buLabel: 'Retail',
    locationId: 'loc-1',
    locationLabel: 'Gudang',
    firmware: 'AC 6.x',
    interface: 'ether2',
  },
};
const verifying = {
  id: 'inj-1',
  stage: 'verifying' as const,
  message: 'x',
  info: { model: 'RB941', serial: 'SERI1', country: 'united states' },
};

function setup() {
  const events = openSingleEventStore(join(dir, 'draft.db'));
  const emitted: (ActiveInject | null)[] = [];
  const journal = createInjectJournal({
    events,
    emitActive: (active) => void emitted.push(active),
    now: () => Date.parse('2026-12-30T01:00:00.000Z'),
  });
  return { events, emitted, journal };
}

type Journal = ReturnType<typeof setup>['journal'];
const fail = (journal: Journal) =>
  journal.finish(request, { ok: false, stage: 'failed', message: 'x' });

describe('createInjectJournal', () => {
  test('tersimpan sejak serial diketahui, lalu diganti hasil akhir; negara hanya dari bacaan sesudah skrip', () => {
    const { events, emitted, journal } = setup();
    journal.begin(request);
    expect(journal.active()).toMatchObject({
      id: 'inj-1',
      serial: 'SERI1',
      address: '192.168.88.1',
    });
    journal.progress(verifying);
    expect(journal.pending()).toMatchObject([{ eventId: 'inj-1', outcome: 'failed', country: '' }]);

    journal.finish(request, { ok: true, stage: 'completed', message: 'Inject selesai' });
    expect(journal.pending()).toMatchObject([
      { eventId: 'inj-1', outcome: 'success', country: '', itemId: 'item-1', interface: 'ether2' },
    ]);
    expect(journal.pending()).toHaveLength(1);
    expect(journal.active()).toBeNull();
    expect(emitted.at(-1)).toBeNull();

    journal.ack(['inj-1']);
    expect(journal.pending()).toEqual([]);
    events.close();
  });

  test('gagal sebelum serial diketahui tidak disimpan; tanpa record (jembatan lama) tidak disimpan', () => {
    const { events, journal } = setup();
    journal.begin(request);
    journal.finish(request, { ok: false, stage: 'failed', message: 'Ditahan' });
    const { record: _record, ...old } = request;
    journal.begin(old);
    journal.progress(verifying);
    journal.finish(old, { ok: true, stage: 'completed', message: 'Inject selesai' });
    expect(journal.pending()).toEqual([]);
    events.close();
  });

  test('aplikasi mati di tengah skrip: satu catatan "perlu dicek ulang" bertahan', () => {
    const { events, journal } = setup();
    journal.begin(request);
    journal.scriptStarted('inj-1');
    events.close();
    const reopened = openSingleEventStore(join(dir, 'draft.db'));
    expect(reopened.list()).toMatchObject([
      { eventId: 'inj-1', serial: 'SERI1', outcome: 'failed', country: '' },
    ]);
    expect(reopened.list()).toHaveLength(1);
    reopened.close();
  });

  test('tahap berikutnya memperbarui catatan yang sama, bukan baris baru', () => {
    const { events, journal } = setup();
    journal.begin(request);
    journal.scriptStarted('inj-1');
    journal.progress(verifying);
    journal.finish(request, { ok: true, stage: 'completed', message: 'Inject selesai' });
    expect(journal.pending()).toMatchObject([{ eventId: 'inj-1', outcome: 'success' }]);
    expect(journal.pending()).toHaveLength(1);
    events.close();
  });

  test.each(['failed', 'cancelled'] as const)(
    'skrip %s sesudah baris pertama tetap tercatat, satu catatan dengan hasilnya',
    (stage) => {
      const { events, journal } = setup();
      journal.begin(request);
      journal.scriptStarted('inj-1');
      journal.finish(request, { ok: false, stage, message: 'x' });
      expect(journal.pending()).toMatchObject([{ eventId: 'inj-1', outcome: stage, message: 'x' }]);
      expect(journal.pending()).toHaveLength(1);
      events.close();
    },
  );

  test.each([
    ['mati di tengah skrip', () => undefined, undefined],
    ['skrip gagal di tengah', (j: Journal) => fail(j), undefined],
    ['mati di tahap verifikasi', (j: Journal) => j.progress(verifying), true],
    [
      'mati di tahap verifikasi tanpa bacaan',
      (j: Journal) => j.progress({ id: 'inj-1', stage: 'verifying', message: 'x' }),
      true,
    ],
    [
      'skrip selesai',
      (j: Journal) => j.finish(request, { ok: true, stage: 'completed', message: 'x' }),
      true,
    ],
  ] as const)('penanda skrip selesai: %s', (_name, after, done) => {
    const { events, journal } = setup();
    journal.begin(request);
    journal.scriptStarted('inj-1');
    after(journal);
    expect(journal.pending()).toHaveLength(1);
    expect(journal.pending()[0]?.scriptDone).toBe(done);
    events.close();
  });

  test('penanda skrip selesai tidak terbawa ke inject berikutnya', () => {
    const { events, journal } = setup();
    journal.begin(request);
    journal.progress(verifying);
    journal.finish(request, { ok: true, stage: 'completed', message: 'x' });
    journal.ack(['inj-1']);
    journal.begin(request);
    journal.scriptStarted('inj-1');
    expect(journal.pending()[0]?.scriptDone).toBeUndefined();
    events.close();
  });

  test('baris pertama ditolak perangkat: catatan sementara dibuang dan hasil gagal tidak dicatat', () => {
    const { events, journal } = setup();
    journal.begin(request);
    journal.scriptStarted('inj-1');
    journal.scriptRefused('inj-lain');
    expect(journal.pending()).toHaveLength(1);
    journal.scriptRefused('inj-1');
    fail(journal);
    expect(journal.pending()).toEqual([]);
    events.close();
  });

  test('gagal menyimpan tidak menggagalkan inject', () => {
    const journal = createInjectJournal({
      events: {
        add: () => {
          throw new Error('disk penuh');
        },
        list: () => [],
        ack: () => undefined,
      },
      emitActive: () => undefined,
    });
    journal.begin(request);
    expect(() => journal.progress(verifying)).not.toThrow();
  });
});
