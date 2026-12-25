import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Port palsu + jam terkendali milik mesin (tanpa SSH/timer nyata).
import { createFakePorts } from '@countrylock/multi/fakes';
import type { MultiSnapshot } from '@countrylock/multi/snapshot';
import type { ClSettings } from '@shared/countrylock-bundle';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  activateBundle,
  defaultSettings,
  makeBundle,
  UBIQUITI_BRAND_ID,
  UBIQUITI_SCRIPT_PATH,
} from '../../../test-support/make-bundle';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { createBundleSession } from '../bundle/bundle-session';
import { type BundleStore, createBundleStore } from '../bundle/bundle-store';
import { IpcError } from '../ipc-support';
import { createMultiHost, type MultiHostDeps } from './host';

const BASE_SECRET = 'Base#Sentinel-1';
const SERVER_SECRET = 'Srv#Sentinel-2';
const QUEUE_SECRET = 'Queue#Sentinel-3';

let dir: string;
let store: BundleStore;

/** Pengaturan dengan sandi router dan sandi dasar Ubiquiti yang dapat dikenali di tes. */
function sentinelSettings(basePassword = BASE_SECRET): ClSettings {
  const base = defaultSettings();
  return {
    ...base,
    router: { ...base.router, password: SERVER_SECRET },
    profiles: base.profiles.map((profile) =>
      profile.driver === 'ubiquiti' ? { ...profile, password: basePassword } : profile,
    ),
  };
}

function installBundle(options: Parameters<typeof makeBundle>[1] = {}): void {
  makeBundle(store, { settings: sentinelSettings(), ...options });
  activateBundle(store, options.number ?? 1);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-multi-host-'));
  store = createBundleStore(dir);
  installBundle();
});
afterEach(() => {
  removeTempDirSync(dir);
});

const startCfg = (patch: Record<string, unknown> = {}) => ({
  firmwareCode: 'WA',
  concurrency: 4,
  excludeIp: '',
  autoInject: false,
  target: {
    itemId: 'item-1',
    itemLabel: 'NS Loco',
    buId: 'bu-1',
    buLabel: 'Retail',
    locationId: 'loc-1',
    locationLabel: 'Gudang',
  },
  ...patch,
});

const LEASES = [{ ip: '192.168.88.10', mac: '58:D6:1F:0E:4E:FE' }];
const MAC = '58:D6:1F:0E:4E:FE';

function setup(patch: Partial<MultiHostDeps> = {}) {
  const fake = createFakePorts();
  const emitted: MultiSnapshot[] = [];
  let singleInjecting = false;
  const openExternal = vi.fn(async (_url: string) => undefined);
  const onIdle = vi.fn();
  const deps: MultiHostDeps = {
    ports: fake.ports,
    ensureBundle: () => createBundleSession({ store, isBusy: () => false }).ensure(),
    emitChange: (s) => emitted.push(s),
    isSingleInjecting: () => singleInjecting,
    isParallelTipe: () => true,
    excludeIp: () => '',
    preflight: async () => null,
    openExternal,
    onIdle,
    ...patch,
  };
  const host = createMultiHost(deps);
  return {
    host,
    fake,
    emitted,
    openExternal,
    onIdle,
    setSingle: (v: boolean) => {
      singleInjecting = v;
    },
  };
}

describe('multiStart', () => {
  test('ditolak saat inject tunggal berjalan, bundel belum ada, merk/firmware/skrip tak ada, atau sudah berjalan', async () => {
    const a = setup();
    a.setSingle(true);
    await expect(a.host.handle('multiStart', [startCfg()])).rejects.toThrow(
      'Hentikan inject tunggal dulu',
    );
    expect(a.host.isRunning()).toBe(false);

    // Tanpa bundel sama sekali (state kosong): pesan pengguna NO_BUNDLE.
    store.writeState({ active: null, previous: null, ready: null, etag: null, syncedAt: null });
    const none = setup();
    await expect(none.host.handle('multiStart', [startCfg()])).rejects.toThrow(
      'Belum ada bundel Country Lock. Hubungkan ke server untuk menyinkronkan.',
    );
    expect(none.host.isRunning()).toBe(false);

    const base = defaultSettings();
    makeBundle(store, {
      number: 2,
      settings: {
        ...sentinelSettings(),
        profiles: base.profiles.filter((profile) => profile.driver === 'mikrotik'),
      },
    });
    activateBundle(store, 2);
    const noBrand = setup();
    await expect(noBrand.host.handle('multiStart', [startCfg()])).rejects.toThrow('Ubiquiti');

    installBundle({ number: 3 });
    const unknownFw = setup();
    await expect(
      unknownFw.host.handle('multiStart', [startCfg({ firmwareCode: 'TIDAK-ADA' })]),
    ).rejects.toThrow('TIDAK-ADA');

    installBundle({
      number: 4,
      firmwares: [
        {
          brandId: UBIQUITI_BRAND_ID,
          code: 'WA',
          label: 'WA Firmware',
          scriptPath: UBIQUITI_SCRIPT_PATH,
        },
        { brandId: UBIQUITI_BRAND_ID, code: 'KOSONG', label: 'Kosong', scriptPath: null },
      ],
    });
    const noScript = setup();
    await expect(
      noScript.host.handle('multiStart', [startCfg({ firmwareCode: 'KOSONG' })]),
    ).rejects.toThrow('Firmware ini belum punya skrip di bundel aktif.');
    expect(noScript.host.isRunning()).toBe(false);

    const twice = setup();
    await twice.host.handle('multiStart', [startCfg()]);
    await expect(twice.host.handle('multiStart', [startCfg()])).rejects.toThrow(
      'Multi sudah berjalan',
    );
    twice.host.dispose();
  });

  test('bundel ready dipromosikan saat start (belum sibuk) dan DITAHAN selama Multi berjalan', async () => {
    store.writeState({ active: null, previous: null, ready: null, etag: null, syncedAt: null });
    installBundle({ number: 1, settings: sentinelSettings('Base-satu') });
    makeBundle(store, { number: 2, settings: sentinelSettings('Base-dua') });
    store.writeState({ ...store.readState(), ready: 2 });
    let host: ReturnType<typeof createMultiHost> | undefined;
    const session = createBundleSession({ store, isBusy: () => host?.isRunning() ?? false });
    const fake = createFakePorts();
    host = createMultiHost({
      ports: fake.ports,
      ensureBundle: () => session.ensure(),
      emitChange: () => undefined,
      isSingleInjecting: () => false,
      isParallelTipe: () => true,
      excludeIp: () => '',
      preflight: async () => null,
      openExternal: async () => undefined,
    });
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    expect(fake.calls.readInfo[0]?.cred.password).toBe('Base-dua');

    // Bundel baru tiba selama Multi berjalan: tidak dipromosikan (satu sesi = satu bundel).
    makeBundle(store, { number: 3, settings: sentinelSettings('Base-tiga') });
    store.writeState({ ...store.readState(), ready: 3 });
    expect(session.refresh()?.number).toBe(2);
    expect(store.readState()).toMatchObject({ active: 2, ready: 3 });
    await host.handle('multiStop', []);
    expect(session.refresh()?.number).toBe(3);
    host.dispose();
  });

  test('menjalankan engine dengan kredensial dasar dari profil Ubiquiti bundel (bukan dari renderer)', async () => {
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    expect(host.isRunning()).toBe(true);
    await fake.advance(0);
    expect(fake.calls.readInfo[0]?.cred).toEqual({ username: 'ubnt', password: BASE_SECRET });
    host.dispose();
  });
});

describe('dua Merk berdriver ubiquiti', () => {
  const SECOND = 'brand-ubiquiti-kedua';
  const SECOND_SECRET = 'Base-kedua';
  function installTwo(): void {
    const base = sentinelSettings();
    const first = base.profiles.find((profile) => profile.driver === 'ubiquiti');
    if (!first) throw new Error('profil ubiquiti tak ada');
    installBundle({
      number: 2,
      settings: {
        ...base,
        profiles: [...base.profiles, { ...first, brandId: SECOND, password: SECOND_SECRET }],
      },
      firmwares: [
        { brandId: UBIQUITI_BRAND_ID, code: 'WA', label: 'WA', scriptPath: UBIQUITI_SCRIPT_PATH },
        { brandId: SECOND, code: 'XC', label: 'XC', scriptPath: UBIQUITI_SCRIPT_PATH },
      ],
    });
  }

  test('brandId memilih profil, firmware, dan kredensial dasar Merk itu; tiap inject membawanya', async () => {
    installTwo();
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg({ firmwareCode: 'XC', brandId: SECOND })]);
    await fake.advance(0);
    expect(fake.calls.readInfo[0]?.cred.password).toBe(SECOND_SECRET);
    fake.state.injectMode = 'auto';
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(2000);
    expect(fake.calls.inject[0]?.brandId).toBe(SECOND);
    host.dispose();
  });

  test('tanpa brandId: profil ubiquiti pertama, dan inject membawa brandId profil itu', async () => {
    installTwo();
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    fake.state.injectMode = 'auto';
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(2000);
    expect(fake.calls.inject[0]?.brandId).toBe(UBIQUITI_BRAND_ID);
    host.dispose();
  });

  test('brandId yang tak ada di bundel, atau firmware milik Merk lain, ditolak', async () => {
    installTwo();
    const { host } = setup();
    await expect(
      host.handle('multiStart', [startCfg({ brandId: 'brand-hilang' })]),
    ).rejects.toThrow('Bundel aktif tidak memuat Merk ini');
    await expect(
      host.handle('multiStart', [startCfg({ firmwareCode: 'XC', brandId: UBIQUITI_BRAND_ID })]),
    ).rejects.toThrow('XC');
    expect(host.isRunning()).toBe(false);
  });
});

describe('perintah engine', () => {
  test('setConcurrency, setBlocked, setRegistered, autoInject, kredensial, stop diteruskan', async () => {
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await host.handle('multiSetConcurrency', [8]);
    await host.handle('multiSetBlocked', ['Draft penuh']);
    await host.handle('multiSetAutoInject', [true]);
    await host.handle('multiAddCredential', [{ username: 'admin', password: QUEUE_SECRET }]);
    let snap = (await host.handle('multiSnapshot', [])) as MultiSnapshot;
    expect(snap).toMatchObject({
      running: true,
      concurrency: 8,
      blockedReason: 'Draft penuh',
      autoInject: true,
      credentialCount: 1,
    });
    await host.handle('multiSetBlocked', [null]);
    await host.handle('multiStop', []);
    snap = (await host.handle('multiSnapshot', [])) as MultiSnapshot;
    expect(snap.running).toBe(false);
    expect(snap.blockedReason).toBeNull();
    expect(host.isRunning()).toBe(false);
  });

  test('pendingEvents dan ackInjected membaca/membuang peristiwa tersimpan', async () => {
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    fake.state.injectMode = 'auto';
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(2000);
    const events = (await host.handle('multiPendingEvents', [])) as Array<{ eventId: string }>;
    expect(events).toHaveLength(1);
    await host.handle('multiAckInjected', [[events[0]?.eventId]]);
    expect(await host.handle('multiPendingEvents', [])).toEqual([]);
    host.dispose();
  });
});

describe('isInjecting dan onIdle', () => {
  test('benar selama ada perangkat injecting; onIdle dipanggil saat kembali tak sibuk', async () => {
    const { host, fake, onIdle } = setup();
    fake.state.leases = LEASES;
    fake.state.injectMode = 'manual';
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    expect(host.isInjecting()).toBe(false);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(1000);
    expect(host.isInjecting()).toBe(true);
    expect(onIdle).not.toHaveBeenCalled();
    fake.finishInject('192.168.88.10', { ok: true, stage: 'completed', message: 'ok' });
    await fake.advance(1000);
    expect(host.isInjecting()).toBe(false);
    expect(onIdle).toHaveBeenCalled();
    host.dispose();
  });
});

describe('onStopped', () => {
  test('dipanggil setelah multiStop selesai, saat Multi sudah tidak berjalan (promosi bundel dilepas)', async () => {
    const running: boolean[] = [];
    let host: ReturnType<typeof createMultiHost> | undefined;
    const made = setup({ onStopped: () => running.push(host?.isRunning() ?? true) });
    host = made.host;
    made.fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    expect(running).toEqual([]);
    await host.handle('multiStop', []);
    expect(running).toEqual([false]);
    host.dispose();
  });
});

describe('isInjecting setelah stop', () => {
  test('tetap benar sampai inject yang dibatalkan stop benar-benar selesai (inject tunggal tak boleh menyela)', async () => {
    const fake = createFakePorts();
    let settle: (() => void) | null = null;
    // Port yang tak segera menyelesaikan diri saat dibatalkan (sesi SSH masih ditutup).
    fake.ports.inject = () =>
      new Promise((resolve) => {
        settle = () => resolve({ ok: false, stage: 'cancelled', message: 'Dibatalkan' });
      });
    const host = createMultiHost({
      ports: fake.ports,
      ensureBundle: () => createBundleSession({ store, isBusy: () => false }).ensure(),
      emitChange: () => undefined,
      isSingleInjecting: () => false,
      isParallelTipe: () => true,
      excludeIp: () => '',
      preflight: async () => null,
      openExternal: async () => undefined,
    });
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(1000);
    expect(host.isInjecting()).toBe(true);
    const stopped = host.handle('multiStop', []);
    await fake.advance(0);
    expect(host.isRunning()).toBe(false);
    expect(host.isInjecting()).toBe(true);
    (settle as unknown as () => void)();
    await stopped;
    expect(host.isInjecting()).toBe(false);
    host.dispose();
  });
});

describe('Tipe batch boleh paralel atau tidak (dibaca proses utama)', () => {
  const MANY = [
    { ip: '192.168.88.10', mac: '58:D6:1F:0E:4E:01' },
    { ip: '192.168.88.11', mac: '58:D6:1F:0E:4E:02' },
    { ip: '192.168.88.12', mac: '58:D6:1F:0E:4E:03' },
  ];

  test.each([
    [false, 1],
    [true, 3],
  ])(
    'katalog parallelInject %s: paling banyak %i inject walau Concurrent 32',
    async (parallel, most) => {
      const asked: unknown[] = [];
      const { host, fake } = setup({
        isParallelTipe: (itemId, batch) => {
          asked.push([itemId, batch.brandId, batch.firmwareCode, batch.firmwares.length > 0]);
          return parallel;
        },
      });
      fake.state.leases = MANY;
      await host.handle('multiStart', [startCfg({ concurrency: 32 })]);
      await fake.advance(0);
      await host.handle('multiInjectAll', []);
      await host.handle('multiSetConcurrency', [32]);
      await fake.advance(0);
      expect(asked).toEqual([['item-1', UBIQUITI_BRAND_ID, 'WA', true]]);
      expect(fake.calls.inject.filter((call) => !call.settled)).toHaveLength(most);
      host.dispose();
    },
  );
});

describe('sesi batal yang belum tertutup menahan batch baru', () => {
  const REJECT = 'Inject yang dibatalkan masih ditutup. Tunggu sebentar lalu mulai lagi.';

  /** Port yang tak menghormati abort: sesi tertutup hanya saat `close()` dipanggil. */
  function hanging(parallelOf: () => boolean, patch: Partial<MultiHostDeps> = {}) {
    const fake = createFakePorts();
    const settlers: (() => void)[] = [];
    fake.ports.inject = () =>
      new Promise((resolve) => {
        settlers.push(() => resolve({ ok: false, stage: 'cancelled', message: 'Dibatalkan' }));
      });
    const made = setup({ ports: fake.ports, isParallelTipe: parallelOf, ...patch });
    fake.state.leases = LEASES;
    const close = async () => {
      for (const settle of settlers.splice(0)) settle();
      await fake.advance(0);
    };
    /** Mulai batch, inject satu perangkat, lalu hentikan dan lewati masa tenggang. */
    const abandon = async () => {
      await made.host.handle('multiStart', [startCfg()]);
      await fake.advance(0);
      await made.host.handle('multiInjectDevice', [MAC]);
      await fake.advance(1000);
      const stopped = made.host.handle('multiStop', []);
      await fake.advance(31_000);
      await stopped;
    };
    return { ...made, fake, close, abandon };
  }

  test.each([
    ['batch lama tak paralel, batch baru tak paralel', false, false],
    ['batch lama tak paralel, batch baru paralel', false, true],
    ['batch lama paralel, batch baru tak paralel', true, false],
  ])('%s: ditolak selagi sesi lama terbuka, diterima setelah tertutup', async (_n, old, next) => {
    let parallel = old;
    const { host, close, abandon } = hanging(() => parallel);
    await abandon();
    expect(host.isRunning()).toBe(false);
    expect(host.isInjecting()).toBe(true);
    parallel = next;
    await expect(host.handle('multiStart', [startCfg()])).rejects.toThrow(REJECT);
    expect(host.isRunning()).toBe(false);
    await close();
    expect(host.isInjecting()).toBe(false);
    await host.handle('multiStart', [startCfg()]);
    expect(host.isRunning()).toBe(true);
    host.dispose();
  });

  test('batch lama paralel, batch baru paralel: boleh dimulai selagi sesi lama terbuka', async () => {
    const { host, close, abandon } = hanging(() => true);
    await abandon();
    await host.handle('multiStart', [startCfg()]);
    expect(host.isRunning()).toBe(true);
    await close();
    host.dispose();
  });

  test('ditolak juga selagi stop() batch lama masih menunggu di masa tenggang', async () => {
    const { host, fake, close } = hanging(() => false);
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(1000);
    const stopped = host.handle('multiStop', []);
    await fake.advance(0);
    await expect(host.handle('multiStart', [startCfg()])).rejects.toThrow(REJECT);
    await close();
    await stopped;
    await host.handle('multiStart', [startCfg()]);
    expect(host.isRunning()).toBe(true);
    host.dispose();
  });

  test('sesi tertinggal yang akhirnya tertutup memanggil onIdle dan onStopped lagi', async () => {
    const onStopped = vi.fn();
    const { host, close, abandon, onIdle } = hanging(() => true, { onStopped });
    await abandon();
    onIdle.mockClear();
    onStopped.mockClear();
    await close();
    expect(onIdle).toHaveBeenCalled();
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(host.isInjecting()).toBe(false);
    host.dispose();
  });

  test('sesi yang tertutup selagi batch berjalan memanggil onIdle, bukan onStopped', async () => {
    const onStopped = vi.fn();
    const { host, fake, close, onIdle } = hanging(() => true, { onStopped });
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(1000);
    await host.handle('multiCancelDevice', [MAC]);
    await fake.advance(31_000);
    expect(host.isInjecting()).toBe(true);
    onIdle.mockClear();
    await close();
    expect(onIdle).toHaveBeenCalled();
    expect(onStopped).not.toHaveBeenCalled();
    host.dispose();
  });
});

describe('excludeIp dari bundel dan penahan jaringan', () => {
  const NET = 'Kabel Ethernet tidak tersambung';
  const COMPUTER = '10.3.1.50';
  const leases = [
    { ip: COMPUTER, mac: '58:D6:1F:0E:4E:01' },
    { ip: '10.3.1.60', mac: '58:D6:1F:0E:4E:02' },
  ];
  const pending = (fake: ReturnType<typeof setup>['fake']) =>
    fake.calls.inject.filter((call) => !call.settled);

  test('start mengisi excludeIp dari IP komputer di bundel, apa pun yang dikirim renderer', async () => {
    const { host, fake } = setup({ excludeIp: () => COMPUTER });
    fake.state.leases = leases;
    await host.handle('multiStart', [startCfg({ excludeIp: '10.3.1.60' })]);
    await fake.advance(0);
    const snap = (await host.handle('multiSnapshot', [])) as MultiSnapshot;
    expect(snap.devices.map((d) => d.ip)).toEqual(['10.3.1.60']);
    host.dispose();
  });

  test('tanpa bundel (excludeIp kosong) tidak ada yang dikecualikan; field renderer diabaikan', async () => {
    const { host, fake } = setup({ excludeIp: () => '' });
    fake.state.leases = leases;
    await host.handle('multiStart', [startCfg({ excludeIp: '10.3.1.60' })]);
    await fake.advance(0);
    const snap = (await host.handle('multiSnapshot', [])) as MultiSnapshot;
    expect(snap.devices).toHaveLength(2);
    host.dispose();
  });

  test('setNetworkHold menahan inject baru dan dilepas tanpa renderer', async () => {
    const { host, fake } = setup();
    fake.state.leases = leases;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    host.setNetworkHold(NET);
    await host.handle('multiInjectAll', []);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(0);
    expect(((await host.handle('multiSnapshot', [])) as MultiSnapshot).blockedReason).toBe(NET);
    host.setNetworkHold(null);
    await host.handle('multiInjectAll', []);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(2);
    host.dispose();
  });

  test('setNetworkHold setelah dispose tidak berbuat apa-apa', () => {
    const { host } = setup();
    host.dispose();
    expect(() => host.setNetworkHold(NET)).not.toThrow();
  });
});

describe('penahan unduhan bundel di proses utama', () => {
  const HOLD = 'Bundel sedang diunduh';
  const TWO = [
    { ip: '192.168.88.10', mac: '58:D6:1F:0E:4E:01' },
    { ip: '192.168.88.11', mac: '58:D6:1F:0E:4E:02' },
  ];
  const pending = (fake: ReturnType<typeof setup>['fake']) =>
    fake.calls.inject.filter((call) => !call.settled);

  test('unduhan yang mulai tanpa renderer menahan inject di batch berjalan; berakhir melepasnya', async () => {
    const { host, fake } = setup();
    fake.state.leases = TWO;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    host.setBundleHold(HOLD);
    await host.handle('multiInjectAll', []);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(0);
    expect(((await host.handle('multiSnapshot', [])) as MultiSnapshot).blockedReason).toBe(HOLD);
    host.setBundleHold(null);
    await host.handle('multiInjectAll', []);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(2);
    host.dispose();
  });

  test('unduhan yang mulai sebelum batch dimulai menahan Auto Inject; lepas = lanjut', async () => {
    const { host, fake } = setup();
    fake.state.leases = TWO;
    host.setBundleHold(HOLD);
    await host.handle('multiStart', [startCfg({ autoInject: true })]);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(0);
    host.setBundleHold(null);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(2);
    host.dispose();
  });

  test('melepas unduhan tidak melepas blokir draft dari renderer, dan sebaliknya', async () => {
    const { host, fake } = setup();
    fake.state.leases = TWO;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await host.handle('multiSetBlocked', ['Draft penuh']);
    host.setBundleHold(HOLD);
    host.setBundleHold(null);
    await host.handle('multiInjectAll', []);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(0);
    host.setBundleHold(HOLD);
    await host.handle('multiSetBlocked', [null]);
    await host.handle('multiInjectAll', []);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(0);
    host.setBundleHold(null);
    await host.handle('multiInjectAll', []);
    await fake.advance(0);
    expect(pending(fake)).toHaveLength(2);
    host.dispose();
  });
});

describe('saling-kecualikan arah sebaliknya', () => {
  test('inject tunggal yang berjalan saat Multi aktif menggagalkan inject perangkat tanpa menyentuh port', async () => {
    const { host, fake, setSingle } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    setSingle(true);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(2000);
    expect(fake.calls.inject).toHaveLength(0);
    const snap = (await host.handle('multiSnapshot', [])) as MultiSnapshot;
    expect(snap.devices[0]).toMatchObject({
      status: 'failed',
      message: 'Hentikan inject tunggal dulu',
    });
    host.dispose();
  });
});

describe('snapshot tidak membocorkan sandi', () => {
  test('snapshot, peristiwa, dan pesan galat bebas dari sandi sentinel', async () => {
    const { host, fake, emitted } = setup();
    fake.state.leases = LEASES;
    fake.state.injectMode = 'auto';
    await host.handle('multiStart', [startCfg()]);
    await host.handle('multiAddCredential', [{ username: 'admin', password: QUEUE_SECRET }]);
    await fake.advance(0);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(2000);
    const everything = JSON.stringify([
      emitted,
      await host.handle('multiSnapshot', []),
      await host.handle('multiPendingEvents', []),
    ]);
    for (const secret of [BASE_SECRET, SERVER_SECRET, QUEUE_SECRET]) {
      expect(everything).not.toContain(secret);
    }
    expect(emitted.length).toBeGreaterThan(0);

    const errors: string[] = [];
    for (const attempt of [
      () => host.handle('multiStart', [startCfg()]),
      () => host.handle('multiOpenWeb', ['AA:BB:CC:DD:EE:00']),
    ]) {
      await attempt().catch((e: unknown) => errors.push((e as Error).message));
    }
    for (const message of errors) {
      for (const secret of [BASE_SECRET, SERVER_SECRET, QUEUE_SECRET]) {
        expect(message).not.toContain(secret);
      }
    }
    host.dispose();
  });
});

describe('multiOpenWeb', () => {
  test('hanya untuk MAC yang ada di snapshot dan hanya https://<ip>', async () => {
    const { host, fake, openExternal } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await host.handle('multiOpenWeb', [MAC]);
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://192.168.88.10');

    await expect(host.handle('multiOpenWeb', ['AA:BB:CC:DD:EE:00'])).rejects.toBeInstanceOf(
      IpcError,
    );
    expect(openExternal).toHaveBeenCalledTimes(1);
    host.dispose();
  });

  test('IP yang bukan host sah ditolak walau MAC dikenal', async () => {
    const { host, fake, openExternal } = setup();
    fake.state.leases = [{ ip: 'bukan host!', mac: MAC }];
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    await expect(host.handle('multiOpenWeb', [MAC])).rejects.toBeInstanceOf(IpcError);
    expect(openExternal).not.toHaveBeenCalled();
    host.dispose();
  });
});

describe('dispose', () => {
  test('menghentikan engine dan menghentikan emisi snapshot', async () => {
    const { host, fake, emitted } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    host.dispose();
    await fake.advance(0);
    expect(host.isRunning()).toBe(false);
    const count = emitted.length;
    await fake.advance(10_000);
    expect(emitted.length).toBe(count);
    expect(fake.pendingSleeps).toBe(0);
  });

  test('dispose sesudah menambah kredensial tak menyisakan timer', async () => {
    const { host, fake } = setup();
    await host.handle('multiAddCredential', [{ username: 'admin', password: QUEUE_SECRET }]);
    host.dispose();
    await fake.advance(0);
    expect(fake.pendingSleeps).toBe(0);
  });
});

describe('sasaran penampil web (webTarget, isDeviceInjecting, onStarted)', () => {
  test('webTarget: null sebelum ada batch; sesudah mulai = IP snapshot dan Merk batch; MAC lain null', async () => {
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    expect(host.webTarget(MAC)).toBeNull();
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    expect(host.webTarget(MAC)).toEqual({ ip: '192.168.88.10', brandId: UBIQUITI_BRAND_ID });
    expect(host.webTarget('AA:BB:CC:DD:EE:00')).toBeNull();
    host.dispose();
  });

  test('webTarget memakai Merk hasil resolusi bundel, bukan kiriman renderer', async () => {
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg({ brandId: UBIQUITI_BRAND_ID })]);
    await fake.advance(0);
    expect(host.webTarget(MAC)?.brandId).toBe(UBIQUITI_BRAND_ID);
    host.dispose();
  });

  test('batchBrandId dilepas saat batch berhenti: webTarget kembali null', async () => {
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    expect(host.webTarget(MAC)).not.toBeNull();
    await host.handle('multiStop', []);
    expect(host.webTarget(MAC)).toBeNull();
    host.dispose();
  });

  test('isDeviceInjecting benar hanya untuk perangkat yang sedang inject', async () => {
    const { host, fake } = setup();
    fake.state.leases = LEASES;
    fake.state.injectMode = 'manual';
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(0);
    expect(host.isDeviceInjecting(MAC)).toBe(false);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(1000);
    expect(host.isDeviceInjecting(MAC)).toBe(true);
    expect(host.isDeviceInjecting('AA:BB:CC:DD:EE:00')).toBe(false);
    fake.finishInject('192.168.88.10', { ok: true, stage: 'completed', message: 'ok' });
    await fake.advance(1000);
    expect(host.isDeviceInjecting(MAC)).toBe(false);
    host.dispose();
  });

  test('onStarted dipanggil setelah batch dimulai, tidak saat mulai ditolak', async () => {
    const onStarted = vi.fn();
    const a = setup({ onStarted });
    a.setSingle(true);
    await expect(a.host.handle('multiStart', [startCfg()])).rejects.toThrow();
    expect(onStarted).not.toHaveBeenCalled();
    a.setSingle(false);
    await a.host.handle('multiStart', [startCfg()]);
    expect(onStarted).toHaveBeenCalledOnce();
    a.host.dispose();
  });
});

describe('router dan cara inject batch', () => {
  test('pemeriksaan router gagal: perangkat ditandai gagal tanpa menyentuh port inject', async () => {
    const preflight = vi.fn(async () => 'Router belum dalam mode Multi');
    const { host, fake } = setup({ preflight });
    fake.state.leases = LEASES;
    await host.handle('multiStart', [startCfg()]);
    await fake.advance(3000);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(0);
    const snap = (await host.handle('multiSnapshot', [])) as MultiSnapshot;
    expect(snap.devices[0]).toMatchObject({
      status: 'failed',
      message: 'Router belum dalam mode Multi',
    });
    expect(preflight).toHaveBeenCalledWith(expect.any(String), '192.168.88.10');
    expect(fake.calls.inject).toHaveLength(0);
    host.dispose();
  });

  test('Merk Mikrotik hanya untuk Tipe yang boleh paralel', async () => {
    const bundle = createBundleSession({ store, isBusy: () => false }).ensure();
    const profile = bundle.settings.profiles.find((entry) => entry.driver === 'mikrotik');
    const firmware = bundle.firmwares.find((entry) => entry.brandId === profile?.brandId);
    const cfg = startCfg({ brandId: profile?.brandId, firmwareCode: firmware?.code });
    const single = setup({ isParallelTipe: () => false });
    await expect(single.host.handle('multiStart', [cfg])).rejects.toThrow('mode Tunggal');
    single.host.dispose();

    const { host, fake } = setup();
    fake.state.leases = LEASES;
    await host.handle('multiStart', [cfg]);
    await fake.advance(3000);
    await host.handle('multiInjectDevice', [MAC]);
    await fake.advance(0);
    expect(fake.calls.inject[0]?.brand).toBe('mikrotik');
    host.dispose();
  });
});
