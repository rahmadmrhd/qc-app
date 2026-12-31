// Tes putaran perbaikan review mode Multi (2026-11-19): throttle emisi, verifikasi lease bersama, percobaan ulang Auto
// Inject, antrean manual vs blokir, pencatatan peristiwa gagal, kebocoran listener abort, dan `isBusy` saat berhenti.

import { describe, expect, test } from 'bun:test';
import { getEventListeners } from 'node:events';
import { createMultiEngine, EMIT_MIN_INTERVAL_MS, type MultiStartConfig } from './engine';
import { createFakePorts, serialOfIp } from './fakes';
import type { MultiSnapshot } from './snapshot';
import type { Credential } from './types';

const BASE: Credential = { username: 'ubnt', password: 'SENTINEL-BASE-PASSWORD' };
const MACS = [
  'AA:AA:AA:AA:AA:01',
  'AA:AA:AA:AA:AA:02',
  'AA:AA:AA:AA:AA:03',
  'AA:AA:AA:AA:AA:04',
  'AA:AA:AA:AA:AA:05',
];
const IPS = ['10.0.0.2', '10.0.0.3', '10.0.0.4', '10.0.0.5', '10.0.0.6'];

function cfg(patch: Partial<MultiStartConfig> = {}): MultiStartConfig {
  return {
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
    ...patch,
  };
}

type Engine = ReturnType<typeof createMultiEngine>;

const device = (engine: Engine, mac: string) =>
  engine.snapshot().devices.find((d) => d.mac === mac);
const statusOf = (engine: Engine, mac: string) => device(engine, mac)?.status;

async function withReady(n: number, patch: Partial<MultiStartConfig> = {}) {
  const f = createFakePorts();
  const engine = createMultiEngine(f.ports);
  f.state.leases = MACS.slice(0, n).map((mac, i) => ({ ip: IPS[i] as string, mac }));
  engine.start(cfg(patch));
  await f.advance(0);
  return { f, engine };
}

describe('engine: emisi snapshot', () => {
  test('progres beruntun digabung, pesan terakhir tetap sampai; tak ada emisi saat info tak berubah', async () => {
    const { f, engine } = await withReady(1);
    const snaps: MultiSnapshot[] = [];
    engine.onChange((s) => snaps.push(s));
    await f.advance(EMIT_MIN_INTERVAL_MS);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    const call = f.pendingInject(IPS[0] as string);
    const before = snaps.length;
    for (let i = 0; i < 50; i += 1) call?.progress(`baris ${i}`);
    await f.advance(0);
    await f.advance(EMIT_MIN_INTERVAL_MS);
    // 50 baris progres menjadi paling banyak beberapa emisi (bukan 50), dan pesan terakhir sampai ke pendengar.
    expect(snaps.length - before).toBeLessThanOrEqual(3);
    expect(snaps.at(-1)?.devices[0]?.message).toBe('baris 49');
    expect(snaps.at(-1)?.devices[0]?.sshLog?.at(-1)).toContain('baris 49');
    f.finishInject(IPS[0] as string);
    await f.advance(EMIT_MIN_INTERVAL_MS);
    expect(snaps.at(-1)?.devices[0]?.status).toBe('success');
    // Pembacaan ulang pertama mengisi negara yang dikosongkan saat sukses; sesudahnya hasil sama = tak ada emisi.
    await f.advance(1000);
    const settled = snaps.length;
    await f.advance(10_000);
    expect(snaps).toHaveLength(settled);
    await engine.stop();
  });

  test('emisi pertama langsung, berikutnya paling cepat tiap EMIT_MIN_INTERVAL_MS', async () => {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    const stamps: number[] = [];
    engine.onChange(() => stamps.push(f.time));
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    f.state.pingDelay = 20;
    f.state.infoDelay = 20;
    engine.start(cfg());
    await f.advance(1000);
    expect(stamps.length).toBeGreaterThan(1);
    for (let i = 1; i < stamps.length; i += 1) {
      expect((stamps[i] as number) - (stamps[i - 1] as number)).toBeGreaterThanOrEqual(
        EMIT_MIN_INTERVAL_MS,
      );
    }
    await engine.stop();
  });

  test('stop memancarkan keadaan terakhir seketika dan tak menyisakan timer', async () => {
    const { f, engine } = await withReady(1);
    const snaps: MultiSnapshot[] = [];
    engine.onChange((s) => snaps.push(s));
    engine.setConcurrency(7);
    engine.setAutoInject(true);
    await engine.stop();
    expect(snaps.at(-1)?.running).toBe(false);
    expect(f.pendingSleeps).toBe(0);
  });
});

describe('engine: verifikasi lease bersama', () => {
  test('inject yang menunggu verifikasi berbagi satu pembacaan lease', async () => {
    const { f, engine } = await withReady(5, { concurrency: 5 });
    f.state.leaseDelay = 500;
    f.state.injectMode = 'auto';
    const before = f.calls.readLeases;
    engine.injectAll();
    await f.advance(0);
    expect(engine.snapshot().counts.queued).toBe(5);
    expect(f.calls.readLeases - before).toBe(1);
    await f.advance(500);
    expect(engine.snapshot().counts.success).toBe(5);
    expect(f.calls.inject).toHaveLength(5);
    await engine.stop();
  });

  test('verifikasi tidak memulai pembacaan kedua saat pemindaian sedang berjalan', async () => {
    const { f, engine } = await withReady(1);
    f.state.leaseDelay = 400;
    const scan = engine.scan();
    const before = f.calls.readLeases;
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(f.calls.readLeases).toBe(before);
    f.state.injectMode = 'auto';
    await f.advance(400);
    await scan;
    expect(statusOf(engine, MACS[0] as string)).toBe('success');
    await engine.stop();
  });
});

describe('engine: Auto Inject dan verifikasi gagal', () => {
  test('lease tak terbaca saat verifikasi: kembali ready lalu diantre ulang otomatis (tanpa loop rapat)', async () => {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    f.state.infoDelay = 100;
    engine.start(cfg({ autoInject: true }));
    await f.advance(0);
    // Lease mulai tak terbaca sebelum perangkat ready (Auto Inject mengantre lalu verifikasi gagal).
    f.state.leases = null;
    await f.advance(100);
    expect(device(engine, MACS[0] as string)?.message).toMatch(/lease/i);
    expect(statusOf(engine, MACS[0] as string)).toBe('ready');
    expect(f.calls.inject).toHaveLength(0);
    // Pulih: percobaan ulang terjadwal mengantre lagi tanpa campur tangan operator.
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    const reads = f.calls.readLeases;
    await f.advance(3500);
    expect(statusOf(engine, MACS[0] as string)).toBe('injecting');
    // Selama gagal tak ada putaran rapat: pembacaan lease terbatas pada irama pemindaian + satu percobaan ulang.
    expect(f.calls.readLeases - reads).toBeLessThanOrEqual(3);
    await engine.stop();
  });

  test('inject manual yang verifikasinya gagal tidak diantre ulang otomatis', async () => {
    const { f, engine } = await withReady(1);
    f.state.leases = null;
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(statusOf(engine, MACS[0] as string)).toBe('ready');
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    await f.advance(10_000);
    expect(statusOf(engine, MACS[0] as string)).toBe('ready');
    expect(f.calls.inject).toHaveLength(0);
    await engine.stop();
  });
});

describe('engine: blokir draft dan antrean manual', () => {
  test('yang dikembalikan blokir diantre lagi saat blokir dicabut; yang tak pernah diantre tidak disentuh', async () => {
    const { f, engine } = await withReady(4, { concurrency: 1 });
    engine.injectDevice(MACS[0] as string);
    engine.injectDevice(MACS[1] as string);
    engine.injectDevice(MACS[2] as string);
    await f.advance(0);
    expect(engine.snapshot().counts).toMatchObject({ injecting: 1, queued: 2 });
    engine.setBlocked('Draft belum termuat');
    expect(statusOf(engine, MACS[1] as string)).toBe('ready');
    expect(statusOf(engine, MACS[2] as string)).toBe('ready');
    engine.setBlocked(null);
    await f.advance(0);
    // Dua perangkat yang tadi antre diantre lagi (satu slot: satu injecting + satu antri); perangkat keempat tidak.
    expect(statusOf(engine, MACS[1] as string)).toBe('queued');
    expect(statusOf(engine, MACS[2] as string)).toBe('queued');
    expect(statusOf(engine, MACS[3] as string)).toBe('ready');
    expect(f.calls.inject).toHaveLength(1);
    f.finishInject(IPS[0] as string);
    await f.advance(0);
    expect(statusOf(engine, MACS[1] as string)).toBe('injecting');
    await engine.stop();
  });

  test('pembatalan operator selama blokir menghapus perangkat dari daftar antre ulang', async () => {
    const { f, engine } = await withReady(3, { concurrency: 1 });
    engine.injectAll();
    await f.advance(0);
    engine.setBlocked('Draft penuh');
    engine.cancelDevice(MACS[1] as string);
    engine.stopQueue();
    engine.setBlocked(null);
    await f.advance(0);
    expect(statusOf(engine, MACS[1] as string)).toBe('ready');
    expect(statusOf(engine, MACS[2] as string)).toBe('ready');
    await engine.stop();
  });
});

describe('engine: antrean Auto Inject yang tertahan blokir', () => {
  async function heldAuto() {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    f.state.infoDelay = 100;
    engine.start(cfg({ autoInject: true }));
    await f.advance(0);
    // Verifikasi lease lambat: perangkat tertahan di antrean saat blokir datang.
    f.state.leaseDelay = 500;
    await f.advance(100);
    expect(statusOf(engine, MACS[0] as string)).toBe('queued');
    engine.setBlocked('Draft belum termuat');
    expect(statusOf(engine, MACS[0] as string)).toBe('ready');
    return { f, engine };
  }

  test('Auto Inject dimatikan selama blokir: tak ada inject setelah blokir dicabut', async () => {
    const { f, engine } = await heldAuto();
    engine.setAutoInject(false);
    engine.setBlocked(null);
    await f.advance(2000);
    expect(f.calls.inject).toHaveLength(0);
    expect(statusOf(engine, MACS[0] as string)).toBe('ready');
    await engine.stop();
  });

  test('serial yang baru terdaftar dalam perubahan yang sama (setRegistered sebelum setBlocked(null)) tidak di-inject', async () => {
    const { f, engine } = await heldAuto();
    engine.setRegistered([serialOfIp(IPS[0] as string)]);
    engine.setBlocked(null);
    await f.advance(2000);
    expect(f.calls.inject).toHaveLength(0);
    await engine.stop();
  });

  test('Auto Inject tetap menyala dan serial belum terdaftar: diantre lagi lewat autoSweep', async () => {
    const { f, engine } = await heldAuto();
    engine.setBlocked(null);
    f.state.leaseDelay = 0;
    await f.advance(1000);
    expect(f.calls.inject).toHaveLength(1);
    await engine.stop();
  });
});

describe('engine: peristiwa gagal ditulis lintas perangkat dan Stop', () => {
  test('perangkat dicabut: peristiwa tetap ditulis ulang otomatis', async () => {
    const { f, engine } = await withReady(1);
    f.state.injectMode = 'auto';
    const original = f.ports.events.add;
    f.ports.events.add = () => {
      throw new Error('disk penuh');
    };
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(statusOf(engine, MACS[0] as string)).toBe('failed');
    f.state.leases = [];
    await f.advance(70_000); // terputus lalu dibuang setelah masa tenggang
    expect(engine.snapshot().devices).toHaveLength(0);
    f.ports.events.add = original;
    await f.advance(70_000);
    expect(f.events).toHaveLength(1);
    expect(f.events[0]?.mac).toBe(MACS[0]);
    await engine.stop();
  });

  test('Stop: peristiwa tertahan ditulis ulang setelah engine berhenti dan tak ganda; injectedSeq naik', async () => {
    const { f, engine } = await withReady(1);
    f.state.injectMode = 'auto';
    const original = f.ports.events.add;
    f.ports.events.add = () => {
      throw new Error('disk penuh');
    };
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(engine.snapshot().injectedSeq).toBe(0);
    await engine.stop();
    f.ports.events.add = original;
    await f.advance(5000);
    expect(f.events).toHaveLength(1);
    expect(engine.snapshot().injectedSeq).toBe(1);
    await f.advance(120_000);
    expect(f.events).toHaveLength(1);
  });

  test('penulisan ulang otomatis berhasil: perangkat yang masih ada menjadi success', async () => {
    const { f, engine } = await withReady(1);
    f.state.injectMode = 'auto';
    const original = f.ports.events.add;
    f.ports.events.add = () => {
      throw new Error('disk penuh');
    };
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    f.ports.events.add = original;
    await f.advance(5000);
    expect(statusOf(engine, MACS[0] as string)).toBe('success');
    expect(f.events).toHaveLength(1);
    await engine.stop();
  });
});

describe('engine: batas percobaan ulang verifikasi lease', () => {
  test('setelah 5 percobaan berturut-turut berhenti dengan pesan "tekan Retry"; Retry manual tetap jalan', async () => {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    f.state.infoDelay = 100;
    engine.start(cfg({ autoInject: true }));
    await f.advance(0);
    f.state.leases = null;
    await f.advance(100);
    await f.advance(60_000);
    const d = device(engine, MACS[0] as string);
    expect(d?.status).toBe('ready');
    expect(d?.message).toBe('Gagal memeriksa lease, tekan Retry');
    const reads = f.calls.readLeases;
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    await f.advance(20_000);
    expect(f.calls.inject).toHaveLength(0);
    expect(f.calls.readLeases - reads).toBeLessThanOrEqual(8); // hanya irama pemindaian
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(statusOf(engine, MACS[0] as string)).toBe('injecting');
    await engine.stop();
  });
});

/** Port inject yang tak menghormati abort: sesinya baru "tertutup" saat tes menyelesaikan atau menggagalkannya. */
function hangingInjects(f: ReturnType<typeof createFakePorts>) {
  const sessions: { ip: string; close(): void; fail(): void }[] = [];
  f.ports.inject = (req) =>
    new Promise((resolve, reject) => {
      sessions.push({
        ip: req.ip,
        close: () => resolve({ ok: false, stage: 'cancelled', message: 'Dibatalkan' }),
        fail: () => reject(new Error('sambungan putus')),
      });
    });
  return sessions;
}

describe('engine: sesi inject yang dibatalkan dihitung sampai benar-benar tertutup', () => {
  test('setelah masa tenggang stop() kembali, tetapi isBusy tetap benar sampai port selesai', async () => {
    const { f, engine } = await withReady(1);
    const sessions = hangingInjects(f);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    let stopped = false;
    const stopping = engine.stop().then(() => {
      stopped = true;
    });
    await f.advance(29_000);
    expect(stopped).toBe(false);
    await f.advance(2000);
    await stopping;
    expect(stopped).toBe(true);
    expect(engine.isBusy()).toBe(true);
    expect(engine.openSessions()).toEqual({ total: 1, serial: 0 });
    // Terminal perangkat tetap diblokir walau tak ada lagi yang `injecting`.
    expect(engine.hasOpenSession(MACS[0] as string)).toBe(true);
    await f.advance(3_600_000); // tak ada batas waktu yang melepasnya sendiri
    expect(engine.isBusy()).toBe(true);
    expect(f.pendingSleeps).toBe(0);
    sessions[0]?.close();
    await f.advance(0);
    expect(engine.isBusy()).toBe(false);
    expect(engine.openSessions()).toEqual({ total: 0, serial: 0 });
    expect(engine.hasOpenSession(MACS[0] as string)).toBe(false);
  });

  test.each(['close', 'fail'] as const)(
    'slot tetap dipegang setelah masa tenggang dan baru dilepas saat port selesai (%s)',
    async (how) => {
      const { f, engine } = await withReady(2, { parallel: false });
      const sessions = hangingInjects(f);
      engine.injectDevice(MACS[0] as string);
      engine.injectDevice(MACS[1] as string);
      await f.advance(0);
      engine.cancelDevice(MACS[0] as string);
      await f.advance(120_000);
      expect(device(engine, MACS[0] as string)).toMatchObject({
        status: 'failed',
        message: 'Dibatalkan',
      });
      expect(statusOf(engine, MACS[1] as string)).toBe('queued');
      expect(sessions).toHaveLength(1);
      expect(engine.openSessions()).toEqual({ total: 1, serial: 1 });
      sessions[0]?.[how]();
      await f.advance(0);
      expect(statusOf(engine, MACS[1] as string)).toBe('injecting');
      expect(sessions).toHaveLength(2);
      // Hasil yang datang terlambat tak mengubah tampilan perangkat yang sudah "Dibatalkan".
      expect(device(engine, MACS[0] as string)?.message).toBe('Dibatalkan');
      const stopping = engine.stop();
      sessions[1]?.close();
      await stopping;
      expect(engine.isBusy()).toBe(false);
    },
  );

  test('batch paralel: sesi yang belum tertutup tetap mengurangi slot', async () => {
    const { f, engine } = await withReady(3, { concurrency: 2 });
    const sessions = hangingInjects(f);
    engine.injectDevice(MACS[0] as string);
    engine.injectDevice(MACS[1] as string);
    engine.injectDevice(MACS[2] as string);
    await f.advance(0);
    expect(sessions).toHaveLength(2);
    engine.cancelDevice(MACS[0] as string);
    await f.advance(31_000);
    expect(statusOf(engine, MACS[2] as string)).toBe('queued');
    expect(sessions).toHaveLength(2);
    sessions[0]?.close();
    await f.advance(0);
    expect(statusOf(engine, MACS[2] as string)).toBe('injecting');
    const stopping = engine.stop();
    sessions[1]?.close();
    sessions[2]?.close();
    await stopping;
  });

  test('sesi terbuka tetap memegang slot lintas stop() lalu start()', async () => {
    const { f, engine } = await withReady(3, { concurrency: 2 });
    const sessions = hangingInjects(f);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    const stopping = engine.stop();
    await f.advance(31_000);
    await stopping;
    engine.start(cfg({ concurrency: 2 }));
    await f.advance(0);
    engine.injectDevice(MACS[1] as string);
    engine.injectDevice(MACS[2] as string);
    await f.advance(0);
    expect(sessions.map((s) => s.ip)).toEqual([IPS[0] as string, IPS[1] as string]);
    expect(statusOf(engine, MACS[2] as string)).toBe('queued');
    sessions[0]?.close();
    await f.advance(0);
    expect(statusOf(engine, MACS[2] as string)).toBe('injecting');
    const second = engine.stop();
    sessions[1]?.close();
    sessions[2]?.close();
    await second;
    expect(engine.isBusy()).toBe(false);
  });

  test('onIdle: dipanggil saat sesi yang tertinggal setelah stop() akhirnya tertutup', async () => {
    const { f, engine } = await withReady(1);
    const sessions = hangingInjects(f);
    const idle: boolean[] = [];
    engine.onIdle(() => idle.push(engine.isBusy()));
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    const stopping = engine.stop();
    await f.advance(31_000);
    await stopping;
    expect(idle).toEqual([]);
    sessions[0]?.close();
    await f.advance(0);
    expect(idle).toEqual([false]);
  });

  test('onIdle: dipanggil juga saat sesi tertinggal tertutup selagi batch masih berjalan', async () => {
    const { f, engine } = await withReady(1);
    const sessions = hangingInjects(f);
    const idle: boolean[] = [];
    engine.onIdle(() => idle.push(engine.isBusy()));
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    engine.cancelDevice(MACS[0] as string);
    await f.advance(31_000);
    expect(idle).toEqual([]);
    sessions[0]?.close();
    await f.advance(0);
    expect(idle).toEqual([false]);
    await engine.stop();
    expect(idle).toEqual([false]);
  });

  test('onIdle: stop() yang menunggu inject memanggilnya sekali setelah tak sibuk; stop() tanpa inject tidak', async () => {
    const { f, engine } = await withReady(1);
    const idle: boolean[] = [];
    engine.onIdle(() => idle.push(engine.isBusy()));
    await engine.stop();
    expect(idle).toEqual([]);
    engine.start(cfg());
    await f.advance(0);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    await engine.stop();
    expect(idle).toEqual([false]);
  });

  test('inject yang batal dan menyelesaikan diri sendiri tak meninggalkan timer tenggang', async () => {
    const { f, engine } = await withReady(1);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    await engine.stop();
    expect(f.pendingSleeps).toBe(0);
    expect(engine.openSessions()).toEqual({ total: 0, serial: 0 });
  });
});

const MSG_OPEN =
  'Inject sebelumnya ke perangkat ini masih ditutup. Tunggu sebentar lalu coba lagi.';

describe('engine: perangkat yang sesi injectnya belum tertutup tak boleh di-inject lagi', () => {
  /** Meng-inject perangkat pertama, menghentikan batch, dan melewati masa tenggang dengan sesinya masih terbuka. */
  async function leftOpen(patch: Partial<MultiStartConfig> = {}) {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    const sessions = hangingInjects(f);
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    engine.start(cfg(patch));
    await f.advance(0);
    if (!patch.autoInject) engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    const stopping = engine.stop();
    await f.advance(31_000);
    await stopping;
    expect(sessions).toHaveLength(1);
    return { f, engine, sessions };
  }

  const closeAll = async (engine: Engine, sessions: { close(): void }[]) => {
    const stopping = engine.stop();
    for (const session of sessions) session.close();
    await stopping;
  };

  test('lintas stop() lalu start() dengan Auto Inject: ditahan diam-diam, setelah tertutup di-inject tepat sekali', async () => {
    const { f, engine, sessions } = await leftOpen({ autoInject: true });
    f.state.leases = MACS.slice(0, 2).map((mac, i) => ({ ip: IPS[i] as string, mac }));
    engine.start(cfg({ autoInject: true }));
    await f.advance(10_000);
    // Perangkat lain tetap diproses; yang sesinya terbuka tetap `ready` tanpa pesan penolakan.
    expect(sessions.map((s) => s.ip)).toEqual([IPS[0] as string, IPS[1] as string]);
    expect(device(engine, MACS[0] as string)).toMatchObject({
      status: 'ready',
      message: 'Siap inject',
    });
    sessions[0]?.close();
    await f.advance(0);
    expect(statusOf(engine, MACS[0] as string)).toBe('injecting');
    await f.advance(10_000);
    expect(sessions.map((s) => s.ip)).toEqual([
      IPS[0] as string,
      IPS[1] as string,
      IPS[0] as string,
    ]);
    await closeAll(engine, sessions);
  });

  test.each([
    ['inject manual', (engine: Engine) => engine.injectDevice(MACS[0] as string)],
    ['Inject All', (engine: Engine) => engine.injectAll()],
  ])(
    '%s di batch baru ditolak dengan alasan pada perangkat; pesan hilang setelah tertutup',
    async (_label, act) => {
      const { f, engine, sessions } = await leftOpen();
      engine.start(cfg());
      await f.advance(0);
      act(engine);
      act(engine);
      await f.advance(0);
      expect(sessions).toHaveLength(1);
      const refused = device(engine, MACS[0] as string);
      expect(refused).toMatchObject({ status: 'ready', message: MSG_OPEN });
      expect(refused?.log.filter((line) => line.includes(MSG_OPEN))).toHaveLength(1);
      sessions[0]?.close();
      await f.advance(0);
      // Auto Inject mati: tak ada yang dimulai sendiri.
      expect(device(engine, MACS[0] as string)).toMatchObject({
        status: 'ready',
        message: 'Siap inject',
      });
      expect(sessions).toHaveLength(1);
      act(engine);
      await f.advance(0);
      expect(sessions).toHaveLength(2);
      await closeAll(engine, sessions);
    },
  );

  test('batch yang sama: Retry pada perangkat yang dibatalkan ditolak sampai sesinya tertutup, walau slot kosong', async () => {
    const { f, engine } = await withReady(1, { autoInject: false });
    const sessions = hangingInjects(f);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    engine.cancelDevice(MACS[0] as string);
    await f.advance(31_000);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(sessions).toHaveLength(1);
    expect(device(engine, MACS[0] as string)).toMatchObject({
      status: 'failed',
      message: MSG_OPEN,
    });
    // Menyalakan Auto Inject juga tak membuka sesi kedua, dan yang dibatalkan operator tak diulang sendiri sesudahnya.
    engine.setAutoInject(true);
    await f.advance(0);
    expect(sessions).toHaveLength(1);
    sessions[0]?.close();
    await f.advance(0);
    expect(device(engine, MACS[0] as string)).toMatchObject({
      status: 'failed',
      message: 'Dibatalkan',
    });
    expect(sessions).toHaveLength(1);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(sessions).toHaveLength(2);
    await closeAll(engine, sessions);
  });

  test('sesi yang tertutup normal di dalam masa tenggang juga membuat Auto Inject memprosesnya lagi', async () => {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    const sessions = hangingInjects(f);
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    engine.start(cfg({ autoInject: true }));
    await f.advance(0);
    const stopping = engine.stop();
    engine.start(cfg({ autoInject: true }));
    await f.advance(1000);
    expect(sessions).toHaveLength(1);
    sessions[0]?.close();
    await f.advance(0);
    await stopping;
    expect(sessions).toHaveLength(2);
    expect(statusOf(engine, MACS[0] as string)).toBe('injecting');
    await closeAll(engine, sessions);
  });

  // Penjaga untuk sapuan ulang di setiap penutupan sesi: ia tak boleh membuka sesi kedua pada hasil normal.
  test.each([
    ['sukses', { ok: true, stage: 'completed', message: 'Selesai' }, 'success'],
    ['gagal', { ok: false, stage: 'failed', message: 'gagal' }, 'failed'],
  ] as const)(
    'Auto Inject dengan hasil %s normal membuka tepat satu sesi',
    async (_label, result, status) => {
      const { f, engine } = await withReady(1, { autoInject: true });
      f.finishInject(IPS[0] as string, result);
      await f.advance(100_000);
      expect(f.calls.inject).toHaveLength(1);
      expect(statusOf(engine, MACS[0] as string)).toBe(status);
      await engine.stop();
    },
  );

  test('dibatalkan, dibuang, lalu muncul lagi di batch yang sama: Retry ditahan sampai sesi tertutup; Auto Inject tak mengulang', async () => {
    const { f, engine } = await withReady(1, { autoInject: true });
    f.finishInject(IPS[0] as string, { ok: false, stage: 'failed', message: 'gagal' });
    await f.advance(0);
    const sessions = hangingInjects(f);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    engine.cancelDevice(MACS[0] as string);
    await f.advance(31_000);
    f.state.leases = [];
    await f.advance(70_000);
    expect(device(engine, MACS[0] as string)).toBeUndefined();
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    await f.advance(10_000);
    expect(statusOf(engine, MACS[0] as string)).toBe('ready');
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(sessions).toHaveLength(1);
    expect(device(engine, MACS[0] as string)?.message).toBe(MSG_OPEN);
    sessions[0]?.close();
    await f.advance(0);
    expect(sessions).toHaveLength(1);
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(sessions).toHaveLength(2);
    await closeAll(engine, sessions);
  });
});

describe('engine: Inject All dan perangkat terdaftar', () => {
  test('Inject All melewati perangkat alreadyRegistered; inject manual per perangkat tetap boleh', async () => {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    f.state.leases = MACS.slice(0, 3).map((mac, i) => ({ ip: IPS[i] as string, mac }));
    engine.setRegistered([serialOfIp(IPS[1] as string)]);
    engine.start(cfg());
    await f.advance(0);
    expect(device(engine, MACS[1] as string)?.alreadyRegistered).toBe(true);
    engine.injectAll();
    await f.advance(0);
    expect(f.calls.inject.map((c) => c.ip).sort()).toEqual([IPS[0] as string, IPS[2] as string]);
    expect(statusOf(engine, MACS[1] as string)).toBe('ready');
    engine.injectDevice(MACS[1] as string);
    await f.advance(0);
    expect(statusOf(engine, MACS[1] as string)).toBe('injecting');
    await engine.stop();
  });
});

describe('engine: pencatatan peristiwa gagal', () => {
  test('pesan snapshot generik (tanpa detail galat); detail ke logError; Retry mencatat ulang tanpa inject ulang', async () => {
    const { f, engine } = await withReady(1);
    const logged: unknown[] = [];
    f.ports.logError = (_scope, error) => {
      logged.push(error);
    };
    f.state.injectMode = 'auto';
    const original = f.ports.events.add;
    f.ports.events.add = () => {
      throw new Error('SQLITE_FULL: D:\\Users\\rahasia\\AppData\\draft.db');
    };
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    const d = device(engine, MACS[0] as string);
    expect(d?.status).toBe('failed');
    expect(d?.message).toContain('gagal dicatat');
    expect(JSON.stringify(engine.snapshot())).not.toContain('rahasia');
    expect(logged).toHaveLength(1);
    expect(f.calls.inject).toHaveLength(1);

    // Retry: tulis ulang peristiwa yang sama; perangkat TIDAK di-inject lagi.
    f.ports.events.add = original;
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(statusOf(engine, MACS[0] as string)).toBe('success');
    expect(f.calls.inject).toHaveLength(1);
    expect(f.events).toHaveLength(1);
    await engine.stop();
  });
});

describe('engine: listener abort dan isBusy', () => {
  test('job inject berulang tidak menumpuk listener abort pada signal induk', async () => {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    const signals: AbortSignal[] = [];
    const original = f.ports.sleep;
    f.ports.sleep = (ms, signal) => {
      if (ms >= 1000) signals.push(signal);
      return original(ms, signal);
    };
    f.state.leases = [{ ip: IPS[0] as string, mac: MACS[0] as string }];
    engine.start(cfg());
    await f.advance(0);
    const parent = signals[0] as AbortSignal;
    const baseline = getEventListeners(parent, 'abort').length;
    for (let i = 0; i < 25; i += 1) {
      engine.injectDevice(MACS[0] as string);
      await f.advance(0);
      f.finishInject(IPS[0] as string, { ok: false, stage: 'failed', message: 'gagal' });
      await f.advance(0);
      expect(statusOf(engine, MACS[0] as string)).toBe('failed');
    }
    expect(getEventListeners(parent, 'abort').length).toBeLessThanOrEqual(baseline);
    await engine.stop();
  });

  test('isBusy tetap true sampai inject yang dibatalkan stop() benar-benar selesai', async () => {
    const { f, engine } = await withReady(1);
    let settle: (() => void) | null = null;
    f.ports.inject = () =>
      new Promise((resolve) => {
        settle = () => resolve({ ok: false, stage: 'cancelled', message: 'Dibatalkan' });
      });
    engine.injectDevice(MACS[0] as string);
    await f.advance(0);
    expect(engine.isBusy()).toBe(true);
    const stopped = engine.stop();
    await f.advance(0);
    expect(engine.snapshot().running).toBe(false);
    expect(engine.isBusy()).toBe(true);
    (settle as unknown as () => void)();
    await stopped;
    expect(engine.isBusy()).toBe(false);
  });

  test('isBusy: false saat diam, true selama ada yang antre atau injecting', async () => {
    const { f, engine } = await withReady(1);
    expect(engine.isBusy()).toBe(false);
    engine.injectDevice(MACS[0] as string);
    expect(engine.isBusy()).toBe(true);
    await f.advance(0);
    f.finishInject(IPS[0] as string);
    await f.advance(0);
    expect(engine.isBusy()).toBe(false);
    await engine.stop();
  });
});

const MSG_READY_CANCELLED = 'Siap inject (dibatalkan; tidak diulang Auto Inject)';
const MSG_QUEUE_CANCELLED = 'Dibatalkan (masih antri)';

describe('engine: Auto Inject tak mengulang perangkat yang dibatalkan operator', () => {
  const A = MACS[0] as string;
  const B = MACS[1] as string;
  const C = MACS[2] as string;
  const leaseOf = (index: number) => ({ ip: IPS[index] as string, mac: MACS[index] as string });
  type Fake = ReturnType<typeof createFakePorts>;

  /** Auto Inject meng-inject perangkat pertama, operator membatalkannya, sesinya langsung tertutup. */
  async function cancelled() {
    const { f, engine } = await withReady(1, { autoInject: true });
    engine.cancelDevice(A);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(1);
    expect(device(engine, A)).toMatchObject({ status: 'failed', message: 'Dibatalkan' });
    return { f, engine };
  }

  /** Perangkat dicabut sebentar lalu muncul lagi dengan lease yang sama. */
  async function reconnect(f: Fake) {
    f.state.leases = [];
    await f.advance(10_000);
    f.state.leases = [leaseOf(0)];
    await f.advance(10_000);
  }

  /** Perangkat pertama di-inject Auto Inject, sisanya antre (satu per satu). */
  async function queuedBehind(n: number) {
    const run = await withReady(n, { autoInject: true, parallel: false });
    expect(statusOf(run.engine, A)).toBe('injecting');
    for (const mac of MACS.slice(1, n)) expect(statusOf(run.engine, mac)).toBe('queued');
    return run;
  }

  test.each([
    ['lease hilang sebentar lalu kembali', reconnect],
    [
      'IP lease berganti',
      async (f: Fake) => {
        f.state.leases = [{ ip: '10.0.0.99', mac: A }];
        await f.advance(10_000);
      },
    ],
    [
      'hilang lebih dari 60 dtk, dibuang, lalu muncul lagi',
      async (f: Fake) => {
        f.state.leases = [];
        await f.advance(70_000);
        f.state.leases = [leaseOf(0)];
        await f.advance(10_000);
      },
    ],
    [
      'ping putus lalu pulih tanpa perubahan lease',
      async (f: Fake) => {
        f.state.ping = () => false;
        await f.advance(5000);
        f.state.ping = () => true;
        await f.advance(5000);
      },
    ],
  ])('dibatalkan saat di-inject, lalu %s: tidak di-inject ulang', async (_label, disturb) => {
    const { f, engine } = await cancelled();
    await disturb(f);
    expect(f.calls.inject).toHaveLength(1);
    expect(device(engine, A)).toMatchObject({ status: 'ready', message: MSG_READY_CANCELLED });
    await engine.stop();
  });

  test('dibatalkan tetapi suksesnya datang dalam masa tenggang: penanda batalnya dilepas', async () => {
    const { f, engine } = await withReady(1);
    let succeed = (): void => undefined;
    f.ports.inject = () =>
      new Promise((resolve) => {
        succeed = () => resolve({ ok: true, stage: 'completed', message: 'Selesai' });
      });
    engine.injectDevice(A);
    await f.advance(0);
    engine.cancelDevice(A);
    succeed();
    await f.advance(0);
    expect(statusOf(engine, A)).toBe('success');
    f.state.leases = [];
    await f.advance(70_000);
    f.state.leases = [leaseOf(0)];
    await f.advance(10_000);
    expect(device(engine, A)).toMatchObject({ status: 'ready', message: 'Siap inject' });
    await engine.stop();
  });

  const RELEASES: [string, (engine: Engine) => void][] = [
    [
      'penahan draft dilepas',
      (engine) => {
        engine.setBlocked('Draft penuh');
        engine.setBlocked(null);
      },
    ],
    [
      'penahan unduhan bundel dilepas',
      (engine) => {
        engine.setHold('Bundel sedang diunduh');
        engine.setHold(null);
      },
    ],
    [
      'Auto Inject dinyalakan ulang',
      (engine) => {
        engine.setAutoInject(false);
        engine.setAutoInject(true);
      },
    ],
  ];

  test.each(RELEASES)('dibatalkan saat antre, lalu %s: tidak diantre lagi', async (_label, act) => {
    const { f, engine } = await queuedBehind(2);
    engine.cancelDevice(B);
    f.finishInject(IPS[0] as string);
    await f.advance(0);
    act(engine);
    await f.advance(5000);
    expect(f.calls.inject).toHaveLength(1);
    expect(device(engine, B)).toMatchObject({ status: 'ready', message: MSG_QUEUE_CANCELLED });
    await engine.stop();
  });

  test('dibatalkan selagi ditahan penahan: penahan dilepas tak mengantrenya lagi', async () => {
    const { f, engine } = await queuedBehind(2);
    engine.setBlocked('Draft penuh');
    engine.cancelDevice(B);
    expect(device(engine, B)?.message).toBe(MSG_QUEUE_CANCELLED);
    f.finishInject(IPS[0] as string);
    await f.advance(0);
    engine.setBlocked(null);
    await f.advance(5000);
    expect(f.calls.inject).toHaveLength(1);
    await engine.stop();
  });

  test.each([false, true])(
    'Cancel All (antrean ditahan penahan: %s) lalu Auto Inject dinyalakan: tak satu pun diulang; Retry tetap bisa',
    async (held) => {
      const { f, engine } = await queuedBehind(3);
      if (held) engine.setBlocked('Draft penuh');
      engine.cancelAll();
      await f.advance(0);
      engine.setBlocked(null);
      engine.setAutoInject(true);
      await f.advance(5000);
      expect(f.calls.inject).toHaveLength(1);
      expect(device(engine, A)).toMatchObject({ status: 'failed', message: 'Dibatalkan' });
      for (const mac of [B, C]) {
        expect(device(engine, mac)).toMatchObject({
          status: 'ready',
          message: MSG_QUEUE_CANCELLED,
        });
      }
      engine.injectDevice(B);
      await f.advance(0);
      expect(statusOf(engine, B)).toBe('injecting');
      await engine.stop();
    },
  );

  test('Cancel All selagi menunggu percobaan ulang verifikasi lease: tidak diulang', async () => {
    const f = createFakePorts();
    const engine = createMultiEngine(f.ports);
    f.state.leases = [leaseOf(0)];
    f.state.infoDelay = 100;
    engine.start(cfg({ autoInject: true }));
    await f.advance(0);
    f.state.leases = null;
    await f.advance(100);
    expect(device(engine, A)?.message).toBe('Gagal memeriksa lease, coba lagi');
    engine.cancelAll();
    expect(device(engine, A)?.message).toBe(MSG_QUEUE_CANCELLED);
    f.state.leases = [leaseOf(0)];
    engine.setAutoInject(true);
    await f.advance(20_000);
    expect(f.calls.inject).toHaveLength(0);
    await engine.stop();
  });

  test.each([
    ['Retry perangkat', (engine: Engine) => engine.injectDevice(A)],
    ['Inject All', (engine: Engine) => engine.injectAll()],
  ])('%s meng-inject perangkat bertanda yang siap dan melepas penandanya', async (_label, act) => {
    const { f, engine } = await cancelled();
    await reconnect(f);
    act(engine);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(2);
    // Gagal biasa sesudahnya diulang Auto Inject seperti perangkat lain.
    f.finishInject(IPS[0] as string, { ok: false, stage: 'failed', message: 'gagal' });
    await f.advance(0);
    await reconnect(f);
    expect(f.calls.inject).toHaveLength(3);
    await engine.stop();
  });

  test.each([
    [
      'antrean dihentikan',
      (engine: Engine) => {
        engine.stopQueue();
        engine.injectDevice(A);
        engine.setAutoInject(true);
      },
    ],
    [
      'Retry ditolak penahan',
      (engine: Engine) => {
        engine.setBlocked('Draft penuh');
        engine.injectDevice(A);
        engine.setBlocked(null);
      },
    ],
    [
      'Inject All ditolak penahan',
      (engine: Engine) => {
        engine.setBlocked('Draft penuh');
        engine.injectAll();
        engine.setBlocked(null);
      },
    ],
  ])('permintaan manual yang ditolak (%s) tidak melepas penanda', async (_label, act) => {
    const { f, engine } = await cancelled();
    await reconnect(f);
    act(engine);
    await f.advance(5000);
    expect(f.calls.inject).toHaveLength(1);
    expect(device(engine, A)?.message).toBe(MSG_READY_CANCELLED);
    await engine.stop();
  });

  test('Retry yang ditolak karena sesi masih terbuka tidak melepas penanda', async () => {
    const { f, engine } = await withReady(1);
    const sessions = hangingInjects(f);
    engine.injectDevice(A);
    await f.advance(0);
    engine.cancelDevice(A);
    await f.advance(31_000);
    await reconnect(f);
    engine.injectDevice(A);
    engine.setAutoInject(true);
    await f.advance(0);
    sessions[0]?.close();
    await f.advance(5000);
    expect(sessions).toHaveLength(1);
    expect(device(engine, A)).toMatchObject({ status: 'ready', message: MSG_READY_CANCELLED });
    await engine.stop();
  });

  test('Retry pada perangkat yang kredensialnya habis melepas penanda', async () => {
    const { f, engine } = await cancelled();
    const working = f.state.info;
    f.state.info = () => ({ ok: false, error: 'PERMISSION_DENIED' });
    f.state.leases = [{ ip: '10.0.0.99', mac: A }];
    await f.advance(10_000);
    expect(device(engine, A)?.message).toBe('Permission denied!!!');
    f.state.info = working;
    engine.injectDevice(A);
    await f.advance(5000);
    expect(f.calls.inject).toHaveLength(2);
    await engine.stop();
  });

  test('pesan "SN sudah terdaftar" didahulukan atas pesan dibatalkan', async () => {
    const { f, engine } = await cancelled();
    await reconnect(f);
    engine.setRegistered([serialOfIp(IPS[0] as string)]);
    expect(device(engine, A)?.message).toBe('Siap inject (SN sudah terdaftar)');
    engine.setRegistered([]);
    expect(device(engine, A)?.message).toBe(MSG_READY_CANCELLED);
    await engine.stop();
  });

  test('Cancel pada perangkat yang tak antre atau berjalan tidak menandainya', async () => {
    const { f, engine } = await withReady(1);
    engine.cancelDevice(A);
    engine.setAutoInject(true);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(1);
    await engine.stop();
  });

  test('Stop Antrean tidak menandai: menyalakan Auto Inject melanjutkan antrean', async () => {
    const { f, engine } = await queuedBehind(2);
    engine.stopQueue();
    f.finishInject(IPS[0] as string);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(1);
    engine.setAutoInject(true);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(2);
    await engine.stop();
  });

  test.each([
    ['antrean biasa', (_engine: Engine) => undefined],
    ['antrean yang sedang ditahan', (engine: Engine) => engine.setHold('Bundel sedang diunduh')],
  ])('Stop Antrean lalu Cancel All menandai yang dijeda (%s)', async (_label, before) => {
    const { f, engine } = await queuedBehind(2);
    before(engine);
    engine.stopQueue();
    engine.cancelAll();
    await f.advance(0);
    engine.setHold(null);
    engine.setAutoInject(true);
    await f.advance(5000);
    expect(f.calls.inject).toHaveLength(1);
    expect(device(engine, B)).toMatchObject({ status: 'ready', message: MSG_QUEUE_CANCELLED });
    await engine.stop();
  });

  test('antrean yang sudah dilanjutkan tak lagi dianggap dijeda oleh Cancel All', async () => {
    const { f, engine } = await queuedBehind(2);
    engine.stopQueue();
    engine.setRegistered([serialOfIp(IPS[1] as string)]);
    engine.setAutoInject(true); // melanjutkan antrean; B terdaftar sehingga tak diantre lagi
    engine.cancelAll();
    await f.advance(0);
    engine.setRegistered([]);
    engine.setAutoInject(true);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(2);
    expect(f.calls.inject[1]?.ip).toBe(IPS[1] as string);
    await engine.stop();
  });

  test('pembatalan oleh penahan tidak menandai: antrean Auto Inject jalan lagi setelah lepas', async () => {
    const { f, engine } = await queuedBehind(2);
    engine.setHold('Bundel sedang diunduh');
    f.finishInject(IPS[0] as string);
    await f.advance(0);
    engine.setHold(null);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(2);
    await engine.stop();
  });

  test('pembatalan oleh pencabutan lease tidak menandai: perangkat yang antre lalu hilang tetap di-inject', async () => {
    const { f, engine } = await queuedBehind(2);
    f.state.leases = [leaseOf(0)];
    await f.advance(10_000);
    f.state.leases = [leaseOf(0), leaseOf(1)];
    await f.advance(10_000);
    f.finishInject(IPS[0] as string);
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(2);
    await engine.stop();
  });

  test('batch baru mulai bersih', async () => {
    const { f, engine } = await cancelled();
    await engine.stop();
    engine.start(cfg({ autoInject: true }));
    await f.advance(0);
    expect(f.calls.inject).toHaveLength(2);
    await engine.stop();
  });

  test('gagal biasa (bukan dibatalkan operator) lalu tersambung ulang tetap diulang', async () => {
    const { f, engine } = await withReady(1, { autoInject: true });
    f.finishInject(IPS[0] as string, { ok: false, stage: 'failed', message: 'gagal' });
    await f.advance(0);
    await reconnect(f);
    expect(f.calls.inject).toHaveLength(2);
    await engine.stop();
  });
});
