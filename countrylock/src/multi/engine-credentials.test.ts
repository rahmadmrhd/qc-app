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
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      f.state.info = (ip, cred) => (cred.password === Q2_PW ? found(ip) : denied);
      engine.start(cfg);
      await f.advance(2000);
      // Q1 menjadi tujuan perangkat selagi ia tak menjawab ping, lalu habis masa berlaku sebelum sempat dibaca.
      f.state.ping = () => false;
      engine.addCredential(Q1);
      await f.advance(2000);
      f.jump(20 * MIN);
      engine.addCredential(Q2);
      f.jump(11 * MIN);
      f.state.ping = () => true;
      await f.advance(5000);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #2' });
      expect(engine.snapshot().credentialCount).toBe(1);
      expect(passwords(f)).toEqual([BASE_PW, Q2_PW]);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  /** Perangkat muncul pada menit ke-`at` sesudah Q1 ditambah; Q1 selalu tak terbaca (bukan ditolak). */
  async function unreadable(at: number) {
    const { f, engine } = setup();
    engine.addCredential(Q1);
    await f.advance(at * MIN);
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.info = (_ip, cred) => (cred.password === Q1_PW ? unavailable : denied);
    engine.start(cfg);
    await f.advance(5 * MIN);
    return { f, engine };
  }

  test(
    'pembacaan tak terbaca berulang melewati menit ke-30: entrinya tetap ada dan berhasil begitu perangkat menjawab',
    async () => {
      // Pembacaannya seketika, jadi tak ada pindai lease yang jatuh di tengahnya: hanya penyegaran di akhir pembacaan.
      const { f, engine } = await unreadable(29);
      expect(engine.snapshot().credentialCount).toBe(1);
      expect(device(engine)).toMatchObject({
        status: 'waiting',
        message: 'Info perangkat tidak terbaca',
        credentialSource: 'Antrian #1',
        credentialsExhausted: false,
      });
      accepts(f, Q1_PW);
      await f.advance(3000);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'pembacaan yang ditolak tidak memperpanjang masa berlaku, juga bila pindai lease jatuh di tengahnya',
    async () => {
      const { f, engine } = setup();
      engine.addCredential(Q1);
      await f.advance(29 * MIN);
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      f.state.infoDelay = 10_000;
      f.state.info = () => denied;
      engine.start(cfg);
      await f.advance(30_000);
      expect(device(engine)?.credentialsExhausted).toBe(true);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'perangkat tak terbaca hilang dari daftar: entrinya habis 30 menit kemudian',
    async () => {
      const { f, engine } = await unreadable(0);
      f.state.leases = [];
      f.state.ping = () => false;
      await f.advance(3 * MIN);
      expect(device(engine)).toBeUndefined();
      // Menit ke-33 sejak ditambahkan: dihitung dari pembacaan terakhir (menit ke-5), bukan dari penambahan.
      await f.advance(25 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(4 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  /** Q1 sedang dibaca (lama 100 dtk) saat PC tidur; pembacaannya selesai sebelum pindai lease segar kembali. */
  async function wokeDuringRead() {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.infoDelay = 100_000;
    f.state.info = (_ip, cred) => (cred.password === Q1_PW ? unavailable : denied);
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(150_000);
    expect(passwords(f)).toEqual([BASE_PW, Q1_PW]);
    // Pindai pertama sesudah bangun lambat.
    f.state.leaseDelay = 300_000;
    f.jump(2 * 60 * MIN);
    return { f, engine };
  }

  test(
    'pembacaan melewati tidur, selesai sebelum pindai segar, perangkat ternyata dicabut: tak ada 30 menit baru',
    async () => {
      const { f, engine } = await wokeDuringRead();
      f.state.leases = [];
      f.state.ping = () => false;
      await f.advance(1000);
      await f.advance(320_000);
      expect(device(engine)).toBeUndefined();
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'pembacaan melewati tidur, selesai sebelum pindai segar, perangkat masih ada: entrinya tak terbuang',
    async () => {
      const { f, engine } = await wokeDuringRead();
      // Ping gagal sebentar: tak ada pembacaan ulang, dan pembersihan berjalan berkali-kali sebelum pindai segar kembali.
      f.state.ping = () => false;
      await f.advance(250_000);
      expect(engine.snapshot().credentialCount).toBe(1);
      expect(device(engine)).toMatchObject({
        message: 'Info perangkat tidak terbaca',
        credentialSource: 'Antrian #1',
      });
      f.state.leaseDelay = 0;
      await f.advance(100_000);
      expect(engine.snapshot().credentialCount).toBe(1);
      f.state.infoDelay = 0;
      f.state.ping = () => true;
      accepts(f, Q1_PW);
      await f.advance(3000);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'stop: 30 menit dihitung dari pindai lease terakhir yang melihat perangkatnya',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(40 * MIN);
      await engine.stop();
      await f.advance(29 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(2 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
    },
    LONG,
  );

  /** `ready` dengan Q1, lalu daftar lease router tak terbaca 40 menit; `pingOk` = perangkatnya tetap menjawab ping. */
  async function leaseOutage(pingOk: boolean) {
    const { f, engine } = setup();
    slowDevice(f);
    f.state.pingDelay = 20_000;
    accepts(f, Q1_PW);
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(3 * MIN);
    expect(device(engine)?.status).toBe('ready');
    f.state.leases = null;
    if (!pingOk) f.state.ping = () => false;
    await f.advance(40 * MIN);
    // Selama dipegang tetap ada.
    expect(engine.snapshot().credentialCount).toBe(1);
    return { f, engine };
  }

  test(
    'stop sesudah lease lama tak terbaca, ping tetap berhasil: 30 menit dihitung dari stop',
    async () => {
      const { f, engine } = await leaseOutage(true);
      await engine.stop();
      await f.advance(29 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(2 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
    },
    LONG,
  );

  test(
    'hitungan mulai saat stop, bukan dari ping terakhir',
    async () => {
      const { f, engine } = await leaseOutage(true);
      let pingedAt = 0;
      const ping = f.ports.ping;
      f.ports.ping = (ip) =>
        ping(ip).then((ok) => {
          pingedAt = f.time;
          return ok;
        });
      while (pingedAt === 0) await f.advance(1000);
      // Berhenti 45 dtk sesudah ping terakhir: buktinya masih baru.
      f.state.pingDelay = 50_000;
      const last = pingedAt;
      while (pingedAt === last) await f.advance(1000);
      await f.advance(45_000);
      await engine.stop();
      await f.advance(30 * MIN - 20_000);
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(40_000);
      expect(engine.snapshot().credentialCount).toBe(0);
    },
    LONG,
  );

  test(
    'stop sesudah lease lama tak terbaca dan ping juga gagal: entri tidak diperpanjang',
    async () => {
      const { engine } = await leaseOutage(false);
      await engine.stop();
      expect(engine.snapshot().credentialCount).toBe(0);
    },
    LONG,
  );

  test(
    'lease pulih sesudah lama gagal dan perangkatnya ternyata dicabut: hitungan belum habis dari sebelumnya',
    async () => {
      const { f, engine } = await leaseOutage(true);
      f.state.leases = [];
      f.state.ping = () => false;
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
    'perangkat success saat lease tak terbaca: pembacaan yang berhasil menyambung bukti',
    async () => {
      const { f, engine } = setup();
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(5000);
      engine.injectDevice(MAC1);
      await f.advance(1000);
      f.finishInject(IP1);
      await f.advance(1000);
      expect(device(engine)?.status).toBe('success');
      f.state.leases = null;
      // Satu putaran (ping lalu baca) lebih dari 60 dtk; tiap bagiannya kurang dari itu.
      f.state.pingDelay = 35_000;
      f.state.infoDelay = 30_000;
      await f.advance(40 * MIN);
      await engine.stop();
      expect(engine.snapshot().credentialCount).toBe(1);
      engine.dispose();
    },
    LONG,
  );

  test(
    'perangkat yang hilang tepat sesudah pembacaan tak terbaca: dihitung dari pembacaan itu',
    async () => {
      const { f, engine } = setup();
      engine.addCredential(Q1);
      await f.advance(29 * MIN);
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      f.state.info = (_ip, cred) => (cred.password === Q1_PW ? unavailable : denied);
      engine.start(cfg);
      await f.advance(100);
      expect(passwords(f)).toEqual([BASE_PW, Q1_PW]);
      f.state.leases = [];
      f.state.ping = () => false;
      f.state.leaseDelay = 20_000;
      await f.advance(5 * MIN);
      expect(device(engine)).toBeUndefined();
      expect(engine.snapshot().credentialCount).toBe(1);
      await engine.stop();
      engine.dispose();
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

// --- Putaran perbaikan review 2026-12-04 ------------------------------------------------------

const MAC2 = 'AA:AA:AA:AA:AA:02';
const MAC3 = 'AA:AA:AA:AA:AA:03';
const IP2 = '10.0.0.3';
const IP3 = '10.0.0.4';
const Q3_PW = 'SENTINEL-QUEUE-THREE';
const Q3: Credential = { username: 'admin', password: Q3_PW };
const HOUR = 60 * MIN;
const LAPSED = 'Masa berlaku password habis, tambahkan lagi kredensialnya';

type Engine = ReturnType<typeof createMultiEngine>;
const deviceOf = (engine: Engine, mac: string) =>
  engine.snapshot().devices.find((d) => d.mac === mac);

/** Tiap IP hanya menerima satu sandi. */
function acceptsByIp(f: Fake, byIp: Record<string, string>): void {
  f.state.info = (ip, cred) => (cred.password === byIp[ip] ? found(ip) : denied);
}

const passwordsAt = (f: Fake, ip: string, from = 0) =>
  f.calls.readInfo
    .slice(from)
    .filter((c) => c.ip === ip)
    .map((c) => c.cred.password);

/** Mencatat urutan bangunnya timer pembersihan ('sweep') dan kembalinya pindai lease ('scan'). */
function recordWakeOrder(f: Fake): string[] {
  const order: string[] = [];
  const sleep = f.ports.sleep;
  f.ports.sleep = (ms, signal) =>
    sleep(ms, signal).then(() => {
      if (ms === MIN) order.push('sweep');
    });
  const readLeases = f.ports.readLeases;
  f.ports.readLeases = async () => {
    const leases = await readLeases();
    order.push('scan');
    return leases;
  };
  return order;
}

describe('PC tidur saat batch berjalan', () => {
  for (const first of ['scan', 'sweep'] as const) {
    test(
      `bangun dengan ${first} lebih dulu: entri basi tak dicoba, yang dicabut tak diperpanjang, yang masih ada tetap`,
      async () => {
        const { f, engine } = setup();
        const order = recordWakeOrder(f);
        // A dan B sudah masuk dengan Q1 dan Q2; Q3 tak pernah dipakai.
        f.state.leases = [
          { ip: IP1, mac: MAC1 },
          { ip: IP2, mac: MAC2 },
        ];
        acceptsByIp(f, { [IP1]: Q1_PW, [IP2]: Q2_PW, [IP3]: Q3_PW });
        engine.addCredential(Q1);
        engine.addCredential(Q2);
        engine.addCredential(Q3);
        engine.start(cfg);
        await f.advance(3 * MIN + 1000);
        expect(deviceOf(engine, MAC1)?.credentialSource).toBe('Antrian #1');
        expect(deviceOf(engine, MAC2)?.credentialSource).toBe('Antrian #2');

        // Tidur 2 jam: B dicabut, C (hanya menerima Q3) dipasang.
        f.jump(2 * HOUR);
        f.state.leases = [
          { ip: IP1, mac: MAC1 },
          { ip: IP3, mac: MAC3 },
        ];
        f.state.ping = (ip) => ip !== IP2;
        // Pindai yang lambat membuat timer pembersihan (sudah lewat waktu) bangun lebih dulu.
        if (first === 'sweep') f.state.leaseDelay = 10_000;
        const before = f.calls.readInfo.length;
        order.length = 0;
        await f.advance(30_000);

        expect(order[0]).toBe(first);
        expect(deviceOf(engine, MAC1)).toMatchObject({
          status: 'ready',
          credentialSource: 'Antrian #1',
        });
        expect(deviceOf(engine, MAC2)).toBeUndefined();
        expect(engine.snapshot().credentialCount).toBe(1);
        expect(passwordsAt(f, IP3, before)).toEqual([BASE_PW, Q1_PW]);
        expect(deviceOf(engine, MAC3)).toMatchObject({
          message: 'Permission denied!!!',
          credentialsExhausted: true,
        });
        engine.injectDevice(MAC1);
        await f.advance(30_000);
        expect(f.calls.inject[0]?.cred).toEqual(Q1);
        f.finishInject(IP1);
        await f.advance(0);
        await engine.stop();
        engine.dispose();
      },
      LONG,
    );
  }

  test('loop perangkat bangun sebelum pindai dan pembersihan: entri basi yang ditunjuk tak dibaca', async () => {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.info = () => denied;
    engine.start(cfg);
    await f.advance(5000);
    // Q1 menjadi tujuan perangkat, lalu PC tidur sebelum sempat dibaca.
    engine.addCredential(Q1);
    f.jump(2 * HOUR);
    accepts(f, Q1_PW);
    const before = f.calls.readInfo.length;
    await f.advance(5000);
    expect(passwords(f, before)).toEqual([]);
    expect(device(engine)).toMatchObject({ message: LAPSED, credentialsExhausted: false });
    await engine.stop();
    engine.dispose();
  });

  test(
    'perangkat dicabut selama tidur saat sedang membaca info: entrinya tak mendapat 30 menit baru',
    async () => {
      const { f, engine } = setup();
      f.state.leases = [{ ip: IP1, mac: MAC1 }];
      f.state.infoDelay = 100_000;
      f.state.info = (_ip, cred) => (cred.password === Q1_PW ? unavailable : denied);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(150_000);
      expect(passwords(f)).toEqual([BASE_PW, Q1_PW]);
      f.jump(2 * HOUR);
      f.state.leases = [];
      f.state.ping = () => false;
      await f.advance(10_000);
      expect(device(engine)).toBeUndefined();
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  /** Satu perangkat `ready` dengan Q1. */
  async function loggedIn() {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    accepts(f, Q1_PW);
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(5000);
    expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
    return { f, engine };
  }

  test('jaringan belum pulih sesudah bangun: entri perangkat yang masih ada tidak dibuang', async () => {
    const { f, engine } = await loggedIn();
    f.jump(2 * HOUR);
    f.state.leases = null;
    f.state.ping = () => false;
    await f.advance(90_000);
    expect(engine.snapshot().credentialCount).toBe(1);
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.ping = () => true;
    await f.advance(10_000);
    expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
    await engine.stop();
    engine.dispose();
  });

  test('IP perangkat yang masih ada berganti sesudah bangun: masuk lagi dengan entrinya', async () => {
    const { f, engine } = await loggedIn();
    f.jump(2 * HOUR);
    f.state.leases = [{ ip: IP2, mac: MAC1 }];
    f.state.ping = (ip) => ip === IP2;
    await f.advance(10_000);
    expect(device(engine)).toMatchObject({
      ip: IP2,
      status: 'ready',
      credentialSource: 'Antrian #1',
    });
    await engine.stop();
    engine.dispose();
  });

  test('stop sebelum ada pindai sesudah bangun: entri tak diperpanjang', async () => {
    const { f, engine } = await loggedIn();
    f.jump(2 * HOUR);
    await engine.stop();
    expect(engine.snapshot().credentialCount).toBe(0);
    engine.dispose();
  });

  test('inject terputus oleh tidur panjang: entri perangkat yang dicabut tak diperpanjang', async () => {
    const { f, engine } = await loggedIn();
    engine.injectDevice(MAC1);
    await f.advance(1000);
    f.jump(2 * HOUR);
    f.state.leases = [];
    f.state.ping = () => false;
    f.finishInject(IP1, { ok: false, stage: 'failed', message: 'Koneksi putus' });
    await f.advance(10_000);
    expect(device(engine)).toBeUndefined();
    expect(engine.snapshot().credentialCount).toBe(0);
    await engine.stop();
    engine.dispose();
  });
});

describe('sesudah PC tidur, ping mendahului pindai lease dan IP sudah dipakai perangkat lain', () => {
  /** Satu perangkat `ready` dengan Q1; PC tidur 2 jam, dan pindai lease pertama sesudahnya lambat. */
  async function asleep() {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    accepts(f, Q1_PW);
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(5000);
    expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
    f.state.leaseDelay = 300_000;
    f.jump(2 * HOUR);
    // Sesudah bangun, IP itu sudah milik perangkat lain.
    f.state.leases = [{ ip: IP1, mac: MAC2 }];
    return { f, engine };
  }

  test('ping berhasil tidak memberi 30 menit baru: stop sebelum pindai', async () => {
    const { f, engine } = await asleep();
    const pings = f.calls.ping.length;
    await f.advance(10_000);
    expect(f.calls.ping.length).toBeGreaterThan(pings + 3);
    expect(engine.snapshot().credentialCount).toBe(1);
    await engine.stop();
    expect(engine.snapshot().credentialCount).toBe(0);
    engine.dispose();
  });

  test('ping berhasil tidak memberi 30 menit baru: pindai kemudian mencabut perangkat lama', async () => {
    const { f, engine } = await asleep();
    await f.advance(10_000);
    f.state.info = () => denied;
    await f.advance(320_000);
    expect(device(engine)).toBeUndefined();
    expect(engine.snapshot().credentialCount).toBe(0);
    await engine.stop();
    engine.dispose();
  });

  test('perangkat lain itu menolak sandinya: tidak memberi 30 menit baru', async () => {
    const { f, engine } = await asleep();
    f.state.info = () => denied;
    // Jaringan belum pulih pada ping pertama, lalu IP itu menjawab.
    f.state.ping = () => false;
    await f.advance(100);
    f.state.ping = () => true;
    await f.advance(10_000);
    expect(device(engine)?.credentialsExhausted).toBe(true);
    expect(engine.snapshot().credentialCount).toBe(0);
    await engine.stop();
    engine.dispose();
  });

  test('perangkat lain itu tak terbaca: tidak memberi 30 menit baru', async () => {
    const { f, engine } = await asleep();
    f.state.info = () => unavailable;
    f.state.ping = () => false;
    await f.advance(100);
    f.state.ping = () => true;
    await f.advance(10_000);
    expect(device(engine)?.message).toBe('Info perangkat tidak terbaca');
    await engine.stop();
    expect(engine.snapshot().credentialCount).toBe(0);
    engine.dispose();
  });

  test('perangkat success: pembacaan berkala yang berhasil tidak memberi 30 menit baru', async () => {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    accepts(f, Q1_PW);
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(5000);
    engine.injectDevice(MAC1);
    await f.advance(1000);
    f.finishInject(IP1);
    await f.advance(1000);
    expect(device(engine)?.status).toBe('success');
    f.state.leaseDelay = 300_000;
    f.jump(2 * HOUR);
    const reads = f.calls.readInfo.length;
    await f.advance(10_000);
    expect(f.calls.readInfo.length).toBeGreaterThan(reads);
    await engine.stop();
    expect(engine.snapshot().credentialCount).toBe(0);
    engine.dispose();
  });
});

describe('entri dipegang sesi inject', () => {
  test(
    'perangkat hilang dari lease selama inject: 30 menit dihitung sesudah inject berakhir',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(3 * MIN);
      engine.injectDevice(MAC1);
      await f.advance(MIN);
      expect(device(engine)?.status).toBe('injecting');
      f.state.leases = [];
      await f.advance(5 * MIN);
      f.finishInject(IP1, { ok: false, stage: 'failed', message: 'Koneksi putus' });
      await f.advance(25 * MIN);
      expect(device(engine)).toBeUndefined();
      expect(engine.snapshot().credentialCount).toBe(1);
      await f.advance(6 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'sesi yang dibatalkan dan menggantung melewati stop() tetap melindungi entrinya dan penyamaran sandinya',
    async () => {
      const { f, engine } = setup();
      slowDevice(f);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      engine.start(cfg);
      await f.advance(3 * MIN);
      const inject = f.ports.inject;
      let finishHung: () => void = () => undefined;
      f.ports.inject = () =>
        new Promise((resolve) => {
          finishHung = () => resolve({ ok: false, stage: 'cancelled', message: 'Dibatalkan' });
        });
      engine.injectDevice(MAC1);
      await f.advance(MIN);
      expect(device(engine)?.status).toBe('injecting');
      const stopped = engine.stop();
      await f.advance(MIN);
      await stopped;
      await f.advance(40 * MIN);
      expect(engine.snapshot().credentialCount).toBe(1);

      // Batch berikutnya, selagi sesi lama masih terbuka: sandinya masih disamarkan.
      f.ports.inject = inject;
      f.state.leases = [{ ip: IP2, mac: MAC2 }];
      f.state.info = (ip) => found(ip);
      engine.start(cfg);
      await f.advance(3 * MIN);
      engine.injectDevice(MAC2);
      await f.advance(MIN);
      f.pendingInject(IP2)?.progress(`keluaran ${Q1_PW}`);
      const log = deviceOf(engine, MAC2)?.sshLog?.join('\n') ?? '';
      expect(log).toContain('keluaran ***');
      expect(log).not.toContain(Q1_PW);
      f.finishInject(IP2);
      await f.advance(0);

      finishHung();
      await f.advance(2 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );
});

describe('dispose selagi sesi inject masih terbuka', () => {
  test('entri sesi itu disimpan untuk penyamaran sampai sesinya tertutup, yang lain langsung dibuang', async () => {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    accepts(f, Q1_PW);
    engine.addCredential(Q1);
    engine.addCredential(Q2);
    engine.start(cfg);
    await f.advance(5000);
    let finishHung: () => void = () => undefined;
    f.ports.inject = () =>
      new Promise((resolve) => {
        finishHung = () => resolve({ ok: false, stage: 'cancelled', message: 'Dibatalkan' });
      });
    engine.injectDevice(MAC1);
    await f.advance(1000);
    engine.dispose();
    await f.advance(MIN);
    // Hanya Q1 (dipakai sesi yang belum tertutup) yang tersisa.
    expect(engine.snapshot().credentialCount).toBe(1);
    finishHung();
    await f.advance(0);
    expect(engine.snapshot().credentialCount).toBe(0);
    expect(f.pendingSleeps).toBe(0);
  });
});

describe('entri habis masa berlaku saat ditelusuri', () => {
  /** Q1 ditambah selagi perangkat (yang menolak bawaan) tak menjawab ping, lalu habis sebelum sempat dibaca. */
  async function lapsing(second?: Credential) {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.info = () => denied;
    engine.start(cfg);
    await f.advance(2000);
    f.state.ping = () => false;
    engine.addCredential(Q1);
    await f.advance(2000);
    expect(device(engine)).toMatchObject({
      message: 'Tidak merespon ping',
      credentialSource: 'Antrian #1',
    });
    if (second) {
      f.jump(20 * MIN);
      engine.addCredential(second);
      f.jump(11 * MIN);
    } else f.jump(31 * MIN);
    f.state.ping = () => true;
    await f.advance(20_000);
    return { f, engine };
  }

  test(
    'bukan "Permission denied!!!": pesan masa berlaku habis, dan menambah kredensial mencoba lagi',
    async () => {
      const { f, engine } = await lapsing();
      expect(device(engine)).toMatchObject({
        status: 'waiting',
        message: LAPSED,
        credentialsExhausted: false,
        credentialSource: 'Antrian #1',
      });
      expect(device(engine)?.log.some((line) => line.endsWith(LAPSED))).toBe(true);
      const reads = f.calls.readInfo.length;
      await f.advance(MIN);
      expect(f.calls.readInfo).toHaveLength(reads);
      expect(device(engine)?.message).toBe(LAPSED);
      accepts(f, Q1_PW);
      engine.addCredential(Q1);
      await f.advance(3000);
      expect(passwords(f, reads)).toEqual([Q1_PW]);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #2' });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'entri berikutnya ditolak: tetap dilaporkan masa berlaku habis; kredensial baru yang ditolak = "Permission denied!!!"',
    async () => {
      const { f, engine } = await lapsing(Q2);
      expect(passwords(f).filter((p) => p === Q2_PW)).toHaveLength(1);
      expect(device(engine)).toMatchObject({ message: LAPSED, credentialsExhausted: false });
      engine.addCredential(Q3);
      await f.advance(3000);
      expect(f.calls.readInfo.at(-1)?.cred.password).toBe(Q3_PW);
      expect(device(engine)).toMatchObject({
        message: 'Permission denied!!!',
        credentialsExhausted: true,
      });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'Retry manual pada perangkat itu memeriksa lagi dari awal',
    async () => {
      const { f, engine } = await lapsing();
      const reads = f.calls.readInfo.length;
      engine.injectDevice(MAC1);
      await f.advance(3000);
      expect(passwords(f, reads)).toEqual([BASE_PW]);
      expect(device(engine)).toMatchObject({
        message: 'Permission denied!!!',
        credentialsExhausted: true,
      });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test('entri yang lewat masa selama pembacaan lain tak pernah dipilih: penolakan tetap "Permission denied!!!"', async () => {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.infoDelay = 10_000;
    f.state.info = () => denied;
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(5000);
    // PC tidur di tengah pembacaan bawaan; pembacaannya selesai sebelum pembersihan berjalan.
    f.jump(2 * HOUR);
    await f.advance(8000);
    expect(passwords(f)).toEqual([BASE_PW]);
    expect(device(engine)).toMatchObject({
      message: 'Permission denied!!!',
      credentialsExhausted: true,
    });
    await engine.stop();
    engine.dispose();
  });
});

describe('perangkat yang pembacaan terakhirnya tak ditolak memegang entrinya', () => {
  /** Q1 sudah dibaca (tak terbaca, bukan ditolak) oleh satu-satunya perangkat. */
  async function unread() {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.info = (_ip, cred) => (cred.password === Q1_PW ? unavailable : denied);
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(5000);
    expect(device(engine)).toMatchObject({
      message: 'Info perangkat tidak terbaca',
      credentialSource: 'Antrian #1',
    });
    return { f, engine };
  }

  function slowDown(f: Fake): void {
    f.state.leaseDelay = 20_000;
    f.state.pingDelay = 60_000;
  }

  /** Sama, lalu perangkatnya tak menjawab ping lebih dari 30 menit selagi tetap di lease. */
  async function silent() {
    const { f, engine } = await unread();
    f.state.ping = () => false;
    slowDown(f);
    await f.advance(31 * MIN);
    return { f, engine };
  }

  test(
    'ping gagal lebih dari 30 menit selagi tetap di lease: entrinya ada dan dibaca lagi',
    async () => {
      const { f, engine } = await silent();
      expect(engine.snapshot().credentialCount).toBe(1);
      expect(device(engine)?.message).toBe('Info perangkat tidak terbaca');
      accepts(f, Q1_PW);
      f.state.ping = () => true;
      f.state.pingDelay = 0;
      const before = f.calls.readInfo.length;
      // Ping lambat yang sedang berjalan selesai dulu, lalu satu pembacaan.
      await f.advance(61_000);
      expect(passwords(f, before)).toEqual([Q1_PW]);
      expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #1' });
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test(
    'sesudah perangkat yang bungkam itu hilang dari daftar, entrinya habis 30 menit kemudian',
    async () => {
      const { f, engine } = await silent();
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
    'penolakan melepas pegangan',
    async () => {
      const { f, engine } = await unread();
      f.state.info = () => denied;
      await f.advance(3000);
      expect(device(engine)?.credentialsExhausted).toBe(true);
      slowDown(f);
      await f.advance(31 * MIN);
      expect(engine.snapshot().credentialCount).toBe(0);
      await engine.stop();
      engine.dispose();
    },
    LONG,
  );

  test('penolakan sesudah PC tidur tidak memberi 30 menit baru', async () => {
    const { f, engine } = await unread();
    f.jump(2 * HOUR);
    f.state.info = () => denied;
    // Loop perangkat bangun sebelum pindai lease berikutnya.
    await f.advance(600);
    expect(device(engine)?.credentialsExhausted).toBe(true);
    expect(engine.snapshot().credentialCount).toBe(0);
    await engine.stop();
    engine.dispose();
  });

  test('dicabut selama tidur: tak memberi 30 menit baru', async () => {
    const { f, engine } = await unread();
    f.jump(2 * HOUR);
    f.state.leases = [];
    f.state.ping = () => false;
    await f.advance(10_000);
    expect(device(engine)).toBeUndefined();
    expect(engine.snapshot().credentialCount).toBe(0);
    await engine.stop();
    engine.dispose();
  });

  test('masih ada sesudah tidur walau belum menjawab ping: entrinya tetap', async () => {
    const { f, engine } = await unread();
    f.jump(2 * HOUR);
    f.state.ping = () => false;
    await f.advance(90_000);
    expect(engine.snapshot().credentialCount).toBe(1);
    await engine.stop();
    engine.dispose();
  });

  test(
    'selagi lease tak terbaca, tiap pembacaan tak terbaca tetap memperpanjang',
    async () => {
      const { f, engine } = await unread();
      f.state.leases = null;
      f.state.pingDelay = 20_000;
      await f.advance(40 * MIN);
      // Lease pulih dan perangkatnya ternyata sudah tak ada: dihitung dari pembacaan terakhir.
      f.state.leases = [];
      f.state.ping = () => false;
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
});

describe('masa berlaku: hal kecil', () => {
  test('menambah lagi pasangan yang sudah lewat masa tetapi belum tersapu = entri baru yang dicoba', async () => {
    const { f, engine } = setup();
    f.state.leases = [{ ip: IP1, mac: MAC1 }];
    f.state.info = () => denied;
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(5000);
    expect(device(engine)?.credentialsExhausted).toBe(true);
    f.jump(31 * MIN);
    accepts(f, Q1_PW);
    engine.addCredential(Q1);
    await f.advance(3000);
    expect(device(engine)).toMatchObject({ status: 'ready', credentialSource: 'Antrian #2' });
    await engine.stop();
    engine.dispose();
  });

  test('jumlah antrean hanya menghitung yang masih berlaku, juga sebelum tersapu', async () => {
    const { f, engine } = setup();
    engine.addCredential(Q1);
    await f.settle();
    f.jump(31 * MIN);
    expect(engine.snapshot().credentialCount).toBe(0);
    engine.dispose();
  });

  test('sesudah dispose(), kredensial tidak disimpan dan batch tak dimulai', async () => {
    const { f, engine } = setup();
    engine.dispose();
    engine.addCredential(Q1);
    engine.start(cfg);
    await f.advance(0);
    expect(engine.snapshot()).toMatchObject({ running: false, credentialCount: 0 });
    expect(f.pendingSleeps).toBe(0);
  });

  test('jam dimundurkan tidak memperpanjang umur entri tanpa batas', async () => {
    const { f, engine } = setup();
    engine.addCredential(Q1);
    await f.settle();
    f.jump(-2 * HOUR);
    // Pembersihan (di sini saat batch dimulai) memperlakukan waktu pakai di masa depan sebagai sekarang.
    engine.start(cfg);
    await engine.stop();
    f.jump(29 * MIN);
    expect(engine.snapshot().credentialCount).toBe(1);
    f.jump(2 * MIN);
    expect(engine.snapshot().credentialCount).toBe(0);
    engine.dispose();
  });
});
