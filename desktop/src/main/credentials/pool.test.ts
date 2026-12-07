import { createMultiEngine } from '@countrylock/multi/engine';
import { createFakePorts } from '@countrylock/multi/fakes';
import { describe, expect, test } from 'vitest';
import { createCredentialPool } from './pool';

const MIN = 60_000;
const BASE = { username: 'ubnt', password: 'ubnt' };

function setup() {
  const clock = { now: 1_700_000_000_000 };
  const changes: Array<{ count: number }> = [];
  const busy = { value: false };
  const pool = createCredentialPool({
    now: () => clock.now,
    onChange: (s) => changes.push(s),
    busy: () => busy.value,
  });
  return { clock, changes, busy, pool };
}

describe('createCredentialPool', () => {
  test('candidates: bawaan (id 0) lebih dulu, lalu antrean urut; tanpa bawaan hanya antrean', () => {
    const { clock, pool } = setup();
    pool.store.add({ username: 'a', password: 'x' }, clock.now);
    pool.store.add({ username: 'b', password: 'y' }, clock.now);
    expect(pool.candidates(BASE).map((c) => [c.id, c.username])).toEqual([
      [0, 'ubnt'],
      [1, 'a'],
      [2, 'b'],
    ]);
    expect(pool.candidates(null).map((c) => c.id)).toEqual([1, 2]);
  });

  test('entri kedaluwarsa tidak dicoba dan tidak dihitung; touch memperpanjang; id 0 diabaikan', () => {
    const { clock, pool } = setup();
    pool.store.add({ username: 'a', password: 'x' }, clock.now);
    clock.now += 20 * MIN;
    pool.touch(1);
    pool.touch(0);
    clock.now += 20 * MIN;
    expect(pool.candidates(null)).toHaveLength(1);
    expect(pool.count()).toBe(1);
    clock.now += 11 * MIN;
    expect(pool.candidates(null)).toEqual([]);
    expect(pool.count()).toBe(0);
  });

  test('onChange memancarkan jumlah baru saja, hanya saat berubah, tanpa sandi atau id', () => {
    const { clock, changes, pool } = setup();
    pool.store.add({ username: 'a', password: 'RahasiaX999' }, clock.now);
    pool.store.add({ username: 'a', password: 'RahasiaX999' }, clock.now); // pasangan sama: jumlah tetap
    pool.store.add({ username: 'b', password: 'RahasiaY999' }, clock.now);
    pool.touch(1);
    expect(changes).toEqual([{ count: 1 }, { count: 2 }]);
    expect(JSON.stringify(changes)).not.toContain('Rahasia');
    pool.store.clear();
    expect(changes.at(-1)).toEqual({ count: 0 });
  });

  test('store.update memancarkan onChange walau jumlah tak berubah (Task 15); store.remove memancarkan saat berhasil', () => {
    const { clock, changes, pool } = setup();
    pool.store.add({ username: 'a', password: 'x' }, clock.now); // id 1
    changes.length = 0;
    // Ubah tidak menambah/mengurangi entri: count tetap 1, tapi onChange TETAP terpancar (renderer perlu memuat
    // ulang daftar). Bug lama: notify() hanya terpancar bila count berubah, jadi update senyap.
    expect(pool.store.update(1, { username: 'a2', password: 'y2' }, clock.now)).toBe(true);
    expect(changes).toEqual([{ count: 1 }]);
    expect(pool.store.entries()).toEqual([
      { id: 1, username: 'a2', password: 'y2', usedAt: clock.now },
    ]);
    changes.length = 0;
    expect(pool.store.remove(1)).toBe(true);
    expect(changes).toEqual([{ count: 0 }]);
    changes.length = 0;
    // id tak ada atau dipegang: false, tanpa onChange.
    expect(pool.store.update(99, { username: 'b', password: 'y' }, clock.now)).toBe(false);
    expect(pool.store.remove(99)).toBe(false);
    expect(changes).toEqual([]);
  });

  test('pool.list: {id, username, password} apa adanya, TTL disaring sama seperti count (Task 15)', () => {
    const { clock, pool } = setup();
    pool.store.add({ username: 'a', password: 'X1' }, clock.now); // id 1
    clock.now += 31 * MIN;
    pool.store.add({ username: 'b', password: 'X2' }, clock.now); // id 2 (segar)
    // id 1 sudah lewat TTL sejak terakhir dipakai: tak ikut list, sama seperti count/candidates.
    expect(pool.list()).toEqual([{ id: 2, username: 'b', password: 'X2' }]);
    expect(pool.count()).toBe(1);
  });

  test('pool.update/pool.remove nyata: ditolak selama deps.busy() true (judgment call Task 15, pakai yang diinjeksikan via deps, bukan logika di index.ts/ipc.test.ts)', () => {
    const { clock, changes, busy, pool } = setup();
    pool.store.add({ username: 'a', password: 'Lama1' }, clock.now); // id 1
    changes.length = 0;
    busy.value = true;
    expect(pool.update(1, { username: 'x', password: 'y' })).toBe(false);
    expect(pool.remove(1)).toBe(false);
    expect(pool.list()).toEqual([{ id: 1, username: 'a', password: 'Lama1' }]);
    expect(changes).toEqual([]);
    busy.value = false;
    expect(pool.update(1, { username: 'a2', password: 'Baru1' })).toBe(true);
    expect(pool.list()).toEqual([{ id: 1, username: 'a2', password: 'Baru1' }]);
    expect(changes).toEqual([{ count: 1 }]); // jumlah tak berubah tapi tetap terpancar.
    expect(pool.remove(1)).toBe(true);
    expect(pool.list()).toEqual([]);
    expect(pool.remove(99)).toBe(false);
    expect(pool.update(99, { username: 'x', password: 'y' })).toBe(false);
  });

  test('dipakai bersama engine Multi: tambah lewat engine terlihat di kolam dan jumlahnya terpancar; tambah lewat kolam terlihat di engine', async () => {
    const { changes, pool } = setup();
    const fake = createFakePorts();
    const engine = createMultiEngine({ ...fake.ports, credentialStore: pool.store });
    engine.addCredential({ username: 'admin', password: 'SandiEngine1' });
    expect(pool.count()).toBe(1);
    expect(pool.candidates(null)[0]?.password).toBe('SandiEngine1');
    expect(changes.at(-1)).toEqual({ count: 1 });
    pool.store.add({ username: 'admin', password: 'SandiTunggal1' }, fake.time);
    expect(engine.snapshot().credentialCount).toBe(2);
    engine.dispose();
  });
});
