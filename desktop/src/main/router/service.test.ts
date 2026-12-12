import type {
  MndpDevice,
  MndpSearch,
  RotationOutcome,
  RouterFacts,
  RouterProbe,
} from '@countrylock/router';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { attemptCredentialRotation } from './credential-rotation';
import type { listenMndp } from './mndp-listener';
import type { probeRouter } from './rest-client';
import type { RouterCredentialEntry, RouterCredentialStore } from './router-credential-store';
import { createRouterService } from './service';

const ROUTER_IP = '192.168.88.2';
const HASH = 'a'.repeat(64);
const SENTINEL = `pw-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}-RAHASIA`;

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}
function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const facts = (over: Partial<RouterFacts> = {}): RouterFacts => ({
  version: '7.22.2 (stable)',
  board: 'RB850Gx2',
  identity: 'Country Lock - 03',
  deviceMode: { fetch: 'true', flagged: 'false' },
  marker: { readable: true, source: null },
  ...over,
});
const OK: RouterProbe = { ok: true, facts: facts() };
const UNREACHABLE: RouterProbe = { ok: false, outcome: 'unreachable' };
const AUTH_FAILED: RouterProbe = { ok: false, outcome: 'auth-failed' };

const device = (identity: string, addresses: string[]): MndpDevice => ({
  key: identity,
  identity,
  board: 'RB850Gx2',
  version: '7.22.2',
  addresses,
});

interface Bundle {
  routerIp: string;
  username: string;
  password: string;
  routerHash: string;
  number?: number;
}

function setup(opts: { periodMs?: number; searchSeconds?: number } = {}) {
  let bundle: Bundle | null = {
    routerIp: ROUTER_IP,
    username: 'admin',
    password: SENTINEL,
    routerHash: HASH,
  };
  let ready = true;
  let injecting = false;
  let visible = true;
  let clock = 1000;
  let bundleReads = 0;
  const probeQueue: Array<() => Promise<RouterProbe>> = [];
  const listenQueue: Array<(signal: AbortSignal | undefined) => Promise<MndpSearch>> = [];
  const rotateQueue: Array<() => Promise<RotationOutcome>> = [];
  const signals: Array<AbortSignal | undefined> = [];

  const probe = vi.fn(async () => {
    const next = probeQueue.shift();
    return next ? next() : OK;
  }) as unknown as typeof probeRouter & ReturnType<typeof vi.fn>;
  const listen = vi.fn(async (options: { signal?: AbortSignal }) => {
    signals.push(options.signal);
    const next = listenQueue.shift();
    return next ? next(options.signal) : { listening: true, devices: [] };
  }) as unknown as typeof listenMndp & ReturnType<typeof vi.fn>;
  // Peta identitas->kredensial TRIVIAL (bukan `createRouterCredentialStore` Task 2 sungguhan -- tes `service.ts`
  // hanya butuh sesuatu yang MEMATUHI `RouterCredentialStore`, tak perlu disk/enkripsi): dibagi dengan
  // `rotateCredential` di bawah hanya lewat prop ini, persis pola suntik `deps.credentialStore` sungguhan.
  const credentials = new Map<string, RouterCredentialEntry>();
  const credentialStore: RouterCredentialStore = {
    get: (identity) => credentials.get(identity) ?? null,
    set: (identity, value) => credentials.set(identity, value),
  };
  const rotateCalls: Array<{
    host: string;
    username: string;
    activePassword: string;
    routerIdentity: string;
  }> = [];
  const rotateCredential = vi.fn(
    async (options: Parameters<typeof attemptCredentialRotation>[0]) => {
      rotateCalls.push({
        host: options.host,
        username: options.username,
        activePassword: options.activePassword,
        routerIdentity: options.routerIdentity,
      });
      const next = rotateQueue.shift();
      return next ? next() : 'unknown-credentials';
    },
  ) as unknown as typeof attemptCredentialRotation & ReturnType<typeof vi.fn>;

  const service = createRouterService({
    probe,
    listen,
    bundle: () => {
      bundleReads += 1;
      return bundle;
    },
    networkReady: () => ready,
    injecting: () => injecting,
    windowVisible: () => visible,
    now: () => clock,
    periodMs: opts.periodMs ?? 60_000,
    searchSeconds: opts.searchSeconds ?? 65,
    credentialStore,
    rotateCredential,
  });
  const emitted: ReturnType<typeof service.status>[] = [];
  service.onChange((s) => emitted.push(s));

  return {
    service,
    probe,
    listen,
    probeQueue,
    listenQueue,
    signals,
    emitted,
    credentialStore,
    credentials,
    rotateCredential,
    rotateQueue,
    rotateCalls,
    setBundle: (b: Bundle | null) => {
      bundle = b;
    },
    setReady: (v: boolean) => {
      ready = v;
    },
    setInjecting: (v: boolean) => {
      injecting = v;
    },
    setVisible: (v: boolean) => {
      visible = v;
    },
    advanceClock: (ms: number) => {
      clock += ms;
    },
    bundle: () => bundle,
    bundleReads: () => bundleReads,
    /** Bundel saat ini (selalu ada di tes yang memanggilnya). */
    current: () => bundle as Bundle,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('verdict awal', () => {
  test('bundel ada dan jaringan siap = checking', () => {
    expect(setup().service.status().verdict.kind).toBe('checking');
  });

  test('jaringan belum siap = waiting-network', () => {
    const t = setup();
    t.setReady(false);
    expect(t.service.status().verdict.kind).toBe('waiting-network');
  });

  test('tanpa bundel = no-bundle', () => {
    const t = setup();
    t.setBundle(null);
    expect(t.service.status().verdict.kind).toBe('no-bundle');
    expect(t.service.status().router).toBeNull();
  });
});

describe('pemeriksaan', () => {
  test('sukses = ok dengan fakta dan marker', async () => {
    const t = setup();
    const status = await t.service.check();
    expect(status.verdict.kind).toBe('ok');
    expect(status.router).toEqual({
      version: '7.22.2 (stable)',
      board: 'RB850Gx2',
      identity: 'Country Lock - 03',
      marker: 'none',
      deviceModeKnown: true,
      flagged: false,
    });
    expect(status.checkedAt).toBe(1000);
    expect(status.busy).toBe(false);
    expect(t.probe).toHaveBeenCalledWith({
      host: ROUTER_IP,
      username: 'admin',
      password: SENTINEL,
      signal: expect.any(AbortSignal),
    });
    expect(t.listen).not.toHaveBeenCalled();
  });

  test('flagged "true" dan device-mode tak terbaca dilaporkan', async () => {
    const t = setup();
    t.probeQueue.push(async () => ({
      ok: true,
      facts: facts({ deviceMode: { flagged: 'true' } }),
    }));
    const flagged = await t.service.check();
    expect(flagged.router?.flagged).toBe(true);
    t.probeQueue.push(async () => ({ ok: true, facts: facts({ deviceMode: null }) }));
    const unknown = await t.service.check();
    expect(unknown.router?.deviceModeKnown).toBe(false);
  });

  test('unreachable = searching (diumumkan), lalu found-elsewhere', async () => {
    const t = setup();
    const found = defer<MndpSearch>();
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(() => found.promise);
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('searching');
    expect(t.service.status().busy).toBe(true);
    expect(t.emitted.map((s) => s.verdict.kind)).toContain('searching');
    found.resolve({ listening: true, devices: [device('Router B', ['192.168.88.7'])] });
    const status = await done;
    expect(status.verdict.kind).toBe('found-elsewhere');
    expect(status.found).toEqual([
      { identity: 'Router B', board: 'RB850Gx2', addresses: ['192.168.88.7'] },
    ]);
    expect(status.busy).toBe(false);
    expect(t.listen).toHaveBeenCalledWith({ seconds: 65, signal: expect.any(AbortSignal) });
  });

  test('unreachable + perangkat beralamat routerIp = rest-off; tanpa perangkat = not-found', async () => {
    const t = setup();
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(async () => ({
      listening: true,
      devices: [device('A', ['10.0.0.1', ROUTER_IP])],
    }));
    expect((await t.service.check()).verdict.kind).toBe('rest-off');
    t.probeQueue.push(async () => UNREACHABLE);
    expect((await t.service.check()).verdict.kind).toBe('not-found');
  });

  test('bind MNDP gagal (listening false) = not-found', async () => {
    const t = setup();
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(async () => ({ listening: false, devices: [] }));
    expect((await t.service.check()).verdict.kind).toBe('not-found');
  });

  test('listen yang melempar = not-found, bukan crash', async () => {
    const t = setup();
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(async () => {
      throw new Error('boom');
    });
    expect((await t.service.check()).verdict.kind).toBe('not-found');
  });

  test('hasil probe lain langsung dinilai tanpa mendengar MNDP', async () => {
    const t = setup();
    t.probeQueue.push(async () => ({ ok: false, outcome: 'auth-failed' }));
    expect((await t.service.check()).verdict.kind).toBe('auth-failed');
    expect(t.listen).not.toHaveBeenCalled();
  });

  test('check() saat sibuk tidak memanggil probe kedua', async () => {
    const t = setup();
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    const first = t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    const second = await t.service.check();
    expect(second.busy).toBe(true);
    expect(t.probe).toHaveBeenCalledTimes(1);
    slow.resolve(OK);
    expect((await first).verdict.kind).toBe('ok');
    expect(t.probe).toHaveBeenCalledTimes(1);
  });

  test('check() diabaikan selama inject berjalan', async () => {
    const t = setup();
    t.setInjecting(true);
    await t.service.check();
    expect(t.probe).not.toHaveBeenCalled();
  });

  test('routerIp kosong atau bukan IPv4 = unavailable tanpa memanggil probe', async () => {
    const t = setup();
    for (const routerIp of ['', 'abc', '999.1.1.1', 'localhost']) {
      t.setBundle({ routerIp, username: 'admin', password: SENTINEL, routerHash: HASH });
      const status = await t.service.check();
      expect(status.verdict.kind).toBe('unavailable');
    }
    expect(t.probe).not.toHaveBeenCalled();
    expect(t.listen).not.toHaveBeenCalled();
  });

  test('alamat router tak sah: unavailable dengan pesan khusus', async () => {
    const t = setup();
    t.setBundle({ routerIp: '', username: 'admin', password: SENTINEL, routerHash: HASH });
    const status = await t.service.check();
    expect(status.verdict.kind).toBe('unavailable');
    expect(status.verdict.message).toBe(
      'Alamat router di bundel tidak sah. Hubungi admin untuk memperbaikinya.',
    );
  });

  test('probe yang melempar = unavailable', async () => {
    const t = setup();
    t.probeQueue.push(async () => {
      throw new Error('aneh');
    });
    expect((await t.service.check()).verdict.kind).toBe('unavailable');
  });

  test('emit hanya saat status (tanpa checkedAt) berubah; pendengar yang melempar tak mengganggu', async () => {
    const t = setup();
    t.service.onChange(() => {
      throw new Error('pendengar rusak');
    });
    await t.service.check();
    t.setReady(false);
    t.service.networkChanged();
    const count = t.emitted.length;
    // masukan berubah lagi tetapi status sama (waiting-network): tak ada emit
    t.service.networkChanged();
    t.service.bundleChanged();
    expect(t.emitted).toHaveLength(count);
    expect(t.emitted.at(-1)?.verdict.kind).toBe('waiting-network');
  });

  test('pemeriksaan berulang dengan hasil sama tidak mengubah verdict yang diumumkan; checkedAt diperbarui', async () => {
    const t = setup();
    await t.service.check();
    const count = t.emitted.length;
    t.advanceClock(5000);
    await t.service.check();
    // hanya perubahan `busy` yang diumumkan (verdict dan isi lain tak berubah)
    expect(t.emitted.slice(count).every((s) => s.verdict.kind === 'ok')).toBe(true);
    expect(t.service.status().checkedAt).toBe(6000);
  });

  test('onChange mengembalikan fungsi berhenti', async () => {
    const t = setup();
    const cb = vi.fn();
    const off = t.service.onChange(cb);
    off();
    await t.service.check();
    expect(cb).not.toHaveBeenCalled();
  });
});

describe('masukan berubah', () => {
  test('bundleChanged() saat searching membatalkan pendengar, membuang hasil lama, lalu memeriksa ulang', async () => {
    const t = setup();
    const oldSearch = defer<MndpSearch>();
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(() => oldSearch.promise);
    void t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('searching');
    const oldSignal = t.signals[0];
    expect(oldSignal?.aborted).toBe(false);

    // pemeriksaan baru: router di bundel baru langsung menjawab
    t.probeQueue.push(async () => OK);
    t.service.bundleChanged();
    expect(oldSignal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('ok');

    // hasil pencarian lama yang terlambat tidak menimpa
    oldSearch.resolve({ listening: true, devices: [device('Lama', ['10.9.9.9'])] });
    await vi.advanceTimersByTimeAsync(0);
    const status = t.service.status();
    expect(status.verdict.kind).toBe('ok');
    expect(status.found).toEqual([]);
    expect(status.busy).toBe(false);
  });

  test('hasil probe lama yang terlambat dibuang setelah bundel berganti', async () => {
    const t = setup();
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    void t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    t.probeQueue.push(async () => ({ ok: false, outcome: 'auth-failed' }));
    t.service.bundleChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('auth-failed');
    slow.resolve(OK);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('auth-failed');
  });

  test('bundleChanged() menjadi checking bila jaringan belum siap, tanpa memeriksa', async () => {
    const t = setup();
    await t.service.check();
    t.setReady(false);
    t.service.bundleChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('waiting-network');
    expect(t.probe).toHaveBeenCalledTimes(1);
  });

  test('networkChanged() dari tidak siap menjadi siap memicu pemeriksaan', async () => {
    const t = setup();
    t.setReady(false);
    t.service.networkChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).not.toHaveBeenCalled();
    t.setReady(true);
    t.service.networkChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).toHaveBeenCalledTimes(1);
    expect(t.service.status().verdict.kind).toBe('ok');
  });

  test('bundel hilang lewat bundleChanged() = no-bundle dan tanpa probe', async () => {
    const t = setup();
    await t.service.check();
    t.setBundle(null);
    t.service.bundleChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('no-bundle');
    expect(t.probe).toHaveBeenCalledTimes(1);
  });
});

describe('hasil milik bundel yang lain', () => {
  test('hasil tersimpan untuk bundel lama tak pernah dinilai terhadap hash bundel baru (checking)', async () => {
    const t = setup();
    t.probeQueue.push(async () => ({ ok: true, facts: facts({ identity: 'Router A' }) }));
    expect((await t.service.check()).verdict.kind).toBe('ok');
    // bundel berganti tanpa pemberitahuan: hash router berbeda
    t.setBundle({ ...t.current(), routerHash: 'b'.repeat(64), number: 2 });
    const status = t.service.status();
    expect(status.verdict.kind).toBe('checking');
    expect(status.router).toBeNull();
  });

  test('bundel yang sama dengan masukan sama tetap menampilkan hasilnya', async () => {
    const t = setup();
    await t.service.check();
    expect(t.service.status().verdict.kind).toBe('ok');
  });

  test('pemeriksaan yang selesai setelah masukannya berubah (tanpa pemberitahuan) dibuang', async () => {
    const t = setup();
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    t.setBundle({ ...t.current(), routerHash: 'c'.repeat(64) });
    // hasil lama (router A) tak boleh tampil; yang baru diperiksa ulang dengan bundel sekarang
    t.probeQueue.push(async () => ({ ok: true, facts: facts({ identity: 'Router baru' }) }));
    slow.resolve({ ok: true, facts: facts({ identity: 'Router lama' }) });
    await done;
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().router?.identity).toBe('Router baru');
  });

  test('probe menerima signal; bundleChanged() membatalkannya', async () => {
    const t = setup();
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    void t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    const options = (t.probe as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      signal: AbortSignal;
    };
    expect(options.signal.aborted).toBe(false);
    t.probeQueue.push(async () => OK);
    t.service.bundleChanged();
    expect(options.signal.aborted).toBe(true);
    slow.resolve(OK);
    await vi.advanceTimersByTimeAsync(0);
  });
});

describe('bundel berganti diam-diam (tanpa bundleChanged)', () => {
  test('pemeriksaan yang berjalan dibatalkan (signal probe) dan pemeriksaan baru dijalankan', async () => {
    const t = setup();
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    void t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    const first = (t.probe as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      signal: AbortSignal;
    };
    expect(first.signal.aborted).toBe(false);

    t.setBundle({ ...t.current(), routerHash: 'd'.repeat(64), number: 9 });
    // pembacaan status mendeteksinya
    expect(t.service.status().verdict.kind).toBe('checking');
    expect(first.signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).toHaveBeenCalledTimes(2);
    const second = (t.probe as unknown as ReturnType<typeof vi.fn>).mock.calls[1]?.[0] as {
      signal: AbortSignal;
    };
    expect(second.signal.aborted).toBe(false);
    slow.resolve(OK);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('ok');
    expect(t.service.status().busy).toBe(false);
  });

  test('jendela tak terlihat: tak langsung memeriksa, tetapi dijadwalkan sebentar lagi (tak menunggu 60 detik)', async () => {
    const t = setup({ periodMs: 60_000 });
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    t.service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).toHaveBeenCalledTimes(1);
    t.setVisible(false);
    t.setBundle({ ...t.current(), routerHash: 'e'.repeat(64), number: 3 });
    t.service.status();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).toHaveBeenCalledTimes(1);
    // jendela kembali terlihat: pemeriksaan jalan pada jadwal singkat, bukan menunggu periodMs
    t.setVisible(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.probe).toHaveBeenCalledTimes(2);
    t.service.stop();
  });

  test('pemeriksaan yang selesai sesudah bundel berganti diam-diam memeriksa ulang, tak diam di checking', async () => {
    const t = setup();
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    // diganti diam-diam, tetapi tak ada yang membaca status sebelum probe selesai
    t.setBundle({ ...t.current(), routerHash: 'f'.repeat(64), number: 4 });
    slow.resolve(OK);
    await done;
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).toHaveBeenCalledTimes(2);
    expect(t.service.status().verdict.kind).toBe('ok');
  });
});

describe('probe dibatalkan', () => {
  test('hasil cancelled tidak memulai pencarian MNDP dan tidak tampil', async () => {
    const t = setup();
    t.probeQueue.push(async () => ({ ok: false, outcome: 'cancelled' }));
    const status = await t.service.check();
    expect(t.listen).not.toHaveBeenCalled();
    expect(status.verdict.kind).toBe('checking');
  });
});

describe('pemicu masukan menghormati jendela dan inject', () => {
  test('bundleChanged() dan networkChanged() tak memeriksa saat jendela tak terlihat atau inject berjalan', async () => {
    for (const block of ['hidden', 'injecting'] as const) {
      const t = setup();
      if (block === 'hidden') t.setVisible(false);
      else t.setInjecting(true);
      t.service.bundleChanged();
      t.service.networkChanged();
      await vi.advanceTimersByTimeAsync(0);
      expect(t.probe).not.toHaveBeenCalled();
      expect(t.listen).not.toHaveBeenCalled();
      expect(t.service.status().verdict.kind).toBe('checking');
    }
  });

  test('start() tak memeriksa saat jendela tak terlihat', async () => {
    const t = setup();
    t.setVisible(false);
    t.service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).not.toHaveBeenCalled();
    t.service.stop();
  });

  test('begitu jendela terlihat, check() dari renderer menjalankannya', async () => {
    const t = setup();
    t.setVisible(false);
    t.service.bundleChanged();
    t.setVisible(true);
    await t.service.check();
    expect(t.probe).toHaveBeenCalledTimes(1);
  });
});

describe('paused', () => {
  test('injectionChanged() tanpa perubahan nilai injecting() tak menghitung ulang status', async () => {
    const t = setup();
    await t.service.check();
    t.service.status();
    const reads = t.bundleReads();
    const count = t.emitted.length;
    for (let i = 0; i < 5; i += 1) t.service.injectionChanged();
    expect(t.bundleReads()).toBe(reads);
    expect(t.emitted).toHaveLength(count);
    t.setInjecting(true);
    t.service.injectionChanged();
    expect(t.bundleReads()).toBeGreaterThan(reads);
    expect(t.emitted.at(-1)?.paused).toBe(true);
  });

  test('paused mengikuti injecting(); check() tak berlaku saat paused; injectionChanged() mengumumkan', async () => {
    const t = setup();
    expect(t.service.status().paused).toBe(false);
    const count = t.emitted.length;
    t.setInjecting(true);
    t.service.injectionChanged();
    expect(t.service.status().paused).toBe(true);
    expect(t.emitted.length).toBe(count + 1);
    expect(t.emitted.at(-1)?.paused).toBe(true);
    await t.service.check();
    expect(t.probe).not.toHaveBeenCalled();
    t.setInjecting(false);
    t.service.injectionChanged();
    expect(t.service.status().paused).toBe(false);
  });
});

describe('berkala', () => {
  test('start() memeriksa, lalu berulang periodMs sesudah pemeriksaan SELESAI', async () => {
    const t = setup({ periodMs: 1000 });
    const slow = defer<RouterProbe>();
    t.probeQueue.push(() => slow.promise);
    t.service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.probe).toHaveBeenCalledTimes(1);
    // pemeriksaan berjalan 5 detik: tak ada pemeriksaan kedua walau periodMs lewat berkali-kali
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.probe).toHaveBeenCalledTimes(1);
    slow.resolve(OK);
    await vi.advanceTimersByTimeAsync(0);
    // jadwal dihitung sejak selesai: belum ada pemeriksaan kedua sebelum periodMs
    await vi.advanceTimersByTimeAsync(900);
    expect(t.probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(150);
    expect(t.probe).toHaveBeenCalledTimes(2);
    t.service.stop();
  });

  test('dilewati saat inject, jendela tak terlihat, atau jaringan tak siap; jalan lagi saat syarat pulih', async () => {
    const t = setup({ periodMs: 1000 });
    t.setInjecting(true);
    t.service.start();
    await vi.advanceTimersByTimeAsync(3500);
    expect(t.probe).not.toHaveBeenCalled();
    t.setInjecting(false);
    t.setVisible(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.probe).not.toHaveBeenCalled();
    t.setVisible(true);
    t.setReady(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.probe).not.toHaveBeenCalled();
    t.setReady(true);
    await vi.advanceTimersByTimeAsync(1100);
    expect(t.probe).toHaveBeenCalledTimes(1);
    t.service.stop();
  });

  test('pemeriksaan berkala tak memotong pencarian MNDP yang berjalan', async () => {
    const t = setup({ periodMs: 1000 });
    const search = defer<MndpSearch>();
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(() => search.promise);
    t.service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.probe).toHaveBeenCalledTimes(1);
    expect(t.signals[0]?.aborted).toBe(false);
    search.resolve({ listening: true, devices: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().verdict.kind).toBe('not-found');
    t.service.stop();
  });

  test('stop() membatalkan yang berjalan dan menghentikan timer; start() sesudah stop() tak menyalakannya', async () => {
    const t = setup({ periodMs: 1000 });
    const search = defer<MndpSearch>();
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(() => search.promise);
    t.service.start();
    await vi.advanceTimersByTimeAsync(0);
    const signal = t.signals[0];
    t.service.stop();
    expect(signal?.aborted).toBe(true);
    search.resolve({ listening: true, devices: [] });
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.probe).toHaveBeenCalledTimes(1);
    t.service.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.probe).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('sandi tidak bocor', () => {
  test('sentinel tak ada di status, argumen log, maupun galat pada skenario gagal', async () => {
    const logs: unknown[][] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logs.push(args);
      });
    }
    const t = setup();
    const outputs: unknown[] = [];
    const record = () => {
      outputs.push(t.service.status());
      outputs.push(...t.emitted);
    };

    // probe melempar galat yang memuat sandi
    t.probeQueue.push(async () => {
      throw new Error(`gagal dengan sandi ${SENTINEL}`);
    });
    outputs.push(await t.service.check());
    record();

    // router tak terjangkau, dengar MNDP yang melempar galat berisi sandi
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(async () => {
      throw new Error(`dengar gagal ${SENTINEL}`);
    });
    outputs.push(await t.service.check());
    record();

    // auth-failed, sukses, dan found-elsewhere
    t.probeQueue.push(async () => ({ ok: false, outcome: 'auth-failed' }));
    outputs.push(await t.service.check());
    t.probeQueue.push(async () => OK);
    outputs.push(await t.service.check());
    t.probeQueue.push(async () => UNREACHABLE);
    t.listenQueue.push(async () => ({ listening: true, devices: [device('B', ['10.1.1.1'])] }));
    outputs.push(await t.service.check());
    record();

    expect(JSON.stringify(outputs)).not.toContain(SENTINEL);
    expect(JSON.stringify(logs)).not.toContain(SENTINEL);
    // sandi hanya sampai ke probe
    expect(JSON.stringify(t.probe.mock.calls)).toContain(SENTINEL);
  });
});

describe('rotasi kredensial (langkah 4)', () => {
  test('auth-failed memicu rotateCredential dengan routerIdentity = bundle.routerIp (BUKAN routerHash)', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unknown-credentials');
    await t.service.check();
    expect(t.rotateCalls).toEqual([
      {
        host: ROUTER_IP,
        username: 'admin',
        activePassword: SENTINEL,
        routerIdentity: ROUTER_IP, // BUKAN `HASH`
      },
    ]);
  });

  test('probe sukses (bukan auth-failed) TIDAK memicu rotateCredential sama sekali', async () => {
    const t = setup();
    await t.service.check();
    expect(t.rotateCredential).not.toHaveBeenCalled();
    expect(t.service.status().rotation).toBeUndefined();
  });

  test('status().rotation mencerminkan hasil rotasi TERAKHIR untuk pemeriksaan ini', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    const status = await t.service.check();
    expect(status.rotation).toBe('rotation-failed');
    expect(t.service.status().rotation).toBe('rotation-failed');
  });

  test('"unverified" dan "unknown-credentials" juga dilaporkan di status().rotation', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unverified');
    expect((await t.service.check()).rotation).toBe('unverified');

    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unknown-credentials');
    expect((await t.service.check()).rotation).toBe('unknown-credentials');
  });

  test('rotasi "unchanged" memicu probe ULANG dengan sandi bundel aktif -- status akhir TIDAK lagi auth-failed basi', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED); // probe reguler pertama: gagal
    t.rotateQueue.push(async () => 'unchanged'); // rotasi: ternyata sudah cocok
    t.probeQueue.push(async () => OK); // probe ULANG setelah rotasi: sukses
    const status = await t.service.check();
    expect(status.rotation).toBe('unchanged');
    // TANPA probe ulang, verdict akan tetap 'auth-failed' (hasil probe REGULER pertama); dengan probe ulang,
    // status mencerminkan keadaan TERKINI (sudah bekerja), bukan yang basi.
    expect(status.verdict.kind).toBe('ok');
    expect(status.router).not.toBeNull();
    expect(t.probe).toHaveBeenCalledTimes(2); // probe reguler + probe ulang setelah rotasi
  });

  test('rotasi "rotated" JUGA memicu probe ulang', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotated');
    t.probeQueue.push(async () => OK);
    const status = await t.service.check();
    expect(status.rotation).toBe('rotated');
    expect(status.verdict.kind).toBe('ok');
  });

  test('rotasi "rotation-failed"/"unverified"/"unknown-credentials" TIDAK memicu probe ulang -- verdict tetap auth-failed', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    const status = await t.service.check();
    expect(status.verdict.kind).toBe('auth-failed');
    expect(t.probe).toHaveBeenCalledTimes(1); // HANYA probe reguler, tanpa probe ulang
  });

  test('re-probe setelah rotasi yang gagal TETAP melaporkan rotation (bukan ikut gagal diam-diam)', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unchanged');
    t.probeQueue.push(async () => AUTH_FAILED); // probe ulang GAGAL lagi (jaringan berubah lagi di antaranya)
    const status = await t.service.check();
    expect(status.rotation).toBe('unchanged'); // hasil rotasi tetap dilaporkan apa adanya
    expect(status.verdict.kind).toBe('auth-failed'); // tapi verdict ikut hasil probe ulang yang gagal, bukan dipaksa 'ok'
  });

  test('bundleChanged() mereset rotation ke undefined SEBELUM pemeriksaan baru selesai', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.service.status().rotation).toBe('rotation-failed');

    // `injecting: true` membuat `autoEligible()` FALSE: `bundleChanged()` (= `inputChanged()`) menjadwalkan
    // (`schedule()`), BUKAN langsung memulai `runCheck()`. Ini SENGAJA -- bila `runCheck()` langsung berjalan,
    // cabang ganti-kunci di DALAMNYA (`if (resultKey !== runKey) { ...; lastRotation = null; }`) akan ikut
    // mereset `lastRotation` lagi, menyembunyikan (false green) seandainya reset di `inputChanged()` sendiri
    // dihapus -- `status()` harus benar SEGERA setelah `bundleChanged()`, SEBELUM pemeriksaan apa pun berjalan.
    t.setInjecting(true);
    t.setBundle({ ...t.current(), routerHash: 'b'.repeat(64) });
    t.service.bundleChanged();
    expect(t.service.status().rotation).toBeUndefined();
    expect(t.probe).toHaveBeenCalledTimes(1); // hanya pemeriksaan pertama di atas -- belum ada yang baru berjalan
  });

  test('hasil rotasi milik bundel LAMA (berganti selagi rotasi berjalan) dibuang, tak jadi lastRotation bundel baru', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    const rotationDone = defer<RotationOutcome>();
    t.rotateQueue.push(() => rotationDone.promise);
    const checkPromise = t.service.check();
    // Biarkan `runCheck` sampai ke `await deps.rotateCredential(...)` (masih menunggu `rotationDone`).
    await vi.advanceTimersByTimeAsync(0);

    // Bundel berganti SELAGI rotasi masih berjalan.
    t.setBundle({ ...t.current(), routerIp: '192.168.88.3', routerHash: 'c'.repeat(64) });
    t.service.bundleChanged();
    expect(t.service.status().rotation).toBeUndefined();

    // Rotasi bundel LAMA akhirnya selesai -- hasilnya milik masukan yang sudah tak berlaku, harus dibuang.
    rotationDone.resolve('rotated');
    await checkPromise.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(2000); // beri waktu pemeriksaan ulang (bundel baru) berjalan
    expect(t.service.status().rotation).not.toBe('rotated');
  });

  test('BUG (ditemukan advisor, diperbaiki): cache diisi dari probe reguler sukses, sehingga rotasi dapat pulih saat bundel PERTAMA KALI ganti sandi', async () => {
    // Pakai attemptCredentialRotation NYATA (bukan fake rotateCredential setup()) + store Map nyata + fake
    // router BERSTATUS (seperti `fakeRouter` di credential-rotation.test.ts) supaya skenario ujung-ke-ujung
    // genuinely teruji: tanpa perbaikan ini, cache TIDAK PERNAH terisi selama operasi normal (probe reguler
    // yang sukses tak pernah memanggil `rotateCredential` sama sekali, dan `rotateCredential` sendiri hanya
    // menulis cache DI DALAM dirinya) -- sehingga pertama kali bundel berganti sandi (kebijakan rotasi
    // terpusat, router sungguhan belum diberi tahu), langkah 2 `attemptCredentialRotation` SELALU menemukan
    // cache kosong dan berhenti di `'unknown-credentials'`, padahal sandi yang baru saja terbukti bekerja
    // (P1) semestinya tersedia untuk dicoba. Dibuktikan GAGAL dulu sebelum diperbaiki (lihat laporan Task 3).
    const credentials = new Map<string, RouterCredentialEntry>();
    const credentialStore: RouterCredentialStore = {
      get: (id) => credentials.get(id) ?? null,
      set: (id, v) => credentials.set(id, v),
    };
    let bundle: Bundle = {
      routerIp: ROUTER_IP,
      username: 'admin',
      password: 'sandi-P1',
      routerHash: HASH,
    };
    let routerCurrentPassword = 'sandi-P1'; // sandi SUNGGUHAN router (fake), bukan yang DIINGINKAN bundel
    const probe = vi.fn(
      async (opts: { password: string }): Promise<RouterProbe> =>
        opts.password === routerCurrentPassword ? OK : AUTH_FAILED,
    ) as unknown as typeof probeRouter;
    const fetchImpl = (async (input: unknown, init: RequestInit = {}) => {
      const url = typeof input === 'string' ? input : String(input);
      const method = init.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/rest/user')) {
        return new Response(JSON.stringify([{ '.id': '*1', name: 'admin' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'PATCH' && url.endsWith('/rest/user/*1')) {
        const bodyText = typeof init.body === 'string' ? init.body : '';
        const parsed: unknown = bodyText === '' ? {} : JSON.parse(bodyText);
        const password =
          typeof parsed === 'object' && parsed !== null
            ? (parsed as Record<string, unknown>).password
            : undefined;
        if (typeof password === 'string') routerCurrentPassword = password; // tulisan SUNGGUH berlaku
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const service = createRouterService({
      probe,
      listen: vi.fn(async () => ({ listening: true, devices: [] })) as unknown as typeof listenMndp,
      bundle: () => bundle,
      networkReady: () => true,
      injecting: () => false,
      windowVisible: () => true,
      now: () => Date.now(),
      credentialStore,
      // `service.ts` tak mengirim `fetchImpl` ke `rotateCredential` (bawaan `fetch` global) -- disuntikkan di
      // sini saja supaya tes ini dapat mengamati/mengontrol permintaan tulis REST, tanpa mengubah wiring asli.
      rotateCredential: (options, store, p) =>
        attemptCredentialRotation({ ...options, fetchImpl }, store, p),
    });

    // Operasi normal: bundel P1, router sungguhan P1 -- probe sukses.
    await service.check();
    expect(service.status().verdict.kind).toBe('ok');
    expect(credentials.get(ROUTER_IP)).toEqual({ password: 'sandi-P1', at: expect.any(String) }); // cache TERISI

    // Bundel berganti ke P2 (kebijakan rotasi terpusat); router SUNGGUHAN belum tahu -- masih P1.
    bundle = { ...bundle, password: 'sandi-P2' };
    service.bundleChanged(); // memicu runCheck() sendiri (fire-and-forget) -- JANGAN panggil check() lagi di
    // atasnya: check() melihat inflight sudah terisi dan langsung mengembalikan status() TANPA menunggu run
    // baru itu selesai (pola yang sama dipakai tes lain di describe 'masukan berubah').
    await vi.advanceTimersByTimeAsync(0);

    // Rotasi SUNGGUH pulih: probe P2 gagal, cache (P1) berhasil, REST /user/set menulis P2 (autentikasi
    // memakai P1), verifikasi ulang dengan P2 sukses (karena fake router SUNGGUH berganti) -> 'rotated'; probe
    // ulang pasca-rotasi juga sukses, jadi verdict TAK lagi menunjukkan auth-failed basi.
    const status = service.status();
    expect(status.rotation).toBe('rotated');
    expect(status.verdict.kind).toBe('ok');
    expect(routerCurrentPassword).toBe('sandi-P2');
    expect(credentials.get(ROUTER_IP)).toEqual({ password: 'sandi-P2', at: expect.any(String) });
  });

  test('rotation dibersihkan ke undefined begitu probe reguler sukses lagi (bukan hanya saat bundel berganti)', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    const first = await t.service.check();
    expect(first.rotation).toBe('rotation-failed');

    // SAMA bundel (tak ada bundleChanged()); siklus berikutnya probe sukses (mis. operator memperbaiki manual
    // tanpa lewat aplikasi). Tanpa perbaikan ini, kartu akan terus menunjukkan "Rotasi sandi gagal" berdampingan
    // dengan "Router terhubung" sampai bundel berganti -- padahal peringatan itu sudah tak berlaku lagi.
    t.probeQueue.push(async () => OK);
    const second = await t.service.check();
    expect(second.verdict.kind).toBe('ok');
    expect(second.rotation).toBeUndefined();
  });

  test('probe reguler sukses mengisi cache bila beda, TAPI tak menulis ulang berkas tiap siklus bila sandi sama', async () => {
    const t = setup();
    const setSpy = vi.spyOn(t.credentialStore, 'set');
    await t.service.check(); // probe sukses dengan SENTINEL (bawaan `setup()`)
    expect(t.credentials.get(ROUTER_IP)).toEqual({ password: SENTINEL, at: expect.any(String) });
    expect(setSpy).toHaveBeenCalledTimes(1);

    await t.service.check(); // sandi SAMA lagi -- `RouterCredentialStore.set` menulis ulang SELURUH berkas
    // terenkripsi tiap panggilan (Task 2), jadi harus dihindari bila tak ada yang benar-benar berubah.
    expect(setSpy).toHaveBeenCalledTimes(1);
  });
});
