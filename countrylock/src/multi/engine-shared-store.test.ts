// Mesin Multi dengan kolam kredensial yang disuntik (`ports.credentialStore`): kolam dibagi dengan jalur lain (mode Tunggal
// di proses utama, spek ruang kerja 2026-12-07 §5.10). Perilaku mesin sendiri dijaga tes mesin lain yang tak diubah.

import { describe, expect, test } from 'bun:test';
import { createCredentialStore } from '../credentials/pool';
import { createMultiEngine, type MultiStartConfig } from './engine';
import { createFakePorts, serialOfIp } from './fakes';

const MAC1 = 'AA:AA:AA:AA:AA:01';
const IP1 = '10.0.0.2';
const BASE = { username: 'ubnt', password: 'SENTINEL-BASE-PASSWORD' };
const Q1 = { username: 'admin', password: 'SENTINEL-QUEUE-ONE' };
const MIN = 60_000;

const cfg: MultiStartConfig = {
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
  base: BASE,
};

function setup() {
  const f = createFakePorts();
  const store = createCredentialStore(() => f.time);
  const engine = createMultiEngine({ ...f.ports, credentialStore: store });
  return { f, store, engine };
}

describe('kolam kredensial yang disuntik', () => {
  test('addCredential engine menulis ke kolam bersama dan mencerminkan jumlahnya di snapshot', () => {
    const { store, engine } = setup();
    engine.addCredential(Q1);
    expect(store.entries().map((e) => e.password)).toEqual([Q1.password]);
    expect(engine.snapshot().credentialCount).toBe(1);
    // Pasangan yang sama memakai entri yang sama.
    engine.addCredential(Q1);
    expect(store.entries()).toHaveLength(1);
    engine.dispose();
  });

  test('entri yang ditambah di luar engine (jalur Tunggal) terhitung dan dicoba perangkat', async () => {
    const { f, store, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.info = (ip, cred) =>
      cred.password === Q1.password
        ? { ok: true, model: 'NanoStation', serial: serialOfIp(ip), country: 'ID' }
        : { ok: false, error: 'PERMISSION_DENIED' };
    store.add(Q1, f.time);
    expect(engine.snapshot().credentialCount).toBe(1);
    engine.start(cfg);
    await f.advance(2 * MIN);
    const device = engine.snapshot().devices.find((d) => d.mac === MAC1);
    expect(device).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
    await engine.stop();
    engine.dispose();
  });

  test('kedaluwarsa disapu engine dari kolam yang sama', async () => {
    const { f, store, engine } = setup();
    engine.addCredential(Q1);
    await f.advance(31 * MIN);
    expect(store.entries()).toHaveLength(0);
    expect(engine.snapshot().credentialCount).toBe(0);
  });

  test('dispose menyisakan hanya entri yang masih dipakai sesi terbuka (tanpa sesi: kolam kosong)', () => {
    const { store, engine } = setup();
    engine.addCredential(Q1);
    engine.dispose();
    expect(store.entries()).toHaveLength(0);
  });
});
