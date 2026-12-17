// Serial pair (tahap P1, tugas 4): pencarian dan tampilan unit dengan dua nomor di sisi baca server.
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const W = SERIAL_USERS.writer;
const call = async (id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, W, id, input)) as CallOut;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-14T03:00:00.000Z'));
  await seedSerialWorld(env);
  await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
  await seedSerial(env, { id: 'sn-p', serial: 'PR1', serial2: 'XR2', itemId: 'i-a1' });
  await seedSerial(env, { id: 'sn-q', serial: 'QQ1', itemId: 'i-a2' });
});

describe('serials.list', () => {
  test('tempelan serial mencocokkan nomor ke-2 dan DTO memuat serial2', async () => {
    const out = await call('serials.list', { serials: 'XR2' });
    expect(out.ok).toBe(true);
    expect(out.data.items.map((item: Json) => item.id)).toEqual(['sn-p']);
    expect(out.data.items[0].serial).toBe('PR1');
    expect(out.data.items[0].serial2).toBe('XR2');
  });

  test('awalan nomor ke-2 menemukan unit; nomor tunggal tanpa serial2', async () => {
    const out = await call('serials.list', { query: 'XR' });
    expect(out.data.items.map((item: Json) => item.id)).toEqual(['sn-p']);
    const single = await call('serials.list', { query: 'QQ' });
    expect(single.data.items[0].serial2).toBeUndefined();
  });

  test('dua nomor satu unit dalam satu tempelan = satu baris, bukan dua', async () => {
    const out = await call('serials.list', { serials: 'PR1\nXR2' });
    expect(out.data.items).toHaveLength(1);
  });
});

describe('serials.lookup dan lookupMany', () => {
  test('lookup lewat nomor ke-2 menemukan unit yang sama', async () => {
    const out = await call('serials.lookup', { serial: 'XR2' });
    expect(out.ok).toBe(true);
    expect(out.data.matches).toHaveLength(1);
    expect(out.data.matches[0].id).toBe('sn-p');
  });

  test('lookupMany memetakan kedua nomor ke satu unit dan mengembalikan serials', async () => {
    const out = await call('serials.lookupMany', { serials: ['PR1', 'XR2', 'QQ1'] });
    expect(out.ok).toBe(true);
    const found = out.data.found as Json[];
    expect(found).toHaveLength(2);
    const pair = found.find((entry) => entry.id === 'sn-p');
    expect(pair.serials).toEqual(['PR1', 'XR2']);
    const single = found.find((entry) => entry.id === 'sn-q');
    expect(single.serials).toBeUndefined();
  });

  test('lookupMany dengan hanya nomor ke-2 tetap menemukan unit', async () => {
    const out = await call('serials.lookupMany', { serials: ['XR2'] });
    expect(out.data.found).toHaveLength(1);
    expect(out.data.found[0].id).toBe('sn-p');
    expect(out.data.found[0].serials).toEqual(['PR1', 'XR2']);
  });

  test('unit di BU yang tak terbaca tidak membocorkan nomor pasangannya', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-b'").run();
    await seedSerial(env, {
      id: 'sn-x',
      serial: 'BX1',
      serial2: 'BY2',
      buId: 'bu-b',
      itemId: 'i-b',
    });
    // Pencatat hanya berhak di BU A: mengirim nomor ke-2 tak boleh mengembalikan nomor ke-1.
    const second = await call('serials.lookupMany', { serials: ['BY2'] });
    expect(second.data.found).toHaveLength(1);
    expect(second.data.found[0].serial).toBe('BY2');
    expect(second.data.found[0].serials).toBeUndefined();
    // Mengirim kedua nomor = keduanya sudah diketahui pengguna, jadi boleh dikembalikan.
    const both = await call('serials.lookupMany', { serials: ['BX1', 'BY2'] });
    expect(both.data.found[0].serials).toEqual(['BX1', 'BY2']);
    // Pengguna yang berhak di BU B tetap menerima kedua nomor.
    const open = (await restCall(env, SERIAL_USERS.both, 'serials.lookupMany', {
      serials: ['BY2'],
    })) as CallOut;
    expect(open.data.found[0].serials).toEqual(['BX1', 'BY2']);
  });
});

describe('daftar Laporan', () => {
  test('baris laporan memuat serial2 dan dapat dicari lewat nomor ke-2', async () => {
    const reported = await call('serials.reportNew', {
      serial: 'LP1',
      serial2: 'LP2',
      itemId: 'i-a1',
      buId: 'bu-a',
      locationId: 'loc-sby',
      message: 'rusak',
      occurredOn: '2026-11-01',
    });
    expect(reported.ok).toBe(true);
    const out = await call('serialCases.list', { query: 'LP2' });
    expect(out.ok).toBe(true);
    expect(out.data.items).toHaveLength(1);
    expect(out.data.items[0].serial).toBe('LP1');
    expect(out.data.items[0].serial2).toBe('LP2');
  });
});
