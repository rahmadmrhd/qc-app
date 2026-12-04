// Masa berlaku kredensial tambahan di engine Multi (spek 2026-11-19, keputusan pemilik 2026-12-04). Lompatan puluhan
// menit dengan perangkat di daftar memakai `leaseDelay` dan `pingDelay` palsu agar putaran loop sedikit.

import { describe, expect, test } from 'bun:test';
import { createMultiEngine, type MultiStartConfig } from './engine';
import { createFakePorts, type FakeInfo, serialOfIp } from './fakes';
import type { Credential } from './types';

const MAC1 = 'AA:AA:AA:AA:AA:01';
const IP1 = '10.0.0.2';

const BASE_PW = 'SENTINEL-BASE-PASSWORD';
const Q1_PW = 'SENTINEL-QUEUE-ONE';
const Q2_PW = 'SENTINEL-QUEUE-TWO';
const BASE: Credential = { username: 'ubnt', password: BASE_PW };
const Q1: Credential = { username: 'admin', password: Q1_PW };
const Q2: Credential = { username: 'admin', password: Q2_PW };

const MIN = 60_000;
/** Batas waktu tes yang melompat puluhan menit (tiap putaran jam palsu menunggu timer nyata). */
const LONG = 60_000;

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

type Fake = ReturnType<typeof createFakePorts>;

function setup() {
  const f = createFakePorts();
  const engine = createMultiEngine(f.ports);
  return { f, engine };
}

const device = (engine: ReturnType<typeof createMultiEngine>) =>
  engine.snapshot().devices.find((d) => d.mac === MAC1);

const found = (ip: string): FakeInfo => ({
  ok: true,
  model: 'NanoStation',
  serial: serialOfIp(ip),
  country: 'ID',
});
const denied: FakeInfo = { ok: false, error: 'PERMISSION_DENIED' };
const unavailable: FakeInfo = { ok: false, error: 'UNAVAILABLE' };

/** Perangkat hanya menerima sandi `password`. */
function accepts(f: Fake, password: string): void {
  f.state.info = (ip, cred) => (cred.password === password ? found(ip) : denied);
}

const passwords = (f: Fake, from = 0) => f.calls.readInfo.slice(from).map((c) => c.cred.password);

/** Satu perangkat, putaran pindai dan loop perangkat diperlambat. */
function slowDevice(f: Fake): void {
  f.state.leases = [{ ip: IP1, mac: MAC1 }];
  f.state.leaseDelay = 20_000;
  f.state.pingDelay = 60_000;
}

describe('masa berlaku kredensial tambahan', () => {
  test('entri tak terpakai hilang sesudah 30 menit, juga tanpa batch', async () => {
    const { f, engine } = setup();
    engine.addCredential(Q1);
    await f.advance(29 * MIN);
    expect(engine.snapshot().credentialCount).toBe(1);
    await f.advance(2 * MIN);
    expect(engine.snapshot().credentialCount).toBe(0);
    // Antrean kosong: loop pembersihan berhenti sendiri.
    expect(f.pendingSleeps).toBe(0);
  });

  test('pembersihan memancarkan snapshot', async () => {
    const { f, engine } = setup();
    const counts: number[] = [];
    engine.onChange((s) => counts.push(s.credentialCount));
    engine.addCredential(Q1);
    await f.advance(31 * MIN);
    expect(counts).toEqual([1, 0]);
  });

  test('menambah pasangan yang sama memperpanjang', async () => {
    const { f, engine } = setup();
    engine.addCredential(Q1);
    await f.advance(20 * MIN);
    engine.addCredential(Q1);
    await f.advance(20 * MIN);
    expect(engine.snapshot().credentialCount).toBe(1);
    engine.dispose();
  });

  test('dispose membatalkan loop pembersihan dan mengosongkan antrean', async () => {
    const { f, engine } = setup();
    engine.addCredential(Q1);
    await engine.stop();
    // Loop pembersihan sengaja hidup melewati `stop()`.
    await f.advance(0);
    expect(f.pendingSleeps).toBe(1);
    engine.dispose();
    await f.advance(0);
    expect(f.pendingSleeps).toBe(0);
    expect(engine.snapshot().credentialCount).toBe(0);
  });

  test(
    'perangkat ready lebih dari 30 menit tetap di-inject dengan entrinya',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(45 * MIN);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
      expect(engine.snapshot().credentialCount).toBe(1);
      engine.injectDevice(MAC1);
      await f.advance(MIN);
      expect(f.calls.inject[0]?.cred).toEqual(Q1);
      f.finishInject(IP1);
      await f.advance(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  /** `ready` dengan Q1 lebih dari 30 menit, lalu hilang dari lease sampai recordnya dibuang. */
  async function rebooting() {
    const { f, engine } = setup();
    slowDevice(f);
    accepts(f, Q1_PW);
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(35 * MIN);
    expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
    f.state.leases = [];
    await f.advance(3 * MIN);
    expect(device(engine)).toBeUndefined();
    return { f, engine };
  }

  test(
    'reboot lebih dari 60 dtk, kembali dalam 30 menit: masuk lagi',
    async () => {
      const { f, engine } = await rebooting();
      await f.advance(25 * MIN);
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      await f.advance(3 * MIN);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'kembali sesudah 30 menit: password lama tak dicoba',
    async () => {
      const { f, engine } = await rebooting();
      await f.advance(31 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      const before = f.calls.readInfo.length;
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      await f.advance(3 * MIN);
      expect(device(engine)?.credentialsExhausted).toBe(true);
      expect(passwords(f, before)).toEqual([BASE_PW]);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'membuang entri lama tidak menggeser yang baru',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      accepts(f, Q2_PW);
      engine.addCredential(Q1);
      await f.advance(25 * MIN);
      engine.addCredential(Q2);
      engine.start(cfg);
      await f.advance(10 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #2' });
      engine.injectDevice(MAC1);
      await f.advance(MIN);
      expect(f.calls.inject[0]?.cred).toEqual(Q2);
      f.finishInject(IP1);
      await f.advance(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test('start membuang yang basi sebelum membaca perangkat', async () => {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.info = () => denied;
    engine.addCredential(Q1);
    await f.settle();
    // Jam maju tanpa membangunkan loop pembersihan (PC tidur).
    f.jump(31 * MIN);
    engine.start(cfg);
    await f.advance(0);
    expect(passwords(f)).toEqual([BASE_PW]);
    expect(engine.snapshot().credentialCount).toBe(0);
    await engine.stop();
    engine.dispose();
  });

  test(
    'entri yang sedang dipakai membaca info tidak dibuang',
    async () => {
      const { f, engine } = setup();
      engine.addCredential(Q1);
      await f.advance(28 * MIN);
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      f.state.infoDelay = 90_000;
      accepts(f, Q1_PW);
      engine.start(cfg);
      // Pembacaan bawaan 90 dtk, lalu Q1 (90 dtk) yang melewati menit ke-30.
      await f.advance(150_000);
      expect(passwords(f)).toEqual([BASE_PW, Q1_PW]);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(40_000);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
      expect(engine.snapshot().credentialCount).toBe(1);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'info tak lengkap tetap dihitung berhasil masuk: entrinya dipegang',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      f.state.info = (_ip, cred) =>
        cred.password === Q1_PW ? { ok: true, model: 'NS', serial: '', country: 'ID' } : denied;
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(45 * MIN);
      expect(device(engine)).toMatchObject({
        status: 'waiting',
        message: 'Info perangkat tidak lengkap',
        credentialSource: 'Antrian #1',
      });
      expect(engine.snapshot().credentialCount).toBe(1);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'entri yang ditunjuk saat menelusuri sudah dibuang: maju ke ID berikutnya, bukan dari awal',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      // Q1 tak pernah berhasil (tak terbaca, bukan ditolak), jadi tidak dipegang siapa pun.
      f.state.info = (ip, cred) => {
        if (cred.password === Q2_PW) return found(ip);
        return cred.password === Q1_PW ? unavailable : denied;
      };
      engine.addCredential(Q1);
      await f.advance(20 * MIN);
      engine.addCredential(Q2);
      engine.start(cfg);
      await f.advance(5 * MIN);
      expect(device(engine)).toMatchObject({
        message: 'Info perangkat tidak terbaca',
        credentialSource: 'Antrian #1',
      });
      await f.advance(10 * MIN);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #2' });
      expect(engine.snapshot().credentialCount).toBe(1);
      expect(passwords(f).filter((p) => p === BASE_PW)).toHaveLength(1);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'entri yang terus dipakai membaca info disegarkan: 30 menit baru berjalan sesudahnya',
    async () => {
      const { f, engine } = setup();
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      f.state.pingDelay = 1000;
      f.state.infoDelay = 30_000;
      f.state.info = (_ip, cred) => (cred.password === Q1_PW ? unavailable : denied);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(33 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      f.state.leases = [];
      await f.advance(3 * MIN);
      expect(device(engine)).toBeUndefined();
      await f.advance(25 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(6 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'stop: 30 menit dihitung dari saat pegangan lepas, juga bila lease lama tak terbaca',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(3 * MIN);
      expect(device(engine)?.status).toBe('ready');
      f.state.leases = null;
      await f.advance(40 * MIN);
      await engine.stop();
      await f.advance(29 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(2 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
    },
    LONG,
  );

  test(
    'penolakan izin melepas pegangan: 30 menit dihitung dari penolakan itu',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(3 * MIN);
      f.state.leases = null;
      await f.advance(40 * MIN);
      // Sandi perangkat berubah; ping sempat gagal sehingga info dibaca ulang.
      f.state.info = () => denied;
      f.state.ping = () => false;
      await f.advance(3 * MIN);
      f.state.ping = () => true;
      await f.advance(3 * MIN);
      expect(device(engine)?.credentialsExhausted).toBe(true);
      await f.advance(20 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(15 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
    },
    LONG,
  );

  test(
    'kredensial yang pernah kedaluwarsa dan ditambah lagi mendapat ID baru dan dicoba lagi',
    async () => {
      const { f, engine } = setup();
      engine.addCredential(Q1);
      await f.advance(31 * MIN);
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      f.state.info = () => denied;
      engine.start(cfg);
      await f.advance(2000);
      expect(device(engine)?.credentialsExhausted).toBe(true);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      await f.advance(3000);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #2' });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );
});
