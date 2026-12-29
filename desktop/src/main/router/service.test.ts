import {
  type BundleRouterFile,
  diffRouter,
  type MndpDevice,
  type MndpSearch,
  type RotationOutcome,
  type RouterDiff,
  type RouterFacts,
  type RouterInventory,
  type RouterProbe,
} from '@countrylock/router';
import type { ClProfile } from '@shared/countrylock-bundle';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { readBridgePortBridges, writeMarker } from './apply-client';
import { attemptCredentialRotation } from './credential-rotation';
import type { listenMndp } from './mndp-listener';
import type { probeRouter } from './rest-client';
import type { RouterCredentialEntry, RouterCredentialStore } from './router-credential-store';
import type { RouterSyncOptions, readAndDiff } from './router-sync';
import { createRouterService } from './service';

/** Selisih router (langkah 2) MINIMAL untuk tes C1 (perbaikan final putaran whole-branch, review akhir) --
 *  hanya `clean` yang dibaca kode di bawah; isi array sub-koleksi tak berpengaruh, jadi dibiarkan kosong. */
function diffFixture(clean: boolean): RouterDiff {
  return {
    bridges: [],
    addresses: [],
    dhcpServers: [],
    dhcpNetworks: [],
    nat: [],
    orphanPools: [],
    clean,
  };
}
const INVENTORY_FIXTURE: RouterInventory = {
  bridges: [],
  addresses: [],
  pools: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
};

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
  serialNumber: 'AB1234567890',
  deviceMode: { fetch: 'true', flagged: 'false' },
  marker: { readable: true, source: null },
  files: { record: null, listing: [] },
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
  files: BundleRouterFile[];
  number?: number;
}

function setup(opts: { periodMs?: number; searchSeconds?: number } = {}) {
  let bundle: Bundle | null = {
    routerIp: ROUTER_IP,
    username: 'admin',
    password: SENTINEL,
    routerHash: HASH,
    files: [],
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

  // C1 (perbaikan final putaran whole-branch, review akhir): silent-write penanda `qc-state`. Bawaan
  // `routerSyncOptionsResult = null` membuatnya berhenti SEKETIKA tanpa pernah memanggil
  // `readAndDiff`/`readBridgePortBridges`/`writeMarker` -- SEMUA tes lama di berkas ini (yang tak menguji C1
  // secara khusus) tetap berjalan TANPA tersentuh fitur ini sama sekali. Tes C1 mengaktifkannya lewat
  // `enableSilentWrite()`/`setRouterSyncOptions(...)` di bawah.
  const OPTIONS_FIXTURE: RouterSyncOptions & { profiles: ClProfile[] } = {
    host: ROUTER_IP,
    username: 'admin',
    password: SENTINEL,
    routerHash: HASH,
    files: [],
    routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    nat: [],
    network: { computerIp: '192.168.88.10', prefixLength: 24 },
    profiles: [],
  };
  let routerSyncOptionsResult: (RouterSyncOptions & { profiles: ClProfile[] }) | null = null;
  const routerSyncOptionsOfCalls: unknown[] = [];
  const routerSyncOptionsOf = vi.fn((b: unknown) => {
    routerSyncOptionsOfCalls.push(b);
    return routerSyncOptionsResult;
  }) as unknown as (bundle: Bundle) => (RouterSyncOptions & { profiles: ClProfile[] }) | null;

  // I-1 (re-review putaran 2, menggantikan `routerBusyValue` baca-saja): fake klaim/lepas mutual exclusion
  // SAMA dengan `IpcHandle.acquireRouterWrite`/`releaseRouterWrite` nyata (`ipc.ts`) -- `setRouterWriteHeld`
  // di bawah memainkan peran "jalur LAIN (apply manual) memegang kunci", LANGSUNG mengubah flag TANPA lewat
  // `acquireRouterWrite` fake ini (persis bagaimana `routerApplyInFlight` nyata adalah SATU primitif yang
  // dibagi kedua jalur).
  let routerWriteHeld = false;
  const acquireRouterWrite = vi.fn((): boolean => {
    if (routerWriteHeld) return false;
    routerWriteHeld = true;
    return true;
  });
  const releaseRouterWrite = vi.fn((): void => {
    routerWriteHeld = false;
  });

  const readAndDiffQueue: Array<
    () => Awaited<ReturnType<typeof readAndDiff>> | ReturnType<typeof readAndDiff>
  > = [];
  const readAndDiffCalls: unknown[] = [];
  const readAndDiffFake = vi.fn(async (options: unknown) => {
    readAndDiffCalls.push(options);
    const next = readAndDiffQueue.shift();
    // Bawaan: diff TIDAK bersih -- tes C1 yang mengaktifkan `routerSyncOptionsOf` tapi belum mengisi antrean
    // ini mendapat hasil "tak bersih" (aman, tak pernah menulis), bukan diam-diam dianggap bersih.
    return next
      ? next()
      : {
          ok: true as const,
          diff: diffFixture(false),
          marker: 'out-of-sync' as const,
          inventory: INVENTORY_FIXTURE,
        };
  }) as unknown as typeof readAndDiff & ReturnType<typeof vi.fn>;

  const bridgePortsQueue: Array<
    () => { ok: true; bridges: string[] } | { ok: false; outcome: string }
  > = [];
  const readBridgePortBridgesFake = vi.fn(async () => {
    const next = bridgePortsQueue.shift();
    return next ? next() : { ok: true as const, bridges: [] };
  }) as unknown as typeof readBridgePortBridges & ReturnType<typeof vi.fn>;

  const writeMarkerCalls: unknown[][] = [];
  const writeMarkerQueue: Array<() => { ok: true } | { ok: false; outcome: string }> = [];
  const writeMarkerFake = vi.fn(async (...args: unknown[]) => {
    writeMarkerCalls.push(args);
    const next = writeMarkerQueue.shift();
    return next ? next() : { ok: true as const };
  }) as unknown as typeof writeMarker & ReturnType<typeof vi.fn>;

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
    readAndDiff: readAndDiffFake,
    writeMarker: writeMarkerFake,
    readBridgePortBridges: readBridgePortBridgesFake,
    routerSyncOptionsOf,
    acquireRouterWrite,
    releaseRouterWrite,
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
    // C1 (perbaikan final putaran whole-branch, review akhir).
    /** Aktifkan jalur silent-write C1 untuk tes ini: `routerSyncOptionsOf` mengembalikan `OPTIONS_FIXTURE`
     *  (bukan `null`) sehingga kode mencoba `readAndDiff` (bawaan: "tak bersih", lihat di atas). */
    enableSilentWrite: () => {
      routerSyncOptionsResult = OPTIONS_FIXTURE;
    },
    setRouterSyncOptions: (v: (RouterSyncOptions & { profiles: ClProfile[] }) | null) => {
      routerSyncOptionsResult = v;
    },
    routerSyncOptionsOf,
    routerSyncOptionsOfCalls,
    readAndDiffFake,
    readAndDiffQueue,
    readAndDiffCalls,
    readBridgePortBridgesFake,
    bridgePortsQueue,
    writeMarkerFake,
    writeMarkerQueue,
    writeMarkerCalls,
    acquireRouterWrite,
    releaseRouterWrite,
    /** Simulasikan jalur LAIN (apply manual) memegang kunci router SEBELUM/SELAMA tes ini -- lihat dokumentasi
     *  `routerWriteHeld` di atas. */
    setRouterWriteHeld: (v: boolean) => {
      routerWriteHeld = v;
    },
    diffFixture,
    optionsFixture: OPTIONS_FIXTURE,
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

  test('bridge tanpa DHCP Server aktif diteruskan ke status', async () => {
    const t = setup();
    t.probeQueue.push(async () => ({
      ok: true,
      facts: facts({ idleDhcpBridges: ['BridgeAll'] }),
    }));
    expect((await t.service.check()).router?.idleDhcpBridges).toEqual(['BridgeAll']);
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
    expect(t.listen).toHaveBeenCalledWith({
      seconds: 65,
      routerIp: expect.any(String),
      signal: expect.any(AbortSignal),
    });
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
      t.setBundle({ routerIp, username: 'admin', password: SENTINEL, routerHash: HASH, files: [] });
      const status = await t.service.check();
      expect(status.verdict.kind).toBe('unavailable');
    }
    expect(t.probe).not.toHaveBeenCalled();
    expect(t.listen).not.toHaveBeenCalled();
  });

  test('alamat router tak sah: unavailable dengan pesan khusus', async () => {
    const t = setup();
    t.setBundle({
      routerIp: '',
      username: 'admin',
      password: SENTINEL,
      routerHash: HASH,
      files: [],
    });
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
    // Perbaikan final putaran whole-branch (review akhir): DUA `setup()` TERPISAH (bukan satu `t` dipakai
    // berurutan seperti semula) -- sejak backoff rotasi (C1) DAN aturan sticky 'unverified' ditambahkan,
    // memanggil `check()` KEDUA pada `t` yang SAMA segera sesudah yang pertama tak lagi membuktikan "kedua
    // nilai ini dilaporkan dengan benar": backoff akan melewati percobaan rotasi kedua (lihat tes backoff
    // tersendiri), dan BAHKAN bila backoff dilewati, aturan sticky akan MEMPERTAHANKAN 'unverified' alih-alih
    // menimpanya dengan 'unknown-credentials' (lihat describe "Sticky 'unverified'" di bawah -- itu PERILAKU
    // YANG DIINGINKAN, bukan regresi). Tes ini hanya perlu membuktikan kedua nilai ENUM itu MASING-MASING
    // sampai ke `status().rotation` dengan benar, jadi dua skenario independen sudah cukup dan lebih jelas.
    const unverified = setup();
    unverified.probeQueue.push(async () => AUTH_FAILED);
    unverified.rotateQueue.push(async () => 'unverified');
    expect((await unverified.service.check()).rotation).toBe('unverified');

    const unknown = setup();
    unknown.probeQueue.push(async () => AUTH_FAILED);
    unknown.rotateQueue.push(async () => 'unknown-credentials');
    expect((await unknown.service.check()).rotation).toBe('unknown-credentials');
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
      files: [],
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
      // C1 (perbaikan final putaran whole-branch, review akhir): tes ini TIDAK menguji silent-write --
      // `routerSyncOptionsOf: () => null` membuatnya berhenti seketika tanpa pernah memanggil ketiga dep di
      // bawah (stub saja, tak pernah dipanggil).
      readAndDiff: vi.fn(async () => ({
        ok: false as const,
        outcome: 'unavailable' as const,
      })) as unknown as typeof readAndDiff,
      writeMarker: vi.fn(async () => ({
        ok: false as const,
        outcome: 'unavailable' as const,
      })) as unknown as typeof writeMarker,
      readBridgePortBridges: vi.fn(async () => ({
        ok: false as const,
        outcome: 'unavailable' as const,
      })) as unknown as typeof readBridgePortBridges,
      routerSyncOptionsOf: () => null,
      acquireRouterWrite: () => true,
      releaseRouterWrite: () => undefined,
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

describe('C1 (perbaikan final putaran whole-branch, review akhir): tulis penanda qc-state diam-diam', () => {
  test('tak diaktifkan (routerSyncOptionsOf bawaan null): probe sukses dengan marker "none" TIDAK memicu apa pun', async () => {
    // Bawaan `setup()`, TANPA `enableSilentWrite()`: ini membuktikan SEMUA tes LAIN di berkas ini (yang tak
    // menguji C1) tak tersentuh fitur ini sama sekali -- penanda default `facts()` (`source: null`) terbaca
    // 'none' (lihat tes 'sukses = ok dengan fakta dan marker' di atas), yang MENGGERBANG inject, tapi di sini
    // TIDAK memicu `readAndDiff`/`writeMarker` karena `routerSyncOptionsOf` mengembalikan `null`.
    const t = setup();
    const status = await t.service.check();
    expect(status.router?.marker).toBe('none');
    expect(t.readAndDiffFake).not.toHaveBeenCalled();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(t.readBridgePortBridgesFake).not.toHaveBeenCalled();
  });

  test('diaktifkan tapi diff TAK bersih (bawaan antrean readAndDiff): penanda TIDAK ditulis, marker tetap "none"', async () => {
    const t = setup();
    t.enableSilentWrite();
    const status = await t.service.check();
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(status.router?.marker).toBe('none');
  });

  test('readAndDiff gagal (ok:false): penanda TIDAK ditulis, marker tetap "none"', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.readAndDiffQueue.push(() => ({ ok: false, outcome: 'unavailable' }));
    const status = await t.service.check();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(status.router?.marker).toBe('none');
  });

  test('diff BERSIH: penanda ditulis, dan marker tercermin SEKETIKA (siklus yang SAMA) sebagai "in-sync"', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const status = await t.service.check();
    expect(t.writeMarkerFake).toHaveBeenCalledOnce();
    expect(status.router?.marker).toBe('in-sync');
    // `status()` dipanggil LAGI (tanpa siklus baru) harus TETAP menunjukkan 'in-sync' -- bukan flicker balik.
    expect(t.service.status().router?.marker).toBe('in-sync');
  });

  test('M-2 (re-review putaran 2): diff bersih tapi mode-detection (readBridgePortBridges) gagal -- penanda TIDAK ditulis, dicatat sebagai percobaan gagal untuk backoff', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    t.bridgePortsQueue.push(() => ({ ok: false, outcome: 'unavailable' }));
    const status = await t.service.check();
    // SEBELUMNYA (putaran 1): penulisan TETAP dicoba dengan `mode: ''` walau `ok:false` -- gangguan sesaat
    // (satu GET gagal) membuat penanda ter-"in-sync"-kan dengan mode yang belum sungguh diketahui dan TAK
    // dikoreksi lagi (silent-write tak terpicu lagi karena penanda sudah dianggap sinkron). Kini: TIDAK ditulis.
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(status.router?.marker).toBe('none');

    // Tercatat sebagai PERCOBAAN GAGAL untuk backoff silent-write: siklus berikutnya (dalam jendela 5 menit)
    // TIDAK mencoba `readAndDiff` lagi (konsisten dengan tes "silent-write: percobaan KEDUA ... TIDAK memanggil
    // readAndDiff lagi" di describe Backoff).
    t.advanceClock(60_000);
    await t.service.check();
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();
  });

  test('diff bersih tapi writeMarker gagal: marker TETAP "none" (tidak dipaksa in-sync)', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    t.writeMarkerQueue.push(() => ({ ok: false, outcome: 'unavailable' }));
    const status = await t.service.check();
    expect(status.router?.marker).toBe('none');
  });

  test('writeMarker yang melempar galat TIDAK menjatuhkan pemeriksaan -- verdict tetap "ok", marker "none"', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    t.writeMarkerFake.mockImplementationOnce(async () => {
      throw new Error('galat tak terduga');
    });
    const status = await t.service.check();
    expect(status.verdict.kind).toBe('ok');
    expect(status.router?.marker).toBe('none');
  });

  test('berkas /temp berbeda dari bundel: status out-of-sync dan penanda tidak ditulis diam-diam', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.setBundle({ ...t.current(), files: [{ path: 'a.bin', sha256: 'a'.repeat(64), size: 1 }] });
    t.probeQueue.push(async () => ({
      ok: true,
      facts: facts({
        marker: {
          readable: true,
          source: JSON.stringify({
            v: 1,
            bundle: 1,
            routerHash: HASH,
            mode: 'single',
            at: '2026-12-01T00:00:00.000Z',
          }),
        },
        files: { record: null, listing: [{ name: 'temp/a.bin', size: 1 }] },
      }),
    }));
    const status = await t.service.check();
    expect(status.router?.marker).toBe('out-of-sync');
    expect(t.readAndDiffFake).not.toHaveBeenCalled();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
  });

  test('marker SUDAH "in-sync" (tak menggerbang inject): tidak memicu readAndDiff sama sekali', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.probeQueue.push(async () => ({
      ok: true,
      facts: facts({
        marker: {
          readable: true,
          source: JSON.stringify({
            v: 1,
            bundle: 1,
            routerHash: HASH,
            mode: 'single',
            at: '2026-12-01T00:00:00.000Z',
          }),
        },
      }),
    }));
    const status = await t.service.check();
    expect(status.router?.marker).toBe('in-sync');
    expect(t.readAndDiffFake).not.toHaveBeenCalled();
  });

  test('bundel berganti SELAGI readAndDiff berjalan: TIDAK menulis (anggap belum dicoba, tanpa backoff tambahan)', async () => {
    const t = setup();
    t.enableSilentWrite();
    // `windowVisible=false` SEMENTARA: mencegah `recheckAfterSilentChange()` (mekanisme LAMA, sebelum C1 --
    // lihat `runCheck`, cabang "bundel berganti diam-diam") memicu `runCheck()` OTOMATIS begitu siklus di
    // bawah selesai (`autoEligible()` jadi false). Tanpa ini, pemeriksaan-ulang otomatis itu akan memakai
    // `readAndDiffQueue` BAWAAN (tak bersih) SEBELUM baris "siklus BERIKUTNYA" di bawah sempat mengisinya,
    // mencatat backoff untuk `routerIp` yang sama dan menggagalkan tes ini secara TAK TERKAIT dengan yang
    // SEDANG diuji (mid-flight bundle change tak menambah backoff) -- lihat laporan putaran ini.
    t.setVisible(false);
    const slowDiff = defer<Awaited<ReturnType<typeof t.readAndDiffFake>>>();
    t.readAndDiffQueue.push(() => slowDiff.promise);
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    t.setBundle({ ...t.current(), routerHash: 'b'.repeat(64), number: 9 });
    slowDiff.resolve({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    });
    await done.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.writeMarkerFake).not.toHaveBeenCalled();

    // Siklus BERIKUTNYA (bundel baru) tetap mencoba lagi -- TANPA backoff tambahan dari percobaan yang
    // dibatalkan di atas. Jendela terlihat lagi (seperti aslinya) + panggilan EKSPLISIT dari renderer.
    t.setVisible(true);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const second = await t.service.check();
    expect(t.writeMarkerFake).toHaveBeenCalledOnce();
    expect(second.router?.marker).toBe('in-sync');
  });

  test('acquireRouterWrite() false (dialog "Terapkan..." manual sedang menulis): TIDAK menulis penanda', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.setRouterWriteHeld(true);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const status = await t.service.check();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(status.router?.marker).toBe('none');
  });

  test('I-1 (re-review putaran 2): acquireRouterWrite() false TIDAK dicatat sebagai percobaan gagal -- setelah dilepas, jalur silent mengklaim lagi TANPA backoff tambahan', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.setRouterWriteHeld(true); // simulasikan apply manual (ipc.ts) SEDANG memegang kunci yang SAMA
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const first = await t.service.check();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(first.router?.marker).toBe('none');

    // Lock dilepas (apply manual selesai) -- jalur silent dapat mengklaim lagi SEKARANG, JAUH di bawah jendela
    // backoff 5 menit: pembatalan karena kontensi bukan kegagalan, jadi TANPA backoff tambahan.
    t.setRouterWriteHeld(false);
    t.advanceClock(1000);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const second = await t.service.check();
    expect(t.writeMarkerFake).toHaveBeenCalledOnce();
    expect(second.router?.marker).toBe('in-sync');
  });
});

describe('I-3a (re-review putaran 2): tabel 3 keadaan marker x diff bersih', () => {
  const OUT_OF_SYNC_SOURCE = JSON.stringify({
    v: 1,
    bundle: 1,
    // BEDA dari `HASH` bundel tes ('a'.repeat(64)) -> `markerState` mengembalikan 'out-of-sync' (lihat
    // `countrylock/src/router/marker.ts`).
    routerHash: 'c'.repeat(64),
    mode: '',
    at: '2026-12-01T00:00:00.000Z',
  });

  // Putaran 1 hanya menguji marker 'none' sampai menulis (lihat describe C1 di atas). Ketiga keadaan yang
  // MEMBLOKIR inject (`blocksInjectForSync`: 'none', 'out-of-sync', 'unreadable' -- BUKAN 'in-sync') harus
  // SAMA-SAMA memicu silent-write saat diff bersih.
  test.each<[string, RouterFacts['marker']]>([
    ['none', { readable: true, source: null }],
    ['out-of-sync', { readable: true, source: OUT_OF_SYNC_SOURCE }],
    ['unreadable', { readable: false, source: null }],
  ])(
    'marker "%s" + diff bersih: writeMarker terpanggil, status jadi "in-sync"',
    async (_label, marker) => {
      const t = setup();
      t.enableSilentWrite();
      t.probeQueue.push(async () => ({ ok: true, facts: facts({ marker }) }));
      t.readAndDiffQueue.push(() => ({
        ok: true,
        diff: diffFixture(true),
        marker: 'none',
        files: { send: [], remove: [], clean: true },
        inventory: INVENTORY_FIXTURE,
      }));
      const status = await t.service.check();
      expect(t.writeMarkerFake).toHaveBeenCalledOnce();
      expect(status.router?.marker).toBe('in-sync');
    },
  );
});

describe('I-3b (re-review putaran 2): diff kotor KARENA extra-unknown secara spesifik', () => {
  const EMPTY_DESIRED = {
    routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    nat: [],
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  };
  const EMPTY_ACTUAL: RouterInventory = {
    bridges: [],
    addresses: [],
    pools: [],
    dhcpServers: [],
    dhcpNetworks: [],
    nat: [],
  };

  test('SEMUA koleksi matches KECUALI satu entri bridges kind "extra-unknown": diff.clean false, writeMarker TIDAK terpanggil', () => {
    // `diffRouter` NYATA (murni, bukan `diffFixture(false)` buatan tes) -- membuktikan `clean` benar-benar
    // dihitung `false` oleh fungsi diff asli untuk skenario spesifik ini, bukan sekadar diasumsikan.
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'VLAN-tak-dikenal', id: 'id-vlan-tak-dikenal', disabled: false }],
    });
    expect(diff.bridges).toEqual([
      {
        kind: 'extra-unknown',
        key: 'VLAN-tak-dikenal',
        desired: null,
        actual: { name: 'VLAN-tak-dikenal', disabled: false },
        actualId: 'id-vlan-tak-dikenal',
      },
    ]);
    // Koleksi LAIN (addresses, dhcpServers, dhcpNetworks, nat, orphanPools) SEMUA kosong -> "every matches"
    // kosong-vakum benar, SATU-SATUNYA penyebab `clean === false` adalah entri `extra-unknown` ini.
    expect(diff.addresses).toEqual([]);
    expect(diff.dhcpServers).toEqual([]);
    expect(diff.dhcpNetworks).toEqual([]);
    expect(diff.nat).toEqual([]);
    expect(diff.orphanPools).toEqual([]);
    expect(diff.clean).toBe(false);
  });

  test('diff fixture di atas dipakai jalur silent-write: writeMarker TIDAK terpanggil', async () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'VLAN-tak-dikenal', id: 'id-vlan-tak-dikenal', disabled: false }],
    });
    expect(diff.clean).toBe(false);
    const t = setup();
    t.enableSilentWrite();
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff,
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const status = await t.service.check();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(status.router?.marker).toBe('none');
  });
});

describe('Backoff (perbaikan final putaran whole-branch, review akhir): rotasi dan silent-write', () => {
  test('rotasi: percobaan KEDUA dalam jendela 5 menit TIDAK memanggil rotateCredential lagi, tapi probe tetap jalan tiap siklus', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledOnce();

    t.advanceClock(60_000); // 1 menit -- masih di dalam jendela 5 menit
    t.probeQueue.push(async () => AUTH_FAILED);
    const second = await t.service.check();
    expect(t.probe).toHaveBeenCalledTimes(2); // probe reguler TETAP jalan setiap siklus
    expect(t.rotateCredential).toHaveBeenCalledOnce(); // TANPA percobaan rotasi kedua
    // Peringatan rotasi SEBELUMNYA tetap tampil (bukan direset diam-diam oleh percobaan yang dilewati).
    expect(second.rotation).toBe('rotation-failed');

    t.advanceClock(4 * 60_000 + 1); // total > 5 menit sejak percobaan pertama
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledTimes(2); // jendela lewat -- percobaan ketiga diizinkan
  });

  test('rotasi: backoff direset SEKETIKA saat probe reguler sukses lagi dengan sandi bundel aktif', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledOnce();

    // Probe sukses lagi (TANPA rotasi, kredensial kini benar) -- backoff rotasi harus direset.
    t.probeQueue.push(async () => OK);
    await t.service.check();

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledTimes(2); // backoff TAK berlaku lagi -- direset oleh probe sukses
  });

  test('rotasi: backoff direset SEKETIKA saat bundleChanged()', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledOnce();

    t.setBundle({ ...t.current(), password: 'sandi-baru' });
    t.service.bundleChanged();
    await vi.advanceTimersByTimeAsync(0);
    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledTimes(2); // backoff direset oleh bundleChanged()
  });

  test('check({bypassBackoff:true}) melewati backoff rotasi SEKALI, lalu backoff normal berlaku lagi', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledOnce();

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check({ bypassBackoff: true }); // niat operator EKSPLISIT ("Periksa lagi")
    expect(t.rotateCredential).toHaveBeenCalledTimes(2);

    // Percobaan bypass TETAP dicatat ke timestamp backoff: siklus BERIKUTNYA (tanpa bypass) kembali ditahan.
    t.advanceClock(1000);
    t.probeQueue.push(async () => AUTH_FAILED);
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledTimes(2); // TETAP 2 -- backoff normal berlaku lagi
  });

  test('silent-write: percobaan KEDUA dalam jendela 5 menit TIDAK memanggil readAndDiff lagi', async () => {
    const t = setup();
    t.enableSilentWrite();
    await t.service.check(); // bawaan: diff tak bersih
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();

    t.advanceClock(60_000);
    const second = await t.service.check();
    expect(t.readAndDiffFake).toHaveBeenCalledOnce(); // TANPA percobaan kedua
    expect(second.router?.marker).toBe('none');

    t.advanceClock(4 * 60_000 + 1);
    await t.service.check();
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2); // jendela lewat
  });

  test('silent-write: backoff direset SEKETIKA setelah penulisan BERHASIL', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const first = await t.service.check();
    expect(first.router?.marker).toBe('in-sync');
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();

    // Siklus berikutnya: probe ulang mengembalikan marker 'none' lagi (router sungguhan belum benar-benar
    // berubah dalam tes ini, hanya untuk membuktikan backoff TAK menahan percobaan baru).
    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    await t.service.check();
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2); // TANPA tertahan backoff -- direset oleh sukses sebelumnya
  });

  // I-3c (re-review putaran 2): putaran 1 hanya menguji `bypassBackoff` dan reset oleh `bundleChanged()` untuk
  // map ROTASI (lihat dua tes di atas: "check({bypassBackoff:true}) melewati backoff rotasi SEKALI..." dan
  // "rotasi: backoff direset SEKETIKA saat bundleChanged()"). Dua tes berikut MENGUJI HAL YANG SAMA untuk map
  // SILENT-WRITE.
  test('silent-write: check({bypassBackoff:true}) melewati backoff SEKALI, lalu backoff normal berlaku lagi', async () => {
    const t = setup();
    t.enableSilentWrite();
    await t.service.check(); // bawaan: diff tak bersih -> dicatat sebagai percobaan
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    await t.service.check({ bypassBackoff: true }); // niat operator EKSPLISIT ("Periksa lagi")
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2);

    // Percobaan bypass TETAP dicatat ke timestamp backoff: siklus BERIKUTNYA (tanpa bypass) kembali ditahan.
    t.advanceClock(1000);
    await t.service.check();
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2); // TETAP 2 -- backoff normal berlaku lagi
  });

  test('silent-write: backoff direset SEKETIKA saat bundleChanged()', async () => {
    const t = setup();
    t.enableSilentWrite();
    await t.service.check(); // diff tak bersih (bawaan) -> backoff tercatat
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();

    // `setVisible(false)` mencegah pemeriksaan OTOMATIS yang dipicu `bundleChanged()` (`autoEligible()`) ikut
    // menghabiskan satu siklus `readAndDiff` dan mengacaukan hitungan di bawah -- pola sama dengan tes "bundel
    // berganti SELAGI readAndDiff berjalan" di describe C1 di atas.
    t.setVisible(false);
    t.setBundle({ ...t.current(), password: 'sandi-baru' });
    t.service.bundleChanged();
    await vi.advanceTimersByTimeAsync(0);
    t.setVisible(true);

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    await t.service.check();
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2); // backoff direset oleh bundleChanged(), TANPA ditahan
  });
});

describe('S-1/I-2 (re-review putaran 2): lapis kedua bypass, defense-in-depth', () => {
  // SEBELUMNYA (putaran 1): `ipc.ts` meneruskan `bypassBackoff: true` ke SETIAP panggilan kanal `routerCheck`,
  // bukan hanya tombol "Periksa lagi" -- jadi backoff 5 menit efektif TAK PERNAH berlaku selama operator
  // berpindah jendela (lihat perbaikan lapis PERTAMA di `ipc.ts`). Lapis KEDUA ini (di `service.ts`, independen
  // dari renderer mana pun) membatasi bypass paling banyak SEKALI per jendela backoff per `routerIp`, PER MAP --
  // walau renderer (tak tepercaya) mengklaim `bypassBackoff: true` BERULANG-ULANG berurutan.
  // Putaran 3 (Minor #1): kedua tes di bawah DIUBAH agar bypass PERTAMA benar-benar DIBUTUHKAN -- percobaan
  // normal (tanpa bypass) dulu untuk mengisi timestamp backoff NORMAL. SEBELUMNYA (putaran 2) tes ini mulai
  // LANGSUNG dari `check({bypassBackoff:true})` sebagai percobaan PERTAMA layanan (timestamp normal masih
  // kosong) -- dengan perbaikan Minor #1 ("jatah bypass TAK dikonsumsi bila timestamp normal sudah mengizinkan
  // percobaan itu, bypass sebenarnya tak diperlukan"), bypass yang tak dibutuhkan pada percobaan pertama itu
  // TIDAK LAGI menandai jatah bypass terpakai, sehingga tes lama (yang mengandalkan penandaan SEKETIKA di
  // `backoffAllows` ala putaran 2) akan gagal dengan logika baru. Premisnya diperbaiki, bukan perilakunya
  // dilemahkan: properti defense-in-depth ("bypass KEDUA dalam jendela yang sama tak menembus backoff") tetap
  // dibuktikan, hanya dengan bypass PERTAMA yang sungguh bermakna.
  test('rotasi: bypass KEDUA (check({bypassBackoff:true}) dua kali berurutan) dalam jendela yang sama TIDAK melewati backoff', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check(); // percobaan NORMAL (tanpa bypass) -- mengisi timestamp backoff
    expect(t.rotateCredential).toHaveBeenCalledOnce();

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit -- backoff normal MASIH menahan
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check({ bypassBackoff: true }); // bypass PERTAMA -- benar2 dibutuhkan, jatah terpakai
    expect(t.rotateCredential).toHaveBeenCalledTimes(2);

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    t.probeQueue.push(async () => AUTH_FAILED);
    await t.service.check({ bypassBackoff: true }); // bypass KEDUA dalam jendela yang SAMA -- diabaikan diam-diam
    expect(t.rotateCredential).toHaveBeenCalledTimes(2); // TETAP 2
  });

  test('silent-write: bypass KEDUA dalam jendela yang sama TIDAK melewati backoff', async () => {
    const t = setup();
    t.enableSilentWrite();
    await t.service.check(); // percobaan NORMAL (tanpa bypass, diff tak bersih bawaan) -- mengisi timestamp backoff
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit -- backoff normal MASIH menahan
    await t.service.check({ bypassBackoff: true }); // bypass PERTAMA -- benar2 dibutuhkan, jatah terpakai
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2);

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit
    await t.service.check({ bypassBackoff: true }); // bypass KEDUA dalam jendela yang SAMA -- diabaikan diam-diam
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2); // TETAP 2
  });

  test('panggilan TANPA niat manual (simulasi mount/focus/I1) tak pernah meneruskan bypass, bahkan berkali-kali berurutan', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check(); // tanpa opsi sama sekali -- setara `bypassBackoff: false`
    expect(t.rotateCredential).toHaveBeenCalledOnce();

    // Berkali-kali berurutan, SEMUA tanpa niat manual, dalam jendela 5 menit: TIDAK ADA yang menembus backoff.
    for (let i = 0; i < 3; i += 1) {
      t.advanceClock(1000);
      t.probeQueue.push(async () => AUTH_FAILED);
      await t.service.check({ bypassBackoff: false });
    }
    expect(t.rotateCredential).toHaveBeenCalledOnce(); // TETAP 1
  });
});

describe('Penting #2/Minor #1 (re-review putaran 2, putaran perbaikan 3): bypass kedaluwarsa per JENDELA (bukan 1x selamanya), dan jatah tak terkonsumsi tanpa percobaan sungguhan', () => {
  // Penting #2: SEBELUMNYA (putaran 2) `rotationBypassUsed`/`silentBypassUsed` adalah `Set<string>` yang TAK
  // PERNAH kedaluwarsa menurut waktu -- sekali dipakai, tombol "Periksa lagi" berhenti berfungsi SAMPAI
  // bundel/jaringan berganti. Sekarang `Map<string, number>`: jatah bypass boleh dipakai LAGI begitu
  // `BACKOFF_MS` lewat SEJAK PEMAKAIAN TERAKHIRnya -- jendela bypass berjalan independen dari jendela normal.
  test('rotasi: bypass dipakai, lalu jam dimajukan melewati jendela 5 menit TANPA bundel/jaringan berganti -- bypass BERIKUTNYA diizinkan lagi', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check(); // percobaan NORMAL dulu -- mengisi timestamp backoff normal
    expect(t.rotateCredential).toHaveBeenCalledOnce();

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit -- backoff normal MASIH menahan
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check({ bypassBackoff: true }); // bypass PERTAMA -- benar2 dibutuhkan, jatah tercatat SEKARANG
    expect(t.rotateCredential).toHaveBeenCalledTimes(2);

    // Jam dimajukan melewati jendela 5 menit SEJAK BYPASS dipakai (bukan sejak bundel/jaringan berganti --
    // TIDAK ADA `bundleChanged()`/`networkChanged()` di tes ini) -- percobaan NORMAL (tanpa bypass) berikutnya
    // menyegarkan timestamp backoff NORMAL saja, TANPA menyentuh jatah bypass sama sekali (bypass tak
    // dibutuhkan untuk percobaan ini -- Minor #1).
    t.advanceClock(5 * 60_000);
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check(); // normal: jendelanya sendiri sudah lewat -- diizinkan TANPA bypass
    expect(t.rotateCredential).toHaveBeenCalledTimes(3);

    // SEKARANG timestamp NORMAL BARU (segar, 1 detik lalu), TAPI jatah bypass (lebih lama, dari langkah di
    // atas) sudah melewati JENDELANYA SENDIRI -- bypass BERIKUTNYA, SESAAT setelahnya, harus DIIZINKAN LAGI.
    // Dengan `Set` putaran 2 (tak pernah kedaluwarsa), ini akan TETAP diblokir -- bug yang diperbaiki di sini.
    t.advanceClock(1000); // JAUH di bawah jendela 5 menit NORMAL yang baru
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check({ bypassBackoff: true });
    expect(t.rotateCredential).toHaveBeenCalledTimes(4); // bypass diizinkan LAGI
  });

  // Penting #2 (gap yang hilang di putaran 2): silent-write yang SUKSES menulis penanda WAJIB JUGA membersihkan
  // entri bypass map silent-write (bukan hanya timestamp percobaan `lastSilentMarkerAttemptAt`) -- putaran 2
  // hanya menghapus yang pertama, lupa yang berpasangan.
  test('silent-write: bypass dipakai, lalu silent-write SUKSES menulis penanda -- bypass BERIKUTNYA (sebelum 5 menit) tetap diizinkan', async () => {
    const t = setup();
    t.enableSilentWrite();
    await t.service.check(); // percobaan NORMAL (diff tak bersih bawaan) -- mengisi timestamp backoff normal
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();

    t.advanceClock(1000); // JAUH di bawah jendela 5 menit -- backoff normal MASIH menahan
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const applied = await t.service.check({ bypassBackoff: true }); // bypass PERTAMA -- diff bersih, penanda sukses
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2);
    expect(t.writeMarkerFake).toHaveBeenCalledOnce();
    expect(applied.router?.marker).toBe('in-sync');

    // Penanda baru menulis lagi -- probe ulang SIKLUS INI mengembalikan marker 'none' lagi (router sungguhan
    // belum sungguh berubah di tes ini), jadi backoff normal tercatat ulang SEGERA (tanpa bypass, karena diff
    // kini tak bersih lagi) -- pola sama dengan tes "backoff direset SEKETIKA setelah penulisan BERHASIL".
    t.advanceClock(1000);
    const second = await t.service.check(); // tanpa bypass -- mengisi ULANG timestamp backoff normal
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(3);
    expect(second.router?.marker).toBe('none');

    // Bypass BERIKUTNYA, SESAAT setelahnya (JAUH di bawah jendela 5 menit sejak bypass PERTAMA MAUPUN sejak
    // percobaan normal di atas) harus TETAP diizinkan: sukses di atas sudah membersihkan jatah bypassnya
    // sekaligus timestamp percobaannya, bukan hanya salah satunya.
    t.advanceClock(1000);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    await t.service.check({ bypassBackoff: true });
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(4); // bypass diizinkan LAGI
  });

  // Minor #1: `backoffAllows` tidak boleh mengonsumsi jatah bypass SEBELUM memastikan percobaan BENAR-BENAR
  // akan berjalan -- termasuk saat `acquireRouterWrite()` gagal karena kontensi (dipegang jalur lain, mis.
  // dialog "Terapkan..." manual sedang menulis). Tanpa percobaan sungguhan, jatah bypass TAK boleh terbuang.
  test('silent-write: check({bypassBackoff:true}) yang gagal karena acquireRouterWrite() dipegang jalur lain (kontensi) TIDAK mengonsumsi jatah bypass', async () => {
    const t = setup();
    t.enableSilentWrite();
    await t.service.check(); // percobaan NORMAL (diff tak bersih bawaan) -- mengisi timestamp backoff normal
    expect(t.readAndDiffFake).toHaveBeenCalledOnce();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();

    // Jalur LAIN (apply manual) memegang kunci SELAMA percobaan bypass ini -- diff bersih, tapi
    // `acquireRouterWrite()` gagal, jadi `writeMarker` TIDAK pernah terpanggil DAN (M-1) tak dicatat sebagai
    // percobaan gagal untuk backoff NORMAL (sudah dibuktikan tes I-1 lain di berkas ini) -- di sini dibuktikan
    // jatah BYPASS pun TIDAK ikut terkonsumsi.
    t.setRouterWriteHeld(true);
    t.advanceClock(1000); // JAUH di bawah jendela 5 menit -- backoff normal MASIH menahan, bypass DIPERLUKAN
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const contended = await t.service.check({ bypassBackoff: true });
    expect(t.readAndDiffFake).toHaveBeenCalledTimes(2); // readAndDiff tetap jalan (sebelum acquireRouterWrite)
    expect(t.writeMarkerFake).not.toHaveBeenCalled(); // tapi TIDAK sampai menulis
    expect(contended.router?.marker).toBe('none'); // penanda TETAP seperti sebelumnya

    // Lock dilepas, SESAAT kemudian (MASIH dalam jendela 5 menit yang SAMA sejak percobaan bypass yang
    // terkontensi di atas) -- percobaan bypass BERIKUTNYA harus TETAP tersedia (jatah belum terpakai sama
    // sekali oleh percobaan yang terkontensi tadi).
    t.setRouterWriteHeld(false);
    t.advanceClock(1000);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const second = await t.service.check({ bypassBackoff: true });
    expect(t.writeMarkerFake).toHaveBeenCalledOnce(); // bypass KEDUA diizinkan -- jatah pertama tak terbuang
    expect(second.router?.marker).toBe('in-sync');
  });
});

describe('M-1 (re-review putaran 2): noteAttempt HANYA bila hasil masih relevan (urutan dibalik dari stale check)', () => {
  // Beda dengan tes "bundel berganti SELAGI readAndDiff berjalan" (describe C1 di atas) dan "hasil rotasi
  // milik bundel LAMA..." (describe rotasi kredensial di atas): tes-tes ITU mengganti `routerIp` atau fokus
  // pada "hasil basi dibuang dari `status()`" secara umum. Dua tes INI secara KHUSUS membuktikan efek
  // BACKOFF-nya (map berkunci `routerIp`, yang TETAP SAMA saat hanya sandi/`routerHash`/`number` bundel
  // berganti) -- SEBELUMNYA (bug M-1) `noteAttempt` dipanggil TANPA SYARAT sebelum `stale()` diperiksa,
  // sehingga percobaan basi yang baru selesai menulis ulang timestamp backoff untuk bundel BARU secara tak
  // sengaja, padahal `inputChanged()` SUDAH mereset jendela itu lebih dulu.
  test('rotasi: bundel berganti (SAMA routerIp) SELAGI rotateCredential berjalan -- backoff bundel BARU tetap bersih', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    const slowRotation = defer<RotationOutcome>();
    t.rotateQueue.push(() => slowRotation.promise);
    // `setVisible(false)` mencegah pemeriksaan OTOMATIS yang dipicu `bundleChanged()` (`autoEligible()`) ikut
    // menghabiskan satu siklus (default probe `OK`, tak memicu rotasi) dan mengacaukan hitungan di bawah.
    t.setVisible(false);
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0); // biarkan sampai menunggu `rotateCredential`

    // Bundel berganti SEKARANG (routerIp SAMA -- mis. hanya sandi berganti): `inputChanged()` MERESET backoff
    // rotasi untuk routerIp ini SEBELUM promise lama (di bawah) selesai.
    t.setBundle({ ...t.current(), password: 'sandi-lain' });
    t.service.bundleChanged();

    // Promise LAMA baru selesai SEKARANG (SETELAH reset) -- tanpa perbaikan, `noteAttempt` akan dipanggil DI
    // SINI tanpa syarat, menulis ulang timestamp basi.
    slowRotation.resolve('rotation-failed');
    await done.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    // Backoff bundel BARU harus TETAP bersih: percobaan rotasi BARU (routerIp sama) langsung jalan TANPA
    // `advanceClock` sama sekali (jendela 5 menit belum lewat bila bug M-1 masih ada -- tes ini akan GAGAL
    // tanpa perbaikan, karena `rotateCredential` hanya terpanggil SEKALI).
    t.setVisible(true);
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    await t.service.check();
    expect(t.rotateCredential).toHaveBeenCalledTimes(2);
  });

  test('silent-write: bundel berganti (SAMA routerIp) SELAGI readAndDiff berjalan DAN hasilnya TAK bersih -- backoff bundel BARU tetap bersih', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.setVisible(false); // pola sama dengan tes rotasi di atas
    const slowDiff = defer<Awaited<ReturnType<typeof t.readAndDiffFake>>>();
    t.readAndDiffQueue.push(() => slowDiff.promise);
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0);

    // `routerHash` BUKAN `password` -- `inputKey()` (penentu `stale()` lewat perbandingan `runKey`) menyusun
    // `number|routerIp|username|routerHash`, TIDAK memuat `password` (lihat `inputKey` di `service.ts`); bundel
    // dianggap "berganti" untuk tujuan backoff/stale bila salah satu field ITU berubah. routerIp TETAP SAMA.
    t.setBundle({ ...t.current(), routerHash: 'b'.repeat(64), number: 9 });
    t.service.bundleChanged();
    // Promise LAMA baru selesai SEKARANG, dengan hasil TAK BERSIH -- cabang `!synced.ok || !synced.diff.clean`
    // (BUKAN cabang "clean" yang sudah diuji tes C1 "bundel berganti SELAGI readAndDiff berjalan" di atas).
    slowDiff.resolve({
      ok: true,
      diff: diffFixture(false),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    });
    await done.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    // Siklus BERIKUTNYA (bundel baru, routerIp SAMA): TANPA backoff tambahan, TANPA `advanceClock`.
    t.setVisible(true);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const second = await t.service.check();
    expect(t.writeMarkerFake).toHaveBeenCalledOnce();
    expect(second.router?.marker).toBe('in-sync');
  });
});

describe('Minor #5 (tambahan controller, putaran perbaikan 3): stale()/token diperiksa ULANG tepat sebelum writeMarker', () => {
  // Beda dari tes M-1 di atas (yang menunda `readAndDiff`): tes INI menunda `readBridgePortBridges` --
  // jendela sempit SETELAHNYA (antara `readBridgePortBridges` sukses dan `writeMarker`) sebelumnya TIDAK
  // diperiksa ulang sama sekali (hanya diperiksa SEBELUM `readBridgePortBridges`, lewat `sameBundle`/
  // `mine === token` yang dihitung SEBELUM await itu). Bundel berganti PERSIS di jendela ini bisa menulis
  // penanda dengan data bundel LAMA (dampak kecil menurut reviewer -- siklus probe berikutnya mengoreksi --
  // tapi dicegah di sini sepenuhnya, bukan dibiarkan terjadi).
  test('silent-write: bundel berganti PERSIS di antara readBridgePortBridges sukses dan writeMarker -- writeMarker TIDAK terpanggil', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.setVisible(false); // cegah pemeriksaan otomatis (bundleChanged()) ikut menghabiskan satu siklus (pola M-1)
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    // `bridgePortsQueue` dideklarasikan sinkron (`() => {...}`, bukan `Promise<...>`) -- fake-nya SENDIRI
    // `async`, jadi promise yang dikembalikan di sini tetap benar2 ditunggu (`await`) di runtime; `as unknown
    // as` hanya meredam TS, pola sama dengan cast fake lain di berkas ini (mis. `readAndDiffFake`).
    const slowBridgePorts = defer<{ ok: true; bridges: string[] }>();
    t.bridgePortsQueue.push(
      () => slowBridgePorts.promise as unknown as { ok: true; bridges: string[] },
    );
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0); // biarkan sampai menunggu `readBridgePortBridges`
    // M-2 (re-review putaran 3, putaran perbaikan 4): buktikan run SUDAH melewati `sameBundle`/`mine === token`
    // dan klaim (penjaga LAMA) dan kini menunggu `readBridgePortBridges` -- supaya yang menangkap pergantian di
    // bawah memang pemeriksaan Minor #5, bukan penjaga lama sebelum await itu.
    expect(t.acquireRouterWrite).toHaveBeenCalledOnce();
    expect(t.readBridgePortBridgesFake).toHaveBeenCalledOnce();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();

    // Bundel berganti SEKARANG, SELAGI `readBridgePortBridges` masih tertunda (jendela sempit sebelum
    // `writeMarker` dipanggil) -- `routerHash` BUKAN `password` (pola sama dengan tes M-1 di atas, supaya
    // `inputKey()`/`stale()` benar-benar berubah; routerIp TETAP SAMA).
    t.setBundle({ ...t.current(), routerHash: 'b'.repeat(64), number: 9 });
    t.service.bundleChanged();

    // `readBridgePortBridges` yang TERTUNDA baru selesai SEKARANG (SETELAH bundel berganti) -- TANPA
    // perbaikan Minor #5, kode akan lanjut menghitung `mode` dan memanggil `writeMarker` dengan data bundel
    // LAMA (`creds`/`bundle.number`/`bundle.routerHash` dari closure) walau bundel sudah berganti.
    slowBridgePorts.resolve({ ok: true, bridges: [] });
    await done.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(t.releaseRouterWrite).toHaveBeenCalledOnce(); // klaim tetap dilepas walau keluar lewat `return`
  });

  // M-2 (re-review putaran 3, putaran perbaikan 4): varian TANPA `bundleChanged()` -- token TIDAK naik dan
  // `own.signal` TIDAK dibatalkan, jadi `fetch` sungguhan tak akan reject; satu-satunya yang membedakan adalah
  // `inputKey(readBundle()) !== runKey` di `stale()`. Ini jendela yang paling relevan bagi Minor #5. `status()`
  // SENGAJA tak dipanggil di jendela ini (`reconcile()` akan membatalkan lewat token dan mengaburkan penjaga
  // mana yang menangkap).
  test('silent-write: bundel berganti DIAM-DIAM (tanpa bundleChanged) di antara readBridgePortBridges dan writeMarker -- writeMarker TIDAK terpanggil', async () => {
    const t = setup();
    t.enableSilentWrite();
    t.setVisible(false);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    const slowBridgePorts = defer<{ ok: true; bridges: string[] }>();
    t.bridgePortsQueue.push(
      () => slowBridgePorts.promise as unknown as { ok: true; bridges: string[] },
    );
    const done = t.service.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.acquireRouterWrite).toHaveBeenCalledOnce();
    expect(t.readBridgePortBridgesFake).toHaveBeenCalledOnce();
    expect(t.writeMarkerFake).not.toHaveBeenCalled();

    t.setBundle({ ...t.current(), routerHash: 'b'.repeat(64), number: 9 }); // TANPA bundleChanged()
    slowBridgePorts.resolve({ ok: true, bridges: [] });
    await done.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(t.writeMarkerFake).not.toHaveBeenCalled();
    expect(t.releaseRouterWrite).toHaveBeenCalledOnce();
  });
});

describe('I-1 (re-review putaran 3, putaran perbaikan 4): reentrancy sinkron lewat releaseRouterWrite()', () => {
  // Rantai NYATA di produksi: `releaseRouterWrite()` (`ipc.ts`) memanggil `onRouterApplyIdle` SINKRON ->
  // `promoteIdleBundle()` -> `clBundles.refresh()` mempromosikan bundel `ready` yang tertahan selama klaim
  // dipegang -> `onStatus` -> `router.bundleChanged()`. Fake `releaseRouterWrite` di bawah memainkan seluruh
  // rantai itu: melepas klaim, menukar bundel, lalu memanggil `bundleChanged()` -- SEMUANYA di dalam
  // `finally` run silent-write yang belum selesai.
  const OLD_PROBE: RouterProbe = { ok: true, facts: facts({ identity: 'ROUTER-BUNDEL-LAMA' }) };
  const NEW_HASH = 'b'.repeat(64);

  function reentrantSetup(visible: boolean) {
    const t = setup();
    t.enableSilentWrite();
    t.setVisible(visible);
    t.probeQueue.push(async () => OLD_PROBE);
    t.readAndDiffQueue.push(() => ({
      ok: true,
      diff: diffFixture(true),
      marker: 'none',
      files: { send: [], remove: [], clean: true },
      inventory: INVENTORY_FIXTURE,
    }));
    let swapAt = -1;
    t.releaseRouterWrite.mockImplementationOnce(() => {
      t.setRouterWriteHeld(false);
      t.setBundle({ ...t.current(), routerHash: NEW_HASH, number: 9 });
      swapAt = t.emitted.length;
      t.service.bundleChanged();
    });
    const emittedAfterSwap = () => (swapAt < 0 ? [] : t.emitted.slice(swapAt));
    return { t, emittedAfterSwap };
  }

  test('jendela terlihat (run baru dimulai): status SETELAH reentrancy tak pernah memuat probe bundel lama', async () => {
    const { t, emittedAfterSwap } = reentrantSetup(true);
    // Run BARU (dimulai reentrant oleh `bundleChanged()`) menunggu probe-nya sendiri.
    const newProbe = defer<RouterProbe>();
    t.probeQueue.push(() => newProbe.promise);

    const returned = await t.service.check();

    // Silent-write sendiri SUKSES dan klaim dilepas tepat sekali (reentrancy terjadi di pelepasan itu).
    expect(t.writeMarkerFake).toHaveBeenCalledOnce();
    expect(t.releaseRouterWrite).toHaveBeenCalledOnce();
    expect(t.probe).toHaveBeenCalledTimes(2); // run lama + run baru yang dimulai reentrant
    for (const s of [returned, t.service.status()]) {
      expect(s.verdict.kind).toBe('checking');
      expect(s.router).toBeNull();
      expect(s.checkedAt).toBeNull();
    }
    expect(emittedAfterSwap().length).toBeGreaterThan(0);
    for (const s of emittedAfterSwap()) {
      expect(s.router?.identity).not.toBe('ROUTER-BUNDEL-LAMA');
    }

    // Run baru selesai: status kini milik bundel BARU.
    newProbe.resolve({ ok: true, facts: facts({ identity: 'ROUTER-BUNDEL-BARU' }) });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.service.status().router?.identity).toBe('ROUTER-BUNDEL-BARU');
    for (const s of emittedAfterSwap()) {
      expect(s.router?.identity).not.toBe('ROUTER-BUNDEL-LAMA');
    }
  });

  test('jendela tersembunyi (tak ada run baru): probe bundel lama TIDAK menetap di status bundel baru', async () => {
    const { t, emittedAfterSwap } = reentrantSetup(false);

    const returned = await t.service.check();
    await vi.advanceTimersByTimeAsync(0);

    expect(t.writeMarkerFake).toHaveBeenCalledOnce();
    expect(t.releaseRouterWrite).toHaveBeenCalledOnce();
    expect(t.probe).toHaveBeenCalledOnce(); // `inputChanged` tak memulai run baru (jendela tersembunyi)
    for (const s of [returned, t.service.status()]) {
      expect(s.verdict.kind).toBe('checking');
      expect(s.router).toBeNull();
      expect(s.checkedAt).toBeNull();
    }
    for (const s of emittedAfterSwap()) {
      expect(s.router?.identity).not.toBe('ROUTER-BUNDEL-LAMA');
    }
  });
});

describe('Sticky "unverified" (perbaikan final putaran whole-branch, review akhir)', () => {
  test('setelah "unverified", percobaan rotasi BERIKUTNYA yang hasilnya "unknown-credentials" TIDAK menimpanya', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unverified');
    const first = await t.service.check();
    expect(first.rotation).toBe('unverified');

    // Lewati backoff rotasi (operator klik "Periksa lagi") supaya percobaan KEDUA sungguh terjadi di tes ini.
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unknown-credentials');
    const second = await t.service.check({ bypassBackoff: true });
    expect(second.rotation).toBe('unverified'); // TETAP 'unverified', bukan ditimpa 'unknown-credentials'
  });

  test('setelah "unverified", percobaan rotasi BERIKUTNYA yang hasilnya "rotation-failed" TIDAK menimpanya', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unverified');
    await t.service.check();

    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotation-failed');
    const second = await t.service.check({ bypassBackoff: true });
    expect(second.rotation).toBe('unverified');
  });

  test('"unverified" TETAP dapat diselesaikan oleh "rotated"/"unchanged" (bukan terkunci permanen)', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unverified');
    await t.service.check();

    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'rotated');
    t.probeQueue.push(async () => OK); // probe ulang setelah rotasi 'rotated'
    const second = await t.service.check({ bypassBackoff: true });
    expect(second.rotation).toBe('rotated');
  });

  test('"unverified" TETAP dibersihkan begitu probe reguler sukses lagi (sama seperti outcome rotasi lain)', async () => {
    const t = setup();
    t.probeQueue.push(async () => AUTH_FAILED);
    t.rotateQueue.push(async () => 'unverified');
    await t.service.check();

    t.probeQueue.push(async () => OK);
    const second = await t.service.check();
    expect(second.rotation).toBeUndefined();
  });
});
