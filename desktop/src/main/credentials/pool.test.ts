import { createMultiEngine, type MultiStartConfig } from '@countrylock/multi/engine';
import { createFakePorts } from '@countrylock/multi/fakes';
import { describe, expect, test } from 'vitest';
import { createCredentialPool } from './pool';

const MIN = 60_000;
const BASE = { username: 'ubnt', password: 'ubnt' };

function setup() {
  const clock = { now: 1_700_000_000_000 };
  const changes: Array<{ count: number }> = [];
  const pool = createCredentialPool({
    now: () => clock.now,
    onChange: (s) => changes.push(s),
  });
  return { clock, changes, pool };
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

  test('pool.update/pool.remove nyata: ditolak HANYA untuk id yang ditandai holdSingleAttempt, id LAIN bebas (butir 71: per-id, bukan lagi deps.busy() kasar)', () => {
    const { clock, changes, pool } = setup();
    pool.store.add({ username: 'a', password: 'Lama1' }, clock.now); // id 1
    pool.store.add({ username: 'b', password: 'Lama2' }, clock.now); // id 2
    changes.length = 0;
    pool.holdSingleAttempt(1);
    // id 1 ditandai: ditolak ubah/hapus.
    expect(pool.update(1, { username: 'x', password: 'y' })).toBe(false);
    expect(pool.remove(1)).toBe(false);
    // id 2 BUKAN yang ditandai: tetap bebas walau SATU percobaan Tunggal sedang berjalan (beda dari `deps.busy()`
    // lama yang menolak SEMUA id selama ADA percobaan apa pun).
    expect(pool.update(2, { username: 'b2', password: 'Baru2' })).toBe(true);
    expect(pool.list()).toEqual([
      { id: 1, username: 'a', password: 'Lama1' },
      { id: 2, username: 'b2', password: 'Baru2' },
    ]);
    expect(changes).toEqual([{ count: 2 }]); // jumlah tak berubah (update) tapi tetap terpancar.
    pool.releaseSingleAttempt();
    // Dilepas: id 1 bebas lagi.
    expect(pool.update(1, { username: 'a2', password: 'Baru1' })).toBe(true);
    expect(pool.remove(1)).toBe(true);
    expect(pool.remove(99)).toBe(false);
    expect(pool.update(99, { username: 'x', password: 'y' })).toBe(false);
  });

  test('held PER-ID ditangkap dari store.count/store.prune (butir 71: cara mesin Multi sendiri memberi tahu id yang dipegangnya, TANPA pool menghitung ulang atau menyentuh engine.ts)', () => {
    const { clock, pool } = setup();
    pool.store.add({ username: 'a', password: 'x' }, clock.now); // id 1
    pool.store.add({ username: 'b', password: 'y' }, clock.now); // id 2
    // Simulasi persis panggilan `engine.ts` baris `store.count({ held: heldIds(), now })` di dalam `snapshot()`:
    // hanya id 1 yang "dipegang" mesin Multi saat ini.
    pool.store.count({ held: new Set([1]), now: clock.now });
    expect(pool.update(1, { username: 'a2', password: 'z' })).toBe(false);
    expect(pool.update(2, { username: 'b2', password: 'z' })).toBe(true);
    // Simulasi panggilan `store.prune(heldIds(), now)` milik penyapu berkala mesin Multi (tiap 60 dtk, bahkan saat
    // tak ada batch): giliran id 2 yang dipegang, id 1 lepas.
    pool.store.prune(new Set([2]), clock.now);
    expect(pool.update(1, { username: 'a3', password: 'z' })).toBe(true);
    expect(pool.update(2, { username: 'b3', password: 'z' })).toBe(false);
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

  test('dipakai bersama engine Multi NYATA (butir 71): id kredensial yang DIPEGANG perangkat yang sedang diproses ditolak ubah, id LAIN di kolam (termasuk yang belum pernah dicoba) tetap bebas walau batch Multi sedang berjalan', async () => {
    const MAC1 = 'AA:AA:AA:AA:AA:01';
    const IP1 = '10.0.0.2';
    const BASE_PW = 'SENTINEL-BASE-PASSWORD';
    const Q1_PW = 'SENTINEL-QUEUE-ONE';
    const { pool } = setup();
    const fake = createFakePorts();
    const engine = createMultiEngine({ ...fake.ports, credentialStore: pool.store });
    fake.state.leases = [{ ip: IP1, mac: MAC1 }];
    // Bawaan (id 0) ditolak, kredensial antrean (akan jadi id 1) diterima: persis pola tes engine
    // "(d) kredensial ke-2 diterima" di `countrylock/src/multi/engine.test.ts`.
    fake.state.info = (ip, cred) =>
      cred.password === Q1_PW
        ? { ok: true, model: 'LiteBeam', serial: `SN${ip}`, country: 'ID' }
        : { ok: false, error: 'PERMISSION_DENIED' };
    engine.addCredential({ username: 'admin', password: Q1_PW }); // id 1, lewat engine (mewakili kolam)
    // id 2: ditambahkan LANGSUNG ke kolam (mis. lewat jalur Tunggal), TIDAK PERNAH disentuh perangkat Multi mana pun.
    pool.store.add({ username: 'lain', password: 'SandiLain2' }, fake.time);
    engine.start({
      parallel: true,
      firmwareCode: 'XW',
      concurrency: 4,
      excludeIp: '',
      autoInject: false,
      target: {
        itemId: 'item-1',
        itemLabel: 'NanoStation',
        buId: 'bu-1',
        buLabel: 'BU',
        locationId: 'loc-1',
        locationLabel: 'Lokasi',
      },
      base: { username: 'ubnt', password: BASE_PW },
    } satisfies MultiStartConfig);
    await fake.advance(1000);
    const device = engine.snapshot().devices.find((d) => d.mac === MAC1);
    expect(device).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
    // Perangkat sudah memegang id 1 (`credentialHeld`, internal engine) — `engine.snapshot()` di atas sudah memanggil
    // `store.count({held: heldIds()})`, jadi kolam SUDAH menangkapnya tanpa panggilan tambahan.
    expect(pool.update(1, { username: 'admin', password: 'tidakBolehGantiSekarang' })).toBe(false);
    // id 2 BUKAN yang dipegang perangkat mana pun: tetap bebas diubah walau batch Multi SEDANG berjalan — ini bukti
    // "held" kini per-id, bukan lagi "SEMUA id selama ADA batch Multi apa pun" (bug lama `isActive()`).
    expect(pool.update(2, { username: 'lain', password: 'BolehGanti2' })).toBe(true);
    await engine.stop();
  });

  test('addScan, report, dan nextAlternative diteruskan; notify(true) terpancar saat keadaan berubah', () => {
    const { changes, pool } = setup();
    const res = pool.addScan({
      username: 'admin',
      password: 'A0',
      seen: [],
      charset: 'upper',
      source: 'ocr-computer',
    });
    expect(res).toEqual({ outcome: 'added', id: 1 });
    expect(changes).toEqual([{ count: 1 }]);
    expect(pool.count()).toBe(1);
    expect(pool.list()).toEqual([
      {
        id: 1,
        username: 'admin',
        password: 'A0',
        source: 'ocr-computer',
        state: 'waiting',
        altTotal: 1,
      },
    ]);

    changes.length = 0;
    expect(pool.report(1, 'A0', 'trying')).toBe(true);
    expect(changes).toEqual([{ count: 1 }]);
    expect(pool.list()[0]?.state).toBe('trying');

    changes.length = 0;
    // Mengganti password saat sukses tetap diizinkan walau id sedang dipegang.
    pool.holdSingleAttempt(1);
    expect(pool.report(1, 'AO', 'success', 'SN123')).toBe(true);
    pool.releaseSingleAttempt();
    expect(changes).toEqual([{ count: 1 }]);
    expect(pool.list()).toEqual([
      {
        id: 1,
        username: 'admin',
        password: 'AO',
        source: 'ocr-computer',
        state: 'success',
        serial: 'SN123',
        original: 'A0',
      },
    ]);
    expect(pool.nextAlternative(new Set())).toBeNull();
  });

  test('addScan already-rejected tidak memancarkan onChange; exists dengan alt baru memancarkan onChange', () => {
    const { changes, pool } = setup();
    const { id } = pool.addScan({
      username: 'admin',
      password: 'A0',
      seen: [],
      charset: 'upper',
      source: 'ocr-computer',
    });
    expect(pool.report(id, 'A0', 'rejected')).toBe(true);
    expect(pool.report(id, 'AO', 'rejected')).toBe(true);
    changes.length = 0;
    expect(
      pool.addScan({
        username: 'admin',
        password: 'A0',
        seen: [],
        charset: 'upper',
        source: 'ocr-computer',
      }),
    ).toEqual({ outcome: 'already-rejected', id });
    expect(changes).toEqual([]);

    const res2 = pool.addScan({
      username: 'user',
      password: 'B01',
      seen: [],
      charset: 'upper',
      source: 'ocr-computer',
    });
    changes.length = 0;
    // Bacaan sama persis: tidak memancarkan onChange berulang.
    expect(
      pool.addScan({
        username: 'user',
        password: 'B01',
        seen: [],
        charset: 'upper',
        source: 'ocr-computer',
      }),
    ).toEqual({ outcome: 'exists', id: res2.id });
    expect(changes).toEqual([]);
    // Bacaan berbeda huruf mirip: masuk alternatives[0], memancarkan onChange.
    expect(
      pool.addScan({
        username: 'user',
        password: 'BOI',
        seen: [],
        charset: 'upper',
        source: 'ocr-computer',
      }),
    ).toEqual({ outcome: 'exists', id: res2.id });
    expect(changes).toEqual([{ count: 2 }]);
    expect(pool.nextAlternative(new Set(['admin\u0000AO']))).toMatchObject({
      id: res2.id,
      password: 'BOI',
      index: 1,
    });
  });
});

test('list memuat password yang sudah ditolak', () => {
  const pool = createCredentialPool({ now: () => 1 });
  const { id } = pool.addScan({
    username: 'op',
    password: 'A0B',
    seen: [],
    charset: 'upper',
    source: 'ocr-phone',
  });
  expect(pool.list()[0]?.rejected).toBeUndefined();
  pool.report(id, 'AOB', 'rejected');
  expect(pool.list()[0]?.rejected).toEqual(['AOB']);
});
