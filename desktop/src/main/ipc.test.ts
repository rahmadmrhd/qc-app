import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ApplyStep,
  BRIDGE_CHANNELS,
  type BundleStatus,
  type DeviceWebStatus,
  type DeviceWebTarget,
  hasControlChars,
  type InjectProgressDto,
  type RouterDiff,
  type RouterFilePlan,
  type RouterInventory,
  type RouterStatus,
} from '@countrylock/bridge-contract';
import { isCredentialFailure } from '@countrylock/credential-failure';
import type { NetworkStatus } from '@countrylock/network';
import { buildApplyPlan } from '@countrylock/router';
import { secretForms } from '@countrylock/script-template';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { activateBundle, defaultSettings, makeBundle } from '../../test-support/make-bundle';
import { removeTempDirSync } from '../../test-support/safe-rm';
import { BUNDLE_ERROR_MESSAGES, createBundleSession } from './bundle/bundle-session';
import { createBundleStore } from './bundle/bundle-store';
import { createCredentialPool } from './credentials/pool';
import { createRememberedCredentials } from './device/remembered-credentials';
import { type IpcDeps, type IpcEventLike, registerIpc } from './ipc';
import { IpcError } from './ipc-support';
import type { MultiHost } from './multi/host';
import { DEFAULT_SERVER_URL } from './settings';
import type { InjectOptions, InjectOutcome } from './ssh/inject-session';
import { openDraftStore } from './store/draft-store';
import { openPendingStore } from './store/pending-store';

const SERVER_PASSWORD = 'Srv#Pw!9';

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'qc-ipc-'));
});
afterEach(() => {
  removeTempDirSync(tmp);
});

/** Menulis bundel aktif (sandi router = SERVER_PASSWORD agar penyamaran sandi router dapat diuji). */
function installBundle(
  store: ReturnType<typeof createBundleStore>,
  options: Parameters<typeof makeBundle>[1] = {},
): void {
  const base = defaultSettings();
  makeBundle(store, {
    settings: { router: { ...base.router, password: SERVER_PASSWORD } },
    ...options,
  });
  activateBundle(store, options.number ?? 1);
}

function setup(overrides: Partial<IpcDeps> = {}, withBundle = true) {
  const handlers = new Map<string, Listener>();
  const store = openPendingStore(join(tmp, 'pending.db'));
  const draftStore = openDraftStore(join(tmp, 'draft.db'));
  // Tes menutup `store` di akhir; draft ikut ditutup agar berkasnya tak terkunci (Windows).
  const closePending = store.close.bind(store);
  store.close = () => {
    closePending();
    draftStore.close();
  };
  const clStore = createBundleStore(join(tmp, 'countrylock'));
  if (withBundle) installBundle(clStore);
  let ipcRef: ReturnType<typeof registerIpc> | undefined;
  const clBundles = createBundleSession({
    store: clStore,
    isBusy: () => (ipcRef?.isInjecting() ?? false) || multi.isRunning(),
  });
  const multi = {
    handle: vi.fn(async (): Promise<unknown> => undefined),
    isRunning: vi.fn(() => false),
    isInjecting: vi.fn(() => false),
    webTarget: vi.fn((): { ip: string; brandId: string } | null => null),
    isDeviceInjecting: vi.fn(() => false),
    hasOpenSession: vi.fn(() => false),
    setBundleHold: vi.fn(),
    setNetworkHold: vi.fn(),
    addCredential: vi.fn(),
    addScanned: vi.fn((entry) => pool.store.addScan(entry, clock.now).outcome),
    forgetCredentials: vi.fn(),
    dispose: vi.fn(),
  } satisfies MultiHost;
  // Kolam kredensial NYATA dengan jam terkendali, sama dengan `index.ts` nyata (butir 71: "held" kini PER-ID, bukan
  // lagi `busy()` kasar — kolam menangkap sendiri id yang dipegang mesin Multi dari `store.count`/`store.prune`,
  // dan `credentials.holdSingleAttempt`/`releaseSingleAttempt` di bawah menandai id yang dicoba jalur Tunggal,
  // ditandai `registerIpc` di `runInjectRequest`). `add` menulis langsung ke kolam (di aplikasi lewat engine Multi);
  // `list`/`update`/`remove` memanggil `pool.list/update/remove` ASLI (bukan tiruan di fixture), jadi tes ini
  // menguji logika `createCredentialPool` yang sesungguhnya.
  const clock = { now: 1_700_000_000_000 };
  const credentialChanges: Array<{ count: number }> = [];
  const pool = createCredentialPool({
    now: () => clock.now,
    onChange: (status) => credentialChanges.push(status),
  });
  const credentials = {
    add: vi.fn((cred: { username: string; password: string }) => {
      pool.store.add(cred, clock.now);
    }),
    addScan: vi.fn((entry) => multi.addScanned(entry)),
    count: () => pool.count(),
    candidates: (base: { username: string; password: string } | null) => pool.candidates(base),
    touch: (id: number) => pool.touch(id),
    report: (
      id: number,
      password: string,
      result: 'trying' | 'rejected' | 'success' | 'released',
      serial?: string,
    ) => pool.report(id, password, result, serial),
    nextAlternative: (tried: ReadonlySet<string>) => pool.nextAlternative(tried),
    list: vi.fn(async () => pool.list()),
    update: vi.fn(async (id: number, cred: { username: string; password: string }) =>
      pool.update(id, cred),
    ),
    remove: vi.fn(async (id: number) => pool.remove(id)),
    pairs: (id: number) => pool.pairs(id),
    holdSingleAttempt: (id: number) => pool.holdSingleAttempt(id),
    releaseSingleAttempt: () => pool.releaseSingleAttempt(),
  };
  const networkStatus = {
    verdict: {
      kind: 'ok' as const,
      adapterMac: null,
      adapterName: null,
      fix: null,
      message: 'ok',
      choices: [],
    },
    held: null,
    bypassed: false,
    checkedAt: null,
    busy: false,
    expected: null,
    planText: null,
  } satisfies NetworkStatus;
  const network = {
    status: vi.fn(() => networkStatus),
    check: vi.fn(async () => networkStatus),
    apply: vi.fn(async () => ({
      result: { ok: true as const },
      status: networkStatus,
    })),
    setAdapter: vi.fn(async (_mac: string | null) => networkStatus),
    bypass: vi.fn(() => networkStatus),
    heldReason: vi.fn((): string | null => null),
  };
  const routerStatus = {
    verdict: { kind: 'ok' as const, message: 'Router terhubung' },
    router: {
      version: '7.22.2 (stable)',
      board: 'RB850Gx2',
      identity: 'Country Lock - 03',
      marker: 'none' as const,
      deviceModeKnown: true,
      flagged: false,
    },
    found: [],
    checkedAt: 1,
    busy: false,
    paused: false,
  } satisfies RouterStatus;
  const router = {
    status: vi.fn(() => routerStatus),
    // S-1/I-2 (re-review putaran 2): tipe parameter EKSPLISIT (bukan disimpulkan dari `async () => ...` tanpa
    // argumen) -- supaya `router.check.mock.calls[n][0]` dapat diperiksa (lihat tes di bawah yang mencocokkan
    // `{ bypassBackoff: ... }` yang diteruskan `ipc.ts`).
    check: vi.fn(async (_opts?: { bypassBackoff: boolean }) => routerStatus),
  };
  const webStatus: DeviceWebStatus = {
    state: 'loading',
    host: '192.168.88.5',
    visible: false,
    error: null,
  };
  const deviceWeb = {
    open: vi.fn(async (_target: DeviceWebTarget) => webStatus),
    reload: vi.fn(() => webStatus),
    close: vi.fn(() => webStatus),
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    openExternal: vi.fn(async () => {}),
    status: vi.fn(() => webStatus),
  };
  const terminal = { open: vi.fn(), write: vi.fn(), resize: vi.fn(), close: vi.fn() };
  let ocrEpoch = 'ep-1';
  const ocrLink = {
    identity: vi.fn(() => ({
      computerId: 'pc-1',
      name: 'PC-UJI',
      epoch: ocrEpoch,
      session: 'sess-1',
    })),
    rotate: vi.fn(() => {
      ocrEpoch = 'ep-2';
    }),
  };
  const progress: Array<{ id: string } & InjectProgressDto> = [];
  const bundleStatus: BundleStatus = {
    state: 'idle',
    phase: null,
    progress: null,
    activeNumber: 1,
    readyNumber: null,
    syncedAt: null,
    error: null,
    retryAfterSeconds: null,
  };
  const bundleSync = {
    refresh: vi.fn(async (_options?: { force?: boolean }) => bundleStatus),
    status: vi.fn(() => bundleStatus),
  };
  const deps: IpcDeps = {
    ipcMain: { handle: (channel, listener) => void handlers.set(channel, listener) },
    bundles: clBundles,
    bundleSync,
    ping: vi.fn(async () => ({ ok: true, kind: 'success' as const })),
    readDeviceInfo: vi.fn(async () => ({
      ok: true as const,
      info: { model: 'm', serial: 's', country: 'c' },
    })),
    readRouterInfo: vi.fn(async () => ({ ok: true as const, serial: 's', model: 'm' })),
    fetchHostKey: vi.fn(async () => ({ type: 'ssh-rsa', base64: 'QUFBQUhPU1RLRVk=' })),
    runInject: vi.fn(async (): Promise<InjectOutcome> => ({ ok: true, reason: 'completed' })),
    pending: store,
    injectEvents: { add: vi.fn(), list: vi.fn(() => []), ack: vi.fn() },
    emitInjectActive: vi.fn(),
    draft: draftStore,
    auth: {
      status: vi.fn(() => ({ signedIn: false, email: null, serverUrl: DEFAULT_SERVER_URL })),
      start: vi.fn(async () => undefined),
      logout: vi.fn(),
      requestAccess: vi.fn(async () => 'sent' as const),
    },
    catalog: {
      snapshot: vi.fn(() => null),
      status: vi.fn(() => ({ state: 'idle' as const, itemCount: 0, syncedAt: null, error: null })),
      refresh: vi.fn(async () => ({
        state: 'ok' as const,
        itemCount: 2,
        syncedAt: '2026-11-16T10:00:00.000Z',
        error: null,
      })),
    },
    ui: { reload: vi.fn(async () => undefined) },
    app: {
      version: vi.fn(() => '1.2.3'),
      update: vi.fn(async () => ({ status: 'restarting' as const, message: 'Memasang pembaruan' })),
      openDownloads: vi.fn(async () => undefined),
      check: vi.fn(async () => ({ status: 'up-to-date' as const, message: 'Sudah terbaru' })),
      download: vi.fn(async () => ({ status: 'ready' as const, message: 'Siap' })),
      install: vi.fn(() => ({ status: 'restarting' as const, message: 'Memasang' })),
      state: vi.fn(() => ({ status: 'idle' as const })),
      reportUnsaved: vi.fn(),
    },
    multi,
    credentials,
    network,
    router,
    // Terapkan selisih router jump, langkah 3 (jembatan v18): bawaan "tak ada bundel/router terjangkau" (aman,
    // tak pernah dipanggil tanpa `readDiff` sukses lebih dulu); tes yang membutuhkan hasil nyata menimpa lewat
    // `overrides.routerSync`.
    routerSync: {
      readAndDiff: vi.fn(async () => ({ ok: false as const, outcome: 'unavailable' as const })),
      syncFiles: vi.fn(async (_options: unknown) => ({ ok: true as const, sent: 0, removed: 0 })),
      applyPlan: vi.fn(async () => ({ completed: [], failedAt: null, remaining: [] })),
      writeBackup: vi.fn(async () => ({ path: join(tmp, 'router-backup.json') })),
      // Langkah 4 (G1): bawaan "tak ada bridge aktif ditemukan" dan "penanda sukses ditulis" -- aman karena
      // `applyPlan` bawaan di atas TETAP mengembalikan `failedAt: null` + `remaining: []`, jadi handler SUNGGUH
      // memanggil keduanya pada tes yang tak menimpa `routerSync`; nilai ini sengaja tak pernah berdampak nyata
      // di tes LAIN (bukan tes `routerSync`) yang tak pernah sampai ke jalur `routerSyncBackupAndApply`.
      readBridgePortBridges: vi.fn(async () => ({ ok: true as const, bridges: [] })),
      writeMarker: vi.fn(async () => ({ ok: true as const })),
      userDataDir: tmp,
      emitProgress: vi.fn(),
    },
    // Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan): bawaan aman "tak ada router/bundel aktif"
    // (tanpa pernah menyentuh `rotationService`) -- tes yang menguji resolusi nyata menimpa lewat
    // `overrides.currentRouterOptions`/`currentBundleOptions`/`rotationService`.
    rotationService: {
      interfaces: vi.fn(async () => []),
      switchTo: vi.fn(async () => ({ ok: false as const, outcome: 'unreachable' as const })),
      moveBridge: vi.fn(),
      status: vi.fn(async () => ({
        activePort: null,
        switching: false,
        drift: 'none' as const,
        journal: null,
      })),
      candidates: vi.fn(async () => ({ computerPort: null, selected: [] })),
      setCandidates: vi.fn(),
    },
    currentRouterOptions: vi.fn(async () => null),
    currentBundleOptions: vi.fn(async () => null),
    modeService: {
      status: vi.fn(async () => null),
      apply: vi.fn(async () => ({ ok: true as const })),
    },
    currentModeOptions: vi.fn(async () => null),
    setupService: {
      inspect: vi.fn(async () => ({ ok: false as const, reason: 'unreachable' as const })),
      enableAdvanced: vi.fn(async () => ({ ok: true as const })),
      run: vi.fn(async () => ({ ok: true as const })),
      deviceMode: vi.fn(async () => 'ready' as const),
      requestAdvanced: vi.fn(async () => ({ ok: true as const })),
    },
    currentSetupGoal: () => 'no-bundle',
    portSetup: {
      inspect: vi.fn(async () => ({ ok: false as const, reason: 'not-found' as const })),
      add: vi.fn(async () => ({ ok: true as const })),
    },
    injectPreflight: vi.fn(async () => null),
    deviceWeb,
    terminal,
    ocrLink,
    emitProgress: (e) => progress.push(e),
    ...overrides,
  };
  const ipc = registerIpc(deps);
  ipcRef = ipc;
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`kanal tak terdaftar: ${channel}`);
    return Promise.resolve(handler({}, ...args));
  };
  return {
    deps,
    handlers,
    call,
    progress,
    store,
    ipc,
    multi,
    pool,
    clock,
    credentialChanges,
    network,
    router,
    deviceWeb,
    terminal,
    ocrLink,
    clStore,
    clBundles,
    bundleSync,
  };
}

const injectReq = (patch: Record<string, unknown> = {}) => ({
  id: 'run-1',
  brand: 'mikrotik',
  firmwareCode: 'AC',
  target: { ip: '192.168.88.1', username: 'admin', password: 'Pa$$w"rd?' },
  ...patch,
});

describe('registerIpc', () => {
  test('setiap kanal di BRIDGE_CHANNELS punya handler terdaftar dan sebaliknya', () => {
    const { handlers, store } = setup();
    expect([...handlers.keys()].sort()).toEqual(Object.values(BRIDGE_CHANNELS).sort());
    store.close();
  });

  test('handler menolak argumen tak valid sebelum menyentuh layanan', async () => {
    const { deps, call, store } = setup();
    const device = { brand: 'mikrotik', host: '10.0.0.1', username: 'admin', password: 'x' };
    const entry = {
      serial: 'AB12',
      brand: 'none',
      tipe: 't',
      date: '2026-11-12',
      timestamp: '2026-11-12T08:00:00.000Z',
    };
    const bad: Array<[string, unknown[]]> = [
      [BRIDGE_CHANNELS.devicePing, ['a;b']],
      [BRIDGE_CHANNELS.devicePing, ['']],
      [BRIDGE_CHANNELS.devicePing, []],
      [BRIDGE_CHANNELS.devicePing, ['10.0.0.1', 'lebih']],
      [BRIDGE_CHANNELS.devicePing, [{ host: '10.0.0.1' }]],
      [BRIDGE_CHANNELS.deviceReadInfo, [{ ...device, host: 'a b' }]],
      [BRIDGE_CHANNELS.deviceReadInfo, [{ ...device, username: '' }]],
      [BRIDGE_CHANNELS.deviceReadInfo, [{ ...device, password: 'x'.repeat(257) }]],
      [BRIDGE_CHANNELS.deviceReadRouterInfo, [{ ...device, brand: 'cisco' }]],
      [BRIDGE_CHANNELS.injectRun, [injectReq({ id: '' })]],
      [BRIDGE_CHANNELS.injectRun, [injectReq({ firmwareCode: '' })]],
      [BRIDGE_CHANNELS.injectRun, [{ ...injectReq(), scriptPath: 'C:\\x.txt' }]],
      [BRIDGE_CHANNELS.injectCancel, ['']],
      [BRIDGE_CHANNELS.injectCancel, ['../x']],
      [BRIDGE_CHANNELS.pendingAdd, [{ ...entry, serial: '' }]],
      [BRIDGE_CHANNELS.pendingAdd, [{ ...entry, date: 'kemarin' }]],
      [BRIDGE_CHANNELS.pendingRemove, ['']],
      [BRIDGE_CHANNELS.pendingList, ['jalur']],
      [BRIDGE_CHANNELS.draftLoad, ['jalur']],
      [BRIDGE_CHANNELS.draftSave, []],
      [BRIDGE_CHANNELS.draftSave, [['bukan objek']]],
      [BRIDGE_CHANNELS.draftSave, [[{ serial: 'A' }], 'lebih']],
      [BRIDGE_CHANNELS.bundleGet, ['D:\\Lain']],
      [BRIDGE_CHANNELS.bundleSync, []],
      [BRIDGE_CHANNELS.bundleSync, [{ force: 'ya' }]],
      [BRIDGE_CHANNELS.bundleSync, [{ force: true, serverUrl: 'https://jahat.example' }]],
      [BRIDGE_CHANNELS.bundleSync, [{ force: true }, 'lebih']],
      [BRIDGE_CHANNELS.bundleStatus, ['jalur']],
      [BRIDGE_CHANNELS.injectRun, [injectReq({ brandId: '' })]],
      [BRIDGE_CHANNELS.injectRun, [injectReq({ brandId: 'x'.repeat(101) })]],
    ];
    for (const [channel, args] of bad) {
      await expect(call(channel, ...args), channel).rejects.toThrow(/Argumen tidak valid/);
    }
    expect(deps.ping).not.toHaveBeenCalled();
    expect(deps.readDeviceInfo).not.toHaveBeenCalled();
    expect(deps.readRouterInfo).not.toHaveBeenCalled();
    expect(deps.runInject).not.toHaveBeenCalled();
    expect(deps.fetchHostKey).not.toHaveBeenCalled();
    expect(deps.bundleSync.refresh).not.toHaveBeenCalled();
    expect(store.list()).toEqual([]);
    store.close();
  });

  test('pesan galat validasi tidak memuat nilai yang dikirim (mis. kata sandi)', async () => {
    const { call, store } = setup();
    const error = await call(BRIDGE_CHANNELS.deviceReadInfo, {
      brand: 'mikrotik',
      host: 'host salah',
      username: 'admin',
      password: 'RahasiaBanget',
    }).catch((e: unknown) => e as Error);
    expect((error as Error).message).not.toContain('RahasiaBanget');
    store.close();
  });

  test('pengirim tak dipercaya ditolak sebelum validasi dan layanan', async () => {
    const { deps, call, store } = setup({ isTrustedSender: () => false });
    await expect(call(BRIDGE_CHANNELS.devicePing, '10.0.0.1')).rejects.toThrow(/tidak dipercaya/);
    expect(deps.ping).not.toHaveBeenCalled();
    store.close();
  });

  test('galat tak terduga dari layanan menjadi pesan generik tanpa isi aslinya', async () => {
    const { call, store } = setup({
      ping: vi.fn(async () => {
        throw new Error('gagal dengan sandi RahasiaBanget');
      }),
    });
    const error = (await call(BRIDGE_CHANNELS.devicePing, '10.0.0.1').catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.message).toBe('Terjadi galat pada proses utama');
    expect(error.message).not.toContain('RahasiaBanget');
    store.close();
  });

  test('ping, info perangkat, dan info router meneruskan argumen tervalidasi', async () => {
    const { deps, call, store } = setup();
    expect(await call(BRIDGE_CHANNELS.devicePing, '192.168.88.1')).toEqual({
      ok: true,
      kind: 'success',
    });
    expect(deps.ping).toHaveBeenCalledWith('192.168.88.1', 1000);
    const req = { brand: 'ubiquiti', host: '10.0.0.5', username: 'ubnt', password: 'ubnt' };
    await call(BRIDGE_CHANNELS.deviceReadInfo, req);
    expect(deps.readDeviceInfo).toHaveBeenCalledWith('ubiquiti', {
      host: '10.0.0.5',
      username: 'ubnt',
      password: 'ubnt',
    });
    await call(BRIDGE_CHANNELS.deviceReadRouterInfo, req);
    expect(deps.readRouterInfo).toHaveBeenCalledWith({
      host: '10.0.0.5',
      username: 'ubnt',
      password: 'ubnt',
    });
    store.close();
  });

  describe('bundel', () => {
    test('bundleGet: DTO tanpa sandi router dan tanpa isi skrip', async () => {
      const { call, store } = setup();
      const dto = (await call(BRIDGE_CHANNELS.bundleGet)) as Record<string, unknown>;
      expect(dto).toMatchObject({ number: 1 });
      expect(dto).not.toHaveProperty('scripts');
      const json = JSON.stringify(dto);
      expect(json).not.toContain(SERVER_PASSWORD);
      expect((dto.settings as { router: { ip: string; password: string } }).router).toMatchObject({
        ip: '192.168.88.2',
        password: '',
      });
      store.close();
    });

    test('bundleGet tidak melempar tanpa bundel: null', async () => {
      const { call, store } = setup({}, false);
      expect(await call(BRIDGE_CHANNELS.bundleGet)).toBeNull();
      store.close();
    });

    test('bundleGet tidak melempar walau bundel rusak: null', async () => {
      const { call, clStore, store } = setup();
      clStore.writeState({ active: 99, previous: null, ready: null, etag: null, syncedAt: null });
      expect(await call(BRIDGE_CHANNELS.bundleGet)).toBeNull();
      store.close();
    });

    test('bundleSync meneruskan force apa adanya dan bundleStatus hanya membaca status', async () => {
      const { call, bundleSync, store } = setup();
      await call(BRIDGE_CHANNELS.bundleSync, { force: false });
      expect(bundleSync.refresh).toHaveBeenLastCalledWith({ force: false });
      await call(BRIDGE_CHANNELS.bundleSync, { force: true });
      expect(bundleSync.refresh).toHaveBeenLastCalledWith({ force: true });
      expect(bundleSync.status).not.toHaveBeenCalled();
      expect(await call(BRIDGE_CHANNELS.bundleStatus)).toMatchObject({ state: 'idle' });
      expect(bundleSync.status).toHaveBeenCalledOnce();
      expect(bundleSync.refresh).toHaveBeenCalledTimes(2);
      store.close();
    });

    test('hanya galat bundel (pesan pengguna) dan IpcError yang diteruskan; status sinkron tak memuat token', async () => {
      const { call, bundleSync, store } = setup();
      bundleSync.status.mockImplementationOnce(() => {
        throw new Error('gagal dengan Bearer rahasia');
      });
      await expect(call(BRIDGE_CHANNELS.bundleStatus)).rejects.toThrow(
        'Terjadi galat pada proses utama',
      );
      store.close();
    });

    test('bundel ready dipromosikan oleh bundleGet saat idle dan DITAHAN selama inject berjalan', async () => {
      let release: () => void = () => undefined;
      let started: () => void = () => undefined;
      const startedPromise = new Promise<void>((resolveStarted) => {
        started = resolveStarted;
      });
      const runInject = vi.fn(
        () =>
          new Promise<InjectOutcome>((resolveRun) => {
            release = () => resolveRun({ ok: true, reason: 'completed' });
            started();
          }),
      );
      const { call, clStore, store } = setup({ runInject });
      // Bundel 2 siap saat idle: bundleGet mempromosikannya.
      installBundle(clStore, { number: 2 });
      clStore.writeState({ ...clStore.readState(), active: 1, ready: 2 });
      expect(((await call(BRIDGE_CHANNELS.bundleGet)) as { number: number }).number).toBe(2);
      expect(clStore.readState()).toMatchObject({ active: 2, previous: 1, ready: null });

      // Inject berjalan: bundel 3 yang tiba selama itu tidak dipromosikan sampai inject selesai.
      const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
      await startedPromise;
      installBundle(clStore, { number: 3 });
      clStore.writeState({ ...clStore.readState(), active: 2, ready: 3 });
      expect(((await call(BRIDGE_CHANNELS.bundleGet)) as { number: number }).number).toBe(2);
      expect(clStore.readState()).toMatchObject({ active: 2, ready: 3 });
      release();
      await running;
      expect(((await call(BRIDGE_CHANNELS.bundleGet)) as { number: number }).number).toBe(3);
      store.close();
    });

    test('injectRun mempromosikan bundel ready SEBELUM berjalan, dan memakai bundel itu sampai selesai', async () => {
      let captured: InjectOptions | undefined;
      const runInject = vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        captured = opts;
        return { ok: true, reason: 'completed' };
      });
      const { call, clStore, store } = setup({ runInject });
      const base = defaultSettings();
      installBundle(clStore, {
        number: 2,
        settings: {
          router: { ...base.router, password: SERVER_PASSWORD },
          profiles: base.profiles.map((profile) =>
            profile.driver === 'mikrotik'
              ? {
                  ...profile,
                  modes: { ...profile.modes, single: { ...profile.modes.single, ip: '10.9.9.9' } },
                }
              : profile,
          ),
        },
      });
      clStore.writeState({ ...clStore.readState(), active: 1, ready: 2 });
      await call(BRIDGE_CHANNELS.injectRun, injectReq());
      expect(clStore.readState()).toMatchObject({ active: 2, ready: null });
      expect(captured).toBeDefined();
      store.close();
    });

    test('bundel siap tak terbaca: injectRun gagal DISK, bukan memakai bundel lama', async () => {
      const { deps, call, clStore, store } = setup();
      // Folder di tempat berkas manifest: membacanya gagal dengan galat yang bukan "tidak ada".
      mkdirSync(join(tmp, 'countrylock', 'manifests', '2.json'));
      clStore.writeState({ ...clStore.readState(), active: 1, ready: 2 });
      expect(await call(BRIDGE_CHANNELS.injectRun, injectReq())).toEqual({
        ok: false,
        stage: 'failed',
        message: BUNDLE_ERROR_MESSAGES.DISK,
      });
      expect(deps.runInject).not.toHaveBeenCalled();
      expect(clStore.readState()).toMatchObject({ active: 1, ready: 2 });
      expect(await call(BRIDGE_CHANNELS.bundleGet)).toBeNull();
      store.close();
    });

    test('promosi tak dapat ditulis: bundleGet tak melempar dan injectRun gagal DISK', async () => {
      const { deps, call, clStore, store } = setup();
      clStore.writeState({ ...clStore.readState(), active: 1, ready: 2 });
      // Folder di tempat berkas sementara: menulis `state.json` gagal.
      mkdirSync(join(tmp, 'countrylock', 'state.json.tmp'));
      expect(await call(BRIDGE_CHANNELS.bundleGet)).toBeNull();
      expect(await call(BRIDGE_CHANNELS.injectRun, injectReq())).toEqual({
        ok: false,
        stage: 'failed',
        message: BUNDLE_ERROR_MESSAGES.DISK,
      });
      expect(deps.runInject).not.toHaveBeenCalled();
      expect(clStore.readState()).toMatchObject({ active: 1, ready: 2 });
      store.close();
    });
  });

  describe('kredensial bersama (jembatan v17)', () => {
    const ubnt = { brand: 'ubiquiti', host: '10.0.0.5' };
    type InfoCall = { host: string; username: string; password: string };
    /** `readDeviceInfo` yang hanya menerima sandi tertentu; selain itu `PERMISSION_DENIED`. */
    const readAcceptingOnly = (good: string) =>
      vi.fn(async (_brand: unknown, conn: InfoCall) =>
        conn.password === good
          ? { ok: true as const, info: { model: 'm', serial: 's', country: 'c' } }
          : { ok: false as const, error: 'PERMISSION_DENIED' as const },
      );

    test('credentialAdd menambah ke kolam dan memancarkan jumlah saja (tanpa sandi); credentialStatus hanya count', async () => {
      const { call, credentialChanges, store } = setup();
      expect(await call(BRIDGE_CHANNELS.credentialStatus)).toEqual({ count: 0 });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'SandiRahasia1' });
      expect(await call(BRIDGE_CHANNELS.credentialStatus)).toEqual({ count: 1 });
      expect(credentialChanges).toEqual([{ count: 1 }]);
      expect(JSON.stringify(credentialChanges)).not.toContain('SandiRahasia1');
      expect(JSON.stringify(await call(BRIDGE_CHANNELS.credentialStatus))).not.toContain(
        'SandiRahasia1',
      );
      store.close();
    });

    test('credentialAdd menolak argumen tak valid sebelum menyentuh kolam', async () => {
      const { deps, call, store } = setup();
      for (const bad of [
        { username: 'admin', password: '' },
        { username: '', password: 'x' },
        { username: 'admin', password: 'p'.repeat(257) },
        { username: 'u'.repeat(129), password: 'x' },
        { username: 'admin', password: 'a\nb' },
        { username: 'admin', password: 'x', extra: 1 },
      ]) {
        await expect(call(BRIDGE_CHANNELS.credentialAdd, bad)).rejects.toThrow(
          /Argumen tidak valid/,
        );
      }
      await expect(call(BRIDGE_CHANNELS.credentialAdd)).rejects.toThrow(/Argumen tidak valid/);
      await expect(call(BRIDGE_CHANNELS.credentialStatus, 'lebih')).rejects.toThrow(
        /Argumen tidak valid/,
      );
      expect(deps.credentials.add).not.toHaveBeenCalled();
      store.close();
    });

    test('credentialList: {id, username, password} apa adanya (keputusan pemilik produk 2026-12-07, A4 dibatalkan)', async () => {
      const { call, store } = setup();
      expect(await call(BRIDGE_CHANNELS.credentialList)).toEqual([]);
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'SandiAsli1' });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'tech', password: 'SandiAsli2' });
      expect(await call(BRIDGE_CHANNELS.credentialList)).toEqual([
        { id: 1, username: 'admin', password: 'SandiAsli1' },
        { id: 2, username: 'tech', password: 'SandiAsli2' },
      ]);
      await expect(call(BRIDGE_CHANNELS.credentialList, 'lebih')).rejects.toThrow(
        /Argumen tidak valid/,
      );
      store.close();
    });

    test('credentialTry: hanya login yang berhasil masuk antrean dan diingat; yang ingatan dicoba lagi', async () => {
      const remembered = createRememberedCredentials(join(tmp, 'device-cred.json'), null);
      const readDeviceInfo = vi.fn(async (_brand: unknown, conn: { password: string }) =>
        conn.password === 'label-pabrik'
          ? { ok: true as const, info: { model: 'M', serial: 'SN9', country: '' } }
          : { ok: false as const, error: 'PERMISSION_DENIED' as const },
      );
      const { call, pool, store } = setup({ remembered, readDeviceInfo });
      const req = { brand: 'ubiquiti', host: '192.168.1.20', username: 'ubnt' };
      expect(await call(BRIDGE_CHANNELS.credentialTry, { ...req, password: 'salah' })).toEqual({
        ok: false,
        error: 'PERMISSION_DENIED',
      });
      expect(pool.count()).toBe(0);
      expect(remembered.forHost(req.host)).toEqual([]);
      await call(BRIDGE_CHANNELS.credentialTry, { ...req, password: 'label-pabrik' });
      expect(pool.count()).toBe(1);
      expect(remembered.forHost(req.host).map((e) => e.serial)).toEqual(['SN9']);
      // Sesi baru (antrean kosong): yang diingat tetap dipakai tanpa diketik lagi.
      const again = setup({ remembered, readDeviceInfo });
      expect(
        await again.call(BRIDGE_CHANNELS.deviceReadInfo, { brand: 'ubiquiti', host: req.host }),
      ).toMatchObject({ ok: true, info: { serial: 'SN9' }, credential: { id: 1 } });
      expect(again.pool.count()).toBe(1);
      store.close();
      again.store.close();
    });

    test('menghapus atau mengubah dari daftar ikut membuang sandi tersimpan di disk', async () => {
      const file = join(tmp, 'device-cred.json');
      const crypto = {
        encrypt: (text: string) => Buffer.from(text, 'utf8'),
        decrypt: (data: Buffer) => data.toString('utf8'),
      };
      const remembered = createRememberedCredentials(file, crypto);
      for (const n of [1, 2]) {
        remembered.add({ serial: `SN${n}`, host: 'h', username: 'u', password: `p${n}` });
      }
      const { call, store } = setup({ remembered });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'u', password: 'p1' });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'u', password: 'p2' });
      await call(BRIDGE_CHANNELS.credentialRemove, 1);
      await call(BRIDGE_CHANNELS.credentialUpdate, { id: 2, username: 'u', password: 'baru' });
      expect(createRememberedCredentials(file, crypto).forHost('h')).toEqual([]);
      store.close();
    });

    test('credentialUpdate mengganti username/password entri; menolak bila dipegang PER-ID (butir 71) atau id tak ada', async () => {
      const { call, pool, credentialChanges, store } = setup();
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Lama1' }); // id 1
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'tech', password: 'Lama2' }); // id 2
      credentialChanges.length = 0;
      expect(
        await call(BRIDGE_CHANNELS.credentialUpdate, {
          id: 1,
          username: 'admin2',
          password: 'Baru1',
        }),
      ).toBe(true);
      expect(await call(BRIDGE_CHANNELS.credentialList)).toEqual([
        { id: 1, username: 'admin2', password: 'Baru1' },
        { id: 2, username: 'tech', password: 'Lama2' },
      ]);
      // Jumlah tak berubah, tetapi pendengar tetap diberitahu (sama seperti `add`/`remove`): renderer memuat ulang daftar.
      expect(credentialChanges).toEqual([{ count: 2 }]);
      // id tak ada.
      expect(
        await call(BRIDGE_CHANNELS.credentialUpdate, { id: 99, username: 'x', password: 'y' }),
      ).toBe(false);
      // Dipegang PER-ID (butir 71): HANYA id yang sedang dicoba jalur Tunggal (`holdSingleAttempt`, dipanggil
      // `runInjectRequest` di sekeliling percobaan — disimulasikan langsung di sini) ditolak; id LAIN di kolam
      // tetap bebas, berbeda dari `multi.isActive()`/`busy()` kasar yang lama (menolak SEMUA id).
      pool.holdSingleAttempt(1);
      expect(
        await call(BRIDGE_CHANNELS.credentialUpdate, { id: 1, username: 'x', password: 'y' }),
      ).toBe(false);
      expect(
        await call(BRIDGE_CHANNELS.credentialUpdate, { id: 2, username: 'tech2', password: 'z' }),
      ).toBe(true);
      expect(await call(BRIDGE_CHANNELS.credentialList)).toEqual([
        { id: 1, username: 'admin2', password: 'Baru1' },
        { id: 2, username: 'tech2', password: 'z' },
      ]);
      pool.releaseSingleAttempt();
      await expect(
        call(BRIDGE_CHANNELS.credentialUpdate, { id: 1, username: 'u'.repeat(129), password: 'y' }),
      ).rejects.toThrow(/Argumen tidak valid/);
      store.close();
    });

    test('credentialRemove membuang entri yang ada; false bila tak ada atau dipegang PER-ID (butir 71); event qc:credentials:changed terpancar', async () => {
      const { call, pool, credentialChanges, store } = setup();
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'X1' }); // id 1
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'tech', password: 'X2' }); // id 2
      credentialChanges.length = 0;
      expect(await call(BRIDGE_CHANNELS.credentialRemove, 99)).toBe(false);
      expect(credentialChanges).toEqual([]);
      pool.holdSingleAttempt(1);
      expect(await call(BRIDGE_CHANNELS.credentialRemove, 1)).toBe(false);
      // id 2 bukan yang ditandai: tetap bisa dihapus walau SATU percobaan Tunggal sedang berjalan.
      expect(await call(BRIDGE_CHANNELS.credentialRemove, 2)).toBe(true);
      pool.releaseSingleAttempt();
      expect(await call(BRIDGE_CHANNELS.credentialRemove, 1)).toBe(true);
      expect(credentialChanges).toEqual([{ count: 1 }, { count: 0 }]);
      expect(await call(BRIDGE_CHANNELS.credentialList)).toEqual([]);
      await expect(call(BRIDGE_CHANNELS.credentialRemove, 0)).rejects.toThrow(
        /Argumen tidak valid/,
      );
      store.close();
    });

    test('readInfo tanpa kredensial: bawaan salah + antrean benar = sukses di kandidat kedua, antrean disegarkan', async () => {
      const readDeviceInfo = readAcceptingOnly('Benar123');
      const { call, pool, clock, store } = setup({ readDeviceInfo });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Benar123' });
      const addedAt = pool.store.entries()[0]?.usedAt;
      clock.now += 10 * 60_000;
      const result = await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt);
      expect(result).toMatchObject({ ok: true });
      // Bawaan profil Ubiquiti (ubnt/ubnt) dulu, lalu entri antrean.
      expect(readDeviceInfo.mock.calls.map(([, conn]) => conn.username)).toEqual(['ubnt', 'admin']);
      expect(readDeviceInfo.mock.calls[0]?.[1]).toEqual({
        host: '10.0.0.5',
        username: 'ubnt',
        password: 'ubnt',
      });
      expect(pool.store.entries()[0]?.usedAt).toBe(clock.now);
      expect(pool.store.entries()[0]?.usedAt).not.toBe(addedAt);
      store.close();
    });

    test('bawaan benar: berhenti di kandidat pertama dan antrean tak disentuh', async () => {
      const readDeviceInfo = readAcceptingOnly('ubnt');
      const { call, pool, clock, store } = setup({ readDeviceInfo });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Lain123' });
      const addedAt = pool.store.entries()[0]?.usedAt;
      clock.now += 60_000;
      expect(await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt)).toMatchObject({ ok: true });
      expect(readDeviceInfo).toHaveBeenCalledTimes(1);
      expect(pool.store.entries()[0]?.usedAt).toBe(addedAt);
      store.close();
    });

    test('semua kandidat ditolak, atau kolam kosong dan bawaan salah: galat kredensial tanpa membocorkan sandi', async () => {
      const readDeviceInfo = readAcceptingOnly('tidak-ada-yang-cocok');
      const { call, store } = setup({ readDeviceInfo });
      expect(await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt)).toEqual({
        ok: false,
        error: 'PERMISSION_DENIED',
      });
      expect(readDeviceInfo).toHaveBeenCalledTimes(1);
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'RahasiaX999' });
      const result = await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt);
      expect(result).toEqual({ ok: false, error: 'PERMISSION_DENIED' });
      expect(JSON.stringify(result)).not.toContain('RahasiaX999');
      expect(readDeviceInfo).toHaveBeenCalledTimes(3);
      store.close();
    });

    test('OCR v32: addScan menolak field asing dan diteruskan ke multiHost', async () => {
      const { call, deps, store } = setup();
      const entry = {
        username: 'admin',
        password: 'A01',
        seen: ['AO1'],
        charset: 'upper' as const,
        source: 'ocr-computer' as const,
      };
      await expect(call(BRIDGE_CHANNELS.credentialAddScan, { ...entry, extra: 1 })).rejects.toThrow(
        /Argumen tidak valid/,
      );
      expect(deps.credentials.addScan).not.toHaveBeenCalled();
      expect(await call(BRIDGE_CHANNELS.credentialAddScan, entry)).toBe('added');
      expect(deps.credentials.addScan).toHaveBeenCalledWith(entry);
      expect(deps.multi.addScanned).toHaveBeenCalledWith(entry);
      const phoneEntry = { ...entry, password: 'B02', source: 'ocr-phone' as const };
      expect(await call(BRIDGE_CHANNELS.credentialAddScan, phoneEntry)).toBe('added');
      expect(deps.credentials.addScan).toHaveBeenCalledWith(phoneEntry);
      await expect(
        call(BRIDGE_CHANNELS.credentialAddScan, { ...entry, source: 'manual' }),
      ).rejects.toThrow(/Argumen tidak valid/);
      store.close();
    });

    test('OCR Link v33: identity tetap dan rotate hanya mengganti epoch', async () => {
      const { call, store } = setup();
      const first = await call(BRIDGE_CHANNELS.ocrLinkIdentity);
      expect(first).toEqual({
        computerId: 'pc-1',
        name: 'PC-UJI',
        epoch: 'ep-1',
        session: 'sess-1',
      });
      await call(BRIDGE_CHANNELS.ocrLinkRotate);
      const second = await call(BRIDGE_CHANNELS.ocrLinkIdentity);
      expect(second).toEqual({
        computerId: 'pc-1',
        name: 'PC-UJI',
        epoch: 'ep-2',
        session: 'sess-1',
      });
      store.close();
    });

    test('OCR v32: alternatif berhasil di deviceReadInfo mempromosikan password dan mengisi original', async () => {
      const readDeviceInfo = readAcceptingOnly('AO18');
      const { call, store } = setup({ readDeviceInfo });
      await call(BRIDGE_CHANNELS.credentialAddScan, {
        username: 'admin',
        password: 'A018',
        seen: [],
        charset: 'upper',
        source: 'ocr-computer',
      });
      const result = await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt);
      expect(result).toMatchObject({
        ok: true,
        credential: { id: 1, username: 'admin' },
      });
      expect(readDeviceInfo.mock.calls.map(([, c]) => c.password)).toEqual([
        'ubnt',
        'A018',
        'AO18',
      ]);
      expect(await call(BRIDGE_CHANNELS.credentialList)).toEqual([
        {
          id: 1,
          username: 'admin',
          password: 'AO18',
          source: 'ocr-computer',
          state: 'success',
          serial: 's',
          original: 'A018',
          rejected: ['A018'],
        },
      ]);
      store.close();
    });

    test('OCR v32: attemptSession sama tidak mengirim ulang pasangan ditolak; sesi berbeda mengirim lagi; credentialAdd menghapus dari memori', async () => {
      const sessionA = '11111111-2222-4333-8444-555555555551';
      const sessionB = '11111111-2222-4333-8444-555555555552';
      const readDeviceInfo = readAcceptingOnly('tidak-cocok');
      const { call, store } = setup({ readDeviceInfo });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'PW1' });
      await call(BRIDGE_CHANNELS.deviceReadInfo, { ...ubnt, attemptSession: sessionA });
      expect(readDeviceInfo).toHaveBeenCalledTimes(2); // ubnt, PW1
      // Sesi sama: tidak mengirim ulang
      await call(BRIDGE_CHANNELS.deviceReadInfo, { ...ubnt, attemptSession: sessionA });
      expect(readDeviceInfo).toHaveBeenCalledTimes(2);
      // credentialAdd manual menghapus PW1 dari memori semua sesi
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'PW1' });
      await call(BRIDGE_CHANNELS.deviceReadInfo, { ...ubnt, attemptSession: sessionA });
      expect(readDeviceInfo).toHaveBeenCalledTimes(3); // hanya PW1
      // Sesi berbeda: mengirim ulang dari awal
      await call(BRIDGE_CHANNELS.deviceReadInfo, { ...ubnt, attemptSession: sessionB });
      expect(readDeviceInfo).toHaveBeenCalledTimes(5); // ubnt, PW1
      store.close();
    });

    test('OCR v32: deviceReadInfo berhenti di 6 alternatif dengan hint similar-exhausted', async () => {
      const readDeviceInfo = readAcceptingOnly('tidak-cocok');
      const { call, store } = setup({ readDeviceInfo });
      for (const [u, p] of [
        ['u1', '018'],
        ['u2', '520'],
        ['u3', '185'],
      ]) {
        await call(BRIDGE_CHANNELS.credentialAddScan, {
          username: u,
          password: p,
          seen: [],
          charset: 'upper',
          source: 'ocr-computer',
        });
      }
      const res = await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt);
      expect(res).toEqual({
        ok: false,
        error: 'PERMISSION_DENIED',
        hint: 'similar-exhausted',
      });
      // ubnt + 3 utama + tepat 6 alternatif = 10
      expect(readDeviceInfo).toHaveBeenCalledTimes(1 + 3 + 6);
      store.close();
    });

    test('OCR v32: injectRun tanpa kredensial memakai urutan bawaan -> antrean -> diingat -> alternatif', async () => {
      const remembered = createRememberedCredentials(join(tmp, 'device-cred.json'), null);
      remembered.add({
        serial: 'SN1',
        host: '10.0.0.5',
        username: 'rem',
        password: 'REM_PW',
      });
      const tried: string[] = [];
      const runInject = vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        tried.push(opts.password);
        if (opts.password === 'AO18') {
          return { ok: true, reason: 'completed' };
        }
        return { ok: false, reason: 'auth' };
      });
      const { call, store } = setup({
        remembered,
        runInject,
        readDeviceInfo: vi.fn(async () => ({
          ok: true as const,
          info: { model: 'M', serial: 'SN-OCR', country: '' },
        })),
        fetchHostKey: vi.fn(async () => ({ type: 'ssh-rsa', base64: 'QUFBQUhPU1RLRVk=' })),
      });
      await call(BRIDGE_CHANNELS.credentialAddScan, {
        username: 'admin',
        password: 'A018',
        seen: [],
        charset: 'upper',
        source: 'ocr-computer',
      });
      const res = await call(BRIDGE_CHANNELS.injectRun, {
        id: 'inj-ocr-1',
        brand: 'ubiquiti',
        firmwareCode: 'WA',
        target: { ip: '10.0.0.5' },
        knownInfo: { model: 'M', serial: 'SN-OCR', country: '' },
      });
      expect(res).toMatchObject({ ok: true, stage: 'completed' });
      expect(tried).toEqual(['ubnt', 'A018', 'REM_PW', 'AO18']);
      expect(await call(BRIDGE_CHANNELS.credentialList)).toEqual([
        {
          id: 1,
          username: 'admin',
          password: 'AO18',
          source: 'ocr-computer',
          state: 'success',
          serial: 'SN-OCR',
          original: 'A018',
          rejected: ['A018'],
          devices: [{ serial: 'SN-OCR' }],
        },
      ]);
      store.close();
    });

    const scanOf = (username: string, password: string) => ({
      username,
      password,
      seen: [],
      charset: 'upper' as const,
      source: 'ocr-computer' as const,
    });

    test('scan yang masuk selagi login: password utamanya dicoba sebelum alternatif (readInfo)', async () => {
      const tried: string[] = [];
      let add: () => Promise<unknown> = async () => undefined;
      const readDeviceInfo = vi.fn(async (_brand: string, conn: { password: string }) => {
        tried.push(conn.password);
        if (conn.password === 'A018') await add();
        return { ok: false as const, error: 'PERMISSION_DENIED' as const };
      });
      const { call, store } = setup({ readDeviceInfo });
      add = () => call(BRIDGE_CHANNELS.credentialAddScan, scanOf('b', 'XYWW'));
      await call(BRIDGE_CHANNELS.credentialAddScan, scanOf('a', 'A018'));
      await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt);
      expect(tried.slice(0, 3)).toEqual(['ubnt', 'A018', 'XYWW']);
      store.close();
    });

    test('scan yang masuk selagi login: password utamanya dicoba sebelum alternatif (injectRun)', async () => {
      const tried: string[] = [];
      let add: () => Promise<unknown> = async () => undefined;
      const runInject = vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        tried.push(opts.password);
        if (opts.password === 'A018') await add();
        return { ok: false, reason: 'auth' };
      });
      const { call, store } = setup({
        runInject,
        fetchHostKey: vi.fn(async () => ({ type: 'ssh-rsa', base64: 'QUFBQUhPU1RLRVk=' })),
      });
      add = () => call(BRIDGE_CHANNELS.credentialAddScan, scanOf('b', 'XYWW'));
      await call(BRIDGE_CHANNELS.credentialAddScan, scanOf('a', 'A018'));
      await call(BRIDGE_CHANNELS.injectRun, {
        id: 'inj-ocr-2',
        brand: 'ubiquiti',
        firmwareCode: 'WA',
        target: { ip: '10.0.0.5' },
      });
      expect(tried.slice(0, 3)).toEqual(['ubnt', 'A018', 'XYWW']);
      store.close();
    });

    test('sandi tersimpan yang dihapus selagi login berjalan tidak dikirim lagi (readInfo dan injectRun)', async () => {
      const remembered = createRememberedCredentials(join(tmp, 'device-cred.json'), null);
      const keep = () => {
        for (const n of [1, 2]) {
          const password = `REM${n}`;
          remembered.add({ serial: `SN${n}`, host: '10.0.0.5', username: 'rem', password });
        }
      };
      const tried: string[] = [];
      const drop = (password: string) => {
        tried.push(password);
        if (!password.startsWith('REM')) return;
        remembered.remove('rem', 'REM1');
        remembered.remove('rem', 'REM2');
      };
      const { call, store } = setup({
        remembered,
        readDeviceInfo: vi.fn(async (_brand, conn) => {
          drop(conn.password);
          return { ok: false as const, error: 'PERMISSION_DENIED' as const };
        }),
        runInject: vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
          drop(opts.password);
          return { ok: false, reason: 'auth' };
        }),
        fetchHostKey: vi.fn(async () => ({ type: 'ssh-rsa', base64: 'QUFBQUhPU1RLRVk=' })),
      });
      keep();
      await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt);
      expect(tried.filter((p) => p.startsWith('REM'))).toHaveLength(1);
      tried.length = 0;
      keep();
      await call(BRIDGE_CHANNELS.injectRun, ubntInject());
      expect(tried.filter((p) => p.startsWith('REM'))).toHaveLength(1);
      store.close();
    });

    test('sandi yang diingat dan berhasil masuk antrean sebagai Berhasil + SN (readInfo dan credentialTry)', async () => {
      const remembered = createRememberedCredentials(join(tmp, 'device-cred.json'), null);
      remembered.add({ serial: 'SN1', host: '10.0.0.5', username: 'rem', password: 'REM_PW' });
      const readDeviceInfo = readAcceptingOnly('REM_PW');
      const first = setup({ remembered, readDeviceInfo });
      await first.call(BRIDGE_CHANNELS.deviceReadInfo, ubnt);
      expect(await first.call(BRIDGE_CHANNELS.credentialList)).toMatchObject([
        { password: 'REM_PW', state: 'success', serial: 's' },
      ]);
      first.store.close();

      const second = setup({ readDeviceInfo });
      await second.call(BRIDGE_CHANNELS.credentialTry, {
        brand: 'ubiquiti',
        host: '10.0.0.5',
        username: 'rem',
        password: 'REM_PW',
      });
      expect(await second.call(BRIDGE_CHANNELS.credentialList)).toMatchObject([
        { password: 'REM_PW', state: 'success', serial: 's' },
      ]);
      second.store.close();
    });

    test('baris diubah atau dihapus: ingatan penolakan pasangannya dibersihkan', async () => {
      const session = '11111111-2222-4333-8444-555555555553';
      const tried: string[] = [];
      const readDeviceInfo = vi.fn(async (_brand: string, conn: { password: string }) => {
        tried.push(conn.password);
        return { ok: false as const, error: 'PERMISSION_DENIED' as const };
      });
      const { call, deps, store } = setup({ readDeviceInfo });
      const read = () => call(BRIDGE_CHANNELS.deviceReadInfo, { ...ubnt, attemptSession: session });
      await call(BRIDGE_CHANNELS.credentialAddScan, scanOf('a', '0WW'));
      await read();
      tried.length = 0;
      // Dihapus lalu dipindai ulang: utama dan alternatifnya dicoba lagi.
      await call(BRIDGE_CHANNELS.credentialRemove, 1);
      await call(BRIDGE_CHANNELS.credentialAddScan, scanOf('a', '0WW'));
      await read();
      expect(tried).toEqual(['0WW', 'OWW']);
      expect(deps.multi.forgetCredentials).toHaveBeenCalledWith(
        expect.arrayContaining([{ username: 'a', password: '0WW' }]),
        undefined,
      );
      // Diubah ke pasangan yang pernah ditolak lalu diubah kembali.
      tried.length = 0;
      await call(BRIDGE_CHANNELS.credentialUpdate, { id: 2, username: 'a', password: 'QWW' });
      await call(BRIDGE_CHANNELS.credentialUpdate, { id: 2, username: 'a', password: '0WW' });
      await read();
      expect(tried).toEqual(['0WW']);
      expect(deps.multi.forgetCredentials).toHaveBeenLastCalledWith(
        expect.arrayContaining([{ username: 'a', password: '0WW' }]),
        2,
      );
      store.close();
    });

    test('tanpa bundel: hanya kolam yang dicoba; kolam kosong = galat kredensial tanpa memanggil perangkat', async () => {
      const readDeviceInfo = readAcceptingOnly('Benar123');
      const { call, store } = setup({ readDeviceInfo }, false);
      expect(await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt)).toEqual({
        ok: false,
        error: 'PERMISSION_DENIED',
      });
      expect(readDeviceInfo).not.toHaveBeenCalled();
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Benar123' });
      expect(await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt)).toMatchObject({ ok: true });
      expect(readDeviceInfo).toHaveBeenCalledTimes(1);
      store.close();
    });

    test('galat selain PERMISSION_DENIED (UNAVAILABLE) menghentikan percobaan', async () => {
      const readDeviceInfo = vi.fn(async () => ({
        ok: false as const,
        error: 'UNAVAILABLE' as const,
      }));
      const { call, store } = setup({ readDeviceInfo });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Benar123' });
      expect(await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt)).toEqual({
        ok: false,
        error: 'UNAVAILABLE',
      });
      expect(readDeviceInfo).toHaveBeenCalledTimes(1);
      store.close();
    });

    test('entri antrean kedaluwarsa (30 menit sejak dipakai) tidak dicoba', async () => {
      const readDeviceInfo = readAcceptingOnly('Benar123');
      const { call, clock, store } = setup({ readDeviceInfo });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Benar123' });
      clock.now += 30 * 60_000;
      expect(await call(BRIDGE_CHANNELS.deviceReadInfo, ubnt)).toEqual({
        ok: false,
        error: 'PERMISSION_DENIED',
      });
      expect(readDeviceInfo).toHaveBeenCalledTimes(1);
      expect(readDeviceInfo.mock.calls[0]?.[1].password).toBe('ubnt');
      expect(await call(BRIDGE_CHANNELS.credentialStatus)).toEqual({ count: 0 });
      store.close();
    });

    test('kredensial dari renderer (jembatan lama): satu percobaan persis, kolam diabaikan', async () => {
      const readDeviceInfo = readAcceptingOnly('Benar123');
      const { call, store } = setup({ readDeviceInfo });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Benar123' });
      const result = await call(BRIDGE_CHANNELS.deviceReadInfo, {
        ...ubnt,
        username: 'ubnt',
        password: 'salah',
      });
      expect(result).toEqual({ ok: false, error: 'PERMISSION_DENIED' });
      expect(readDeviceInfo).toHaveBeenCalledTimes(1);
      expect(readDeviceInfo.mock.calls[0]?.[1].password).toBe('salah');
      store.close();
    });

    test('readInfo menolak username tanpa password (dan sebaliknya)', async () => {
      const { deps, call, store } = setup();
      await expect(
        call(BRIDGE_CHANNELS.deviceReadInfo, { ...ubnt, username: 'ubnt' }),
      ).rejects.toThrow(/Argumen tidak valid/);
      await expect(
        call(BRIDGE_CHANNELS.deviceReadInfo, { ...ubnt, password: 'ubnt' }),
      ).rejects.toThrow(/Argumen tidak valid/);
      expect(deps.readDeviceInfo).not.toHaveBeenCalled();
      store.close();
    });

    const ubntInject = (patch: Record<string, unknown> = {}) => ({
      id: 'run-ubnt',
      brand: 'ubiquiti',
      firmwareCode: 'WA',
      target: { ip: '10.0.0.5' },
      ...patch,
    });
    /** `runInject` yang menolak login kecuali sandi tertentu; progres memuat sandi percobaan (harus disamarkan). */
    const injectAcceptingOnly = (good: string) =>
      vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        opts.onProgress?.({ stage: 'connecting', message: `login dengan ${opts.password}` });
        return opts.password === good
          ? { ok: true, reason: 'completed' }
          : { ok: false, reason: 'auth' };
      });

    test('injectRun tanpa kredensial: bawaan ditolak lalu antrean berhasil; sandi kandidat tak muncul di progres atau hasil', async () => {
      const runInject = injectAcceptingOnly('Benar12345');
      const { call, progress, pool, clock, store } = setup({ runInject });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Benar12345' });
      clock.now += 60_000;
      const result = await call(BRIDGE_CHANNELS.injectRun, ubntInject());
      expect(result).toMatchObject({ ok: true, stage: 'completed' });
      expect(runInject).toHaveBeenCalledTimes(2);
      expect(runInject.mock.calls.map(([opts]) => opts.password)).toEqual(['ubnt', 'Benar12345']);
      expect(pool.store.entries()[0]?.usedAt).toBe(clock.now);
      const text = JSON.stringify([result, progress]);
      expect(text).not.toContain('Benar12345');
      store.close();
    });

    test('injectRun: semua kandidat ditolak = pesan galat kredensial; kolam kosong dan bawaan salah juga', async () => {
      const runInject = injectAcceptingOnly('tidak-ada-yang-cocok');
      const { call, store } = setup({ runInject });
      const empty = (await call(BRIDGE_CHANNELS.injectRun, ubntInject())) as {
        ok: boolean;
        message: string;
      };
      expect(empty.ok).toBe(false);
      expect(isCredentialFailure(empty.message)).toBe(true);
      expect(runInject).toHaveBeenCalledTimes(1);
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'RahasiaX999' });
      const all = (await call(BRIDGE_CHANNELS.injectRun, ubntInject({ id: 'run-2' }))) as {
        ok: boolean;
        message: string;
      };
      expect(all.ok).toBe(false);
      expect(isCredentialFailure(all.message)).toBe(true);
      expect(JSON.stringify(all)).not.toContain('RahasiaX999');
      expect(runInject).toHaveBeenCalledTimes(3);
      store.close();
    });

    test('injectRun: kegagalan selain kredensial menghentikan percobaan; kredensial dari renderer = satu percobaan persis', async () => {
      const runInject = vi.fn(
        async (): Promise<InjectOutcome> => ({ ok: false, reason: 'timeout' }),
      );
      const { call, store } = setup({ runInject });
      await call(BRIDGE_CHANNELS.credentialAdd, { username: 'admin', password: 'Benar12345' });
      expect(await call(BRIDGE_CHANNELS.injectRun, ubntInject())).toMatchObject({ ok: false });
      expect(runInject).toHaveBeenCalledTimes(1);

      const authFails = injectAcceptingOnly('tidak-ada-yang-cocok');
      const second = setup({ runInject: authFails });
      await second.call(BRIDGE_CHANNELS.credentialAdd, {
        username: 'admin',
        password: 'Benar12345',
      });
      const explicit = (await second.call(
        BRIDGE_CHANNELS.injectRun,
        ubntInject({ target: { ip: '10.0.0.5', username: 'ubnt', password: 'salah-kirim' } }),
      )) as { ok: boolean; message: string };
      expect(explicit.ok).toBe(false);
      expect(authFails).toHaveBeenCalledTimes(1);
      expect(authFails.mock.calls[0]?.[0].password).toBe('salah-kirim');
      second.store.close();
      store.close();
    });

    test('injectRun menolak username tanpa password pada target', async () => {
      const { deps, call, store } = setup();
      await expect(
        call(BRIDGE_CHANNELS.injectRun, ubntInject({ target: { ip: '10.0.0.5', username: 'x' } })),
      ).rejects.toThrow(/Argumen tidak valid/);
      expect(deps.runInject).not.toHaveBeenCalled();
      store.close();
    });
  });

  describe('auth', () => {
    test('status, login, dan logout meneruskan ke layanan login; status tanpa token', async () => {
      const { deps, call, store } = setup();
      expect(await call(BRIDGE_CHANNELS.authStatus)).toEqual({
        signedIn: false,
        email: null,
        serverUrl: DEFAULT_SERVER_URL,
      });
      await call(BRIDGE_CHANNELS.authLogin);
      expect(deps.auth.start).toHaveBeenCalledOnce();
      await call(BRIDGE_CHANNELS.authLogout);
      expect(deps.auth.logout).toHaveBeenCalledOnce();
      store.close();
    });

    test('argumen apa pun pada kanal auth ditolak sebelum menyentuh layanan', async () => {
      const { deps, call, store } = setup();
      for (const channel of [
        BRIDGE_CHANNELS.authStatus,
        BRIDGE_CHANNELS.authLogin,
        BRIDGE_CHANNELS.authLogout,
      ]) {
        await expect(call(channel, 'https://jahat.example'), channel).rejects.toThrow(
          /Argumen tidak valid/,
        );
        await expect(
          call(channel, { serverUrl: 'https://jahat.example' }),
          channel,
        ).rejects.toThrow(/Argumen tidak valid/);
      }
      expect(deps.auth.start).not.toHaveBeenCalled();
      expect(deps.auth.logout).not.toHaveBeenCalled();
      store.close();
    });

    test('galat login ke renderer berpesan terkontrol (tanpa detail/token dari layanan)', async () => {
      const { call, store } = setup({
        auth: {
          status: () => ({ signedIn: false, email: null, serverUrl: DEFAULT_SERVER_URL }),
          start: async () => {
            throw new Error('rinci dengan TOKEN-RAHASIA');
          },
          logout: () => undefined,
          requestAccess: async () => 'sent' as const,
        },
      });
      const error = (await call(BRIDGE_CHANNELS.authLogin).catch((e: unknown) => e)) as Error;
      expect(error.message).toBe('Tidak dapat membuka peramban sistem untuk login');
      expect(error.message).not.toContain('TOKEN-RAHASIA');
      store.close();
    });

    test('pengirim tak dipercaya tidak dapat memicu login', async () => {
      const { deps, call, store } = setup({ isTrustedSender: () => false });
      await expect(call(BRIDGE_CHANNELS.authLogin)).rejects.toThrow(/tidak dipercaya/);
      expect(deps.auth.start).not.toHaveBeenCalled();
      store.close();
    });
  });

  describe('catalog', () => {
    test('get/status/refresh meneruskan ke proses utama; argumen apa pun ditolak; pengirim tak dipercaya ditolak', async () => {
      const { deps, call, store } = setup();
      expect(await call(BRIDGE_CHANNELS.catalogGet)).toBeNull();
      expect(await call(BRIDGE_CHANNELS.catalogStatus)).toEqual({
        state: 'idle',
        itemCount: 0,
        syncedAt: null,
        error: null,
      });
      expect(await call(BRIDGE_CHANNELS.catalogRefresh)).toMatchObject({
        state: 'ok',
        itemCount: 2,
      });
      expect(deps.catalog.refresh).toHaveBeenCalledOnce();
      // Tak ada kanal yang menerima argumen (mis. jalur berkas atau token dari renderer).
      for (const channel of [
        BRIDGE_CHANNELS.catalogGet,
        BRIDGE_CHANNELS.catalogStatus,
        BRIDGE_CHANNELS.catalogRefresh,
      ]) {
        await expect(call(channel, 'C:\rahasia')).rejects.toThrow(/Argumen tidak valid/);
      }
      expect(deps.catalog.refresh).toHaveBeenCalledOnce();
      store.close();
      const untrusted = setup({ isTrustedSender: () => false });
      await expect(untrusted.call(BRIDGE_CHANNELS.catalogRefresh)).rejects.toThrow(
        /tidak dipercaya/,
      );
      expect(untrusted.deps.catalog.refresh).not.toHaveBeenCalled();
      untrusted.store.close();
    });
  });

  describe('app (layar penahan, jembatan v10)', () => {
    test('version/update/openDownloads meneruskan ke dependensi', async () => {
      const { deps, call, store } = setup();
      expect(await call(BRIDGE_CHANNELS.appVersion)).toBe('1.2.3');
      expect(await call(BRIDGE_CHANNELS.appUpdate)).toEqual({
        status: 'restarting',
        message: 'Memasang pembaruan',
      });
      await call(BRIDGE_CHANNELS.appOpenDownloads);
      expect(await call(BRIDGE_CHANNELS.appCheck)).toEqual({
        status: 'up-to-date',
        message: 'Sudah terbaru',
      });
      expect(deps.app.update).toHaveBeenCalledOnce();
      expect(deps.app.openDownloads).toHaveBeenCalledOnce();
      store.close();
    });

    test('argumen apa pun ditolak (tak ada kanal yang menerima jalur atau alamat dari renderer)', async () => {
      const { deps, call, store } = setup();
      for (const channel of [
        BRIDGE_CHANNELS.appVersion,
        BRIDGE_CHANNELS.appUpdate,
        BRIDGE_CHANNELS.appOpenDownloads,
        BRIDGE_CHANNELS.appCheck,
      ]) {
        await expect(call(channel, 'https://jahat.example')).rejects.toThrow(/Argumen tidak valid/);
      }
      expect(deps.app.update).not.toHaveBeenCalled();
      expect(deps.app.openDownloads).not.toHaveBeenCalled();
      store.close();
    });

    test('openDownloads gagal: pesan terkontrol, isi galat asli tak sampai ke renderer', async () => {
      const { call, deps, store } = setup();
      vi.mocked(deps.app.openDownloads).mockRejectedValue(new Error('C:\rahasiajalur'));
      const error = await call(BRIDGE_CHANNELS.appOpenDownloads).catch((e: unknown) => e);
      expect(String((error as Error).message)).toContain('Tidak dapat membuka peramban sistem');
      expect(String((error as Error).message)).not.toContain('rahasia');
      store.close();
    });

    test('pengirim tak dipercaya ditolak di semua kanal app', async () => {
      const untrusted = setup({ isTrustedSender: () => false });
      for (const channel of [
        BRIDGE_CHANNELS.appVersion,
        BRIDGE_CHANNELS.appUpdate,
        BRIDGE_CHANNELS.appOpenDownloads,
        BRIDGE_CHANNELS.appCheck,
      ]) {
        await expect(untrusted.call(channel)).rejects.toThrow(/tidak dipercaya/);
      }
      expect(untrusted.deps.app.update).not.toHaveBeenCalled();
      untrusted.store.close();
    });
  });

  describe('app (unduh dan pasang, jembatan v30)', () => {
    test('meneruskan ke dependensi; argumen liar dan pengirim tak dipercaya ditolak', async () => {
      const { deps, call, store } = setup();
      await call(BRIDGE_CHANNELS.appDownload, '1.2.3');
      await call(BRIDGE_CHANNELS.appInstall);
      expect(await call(BRIDGE_CHANNELS.appState)).toEqual({ status: 'idle' });
      await call(BRIDGE_CHANNELS.appReportUnsaved, {
        unsaved: true,
        writing: false,
        dialog: false,
        autoInject: false,
      });
      expect(deps.app.download).toHaveBeenCalledWith('1.2.3');
      expect(deps.app.install).toHaveBeenCalledOnce();
      expect(deps.app.reportUnsaved).toHaveBeenCalledWith({
        unsaved: true,
        writing: false,
        dialog: false,
        autoInject: false,
      });
      await expect(call(BRIDGE_CHANNELS.appDownload, 'https://jahat.example')).rejects.toThrow(
        /Argumen tidak valid/,
      );
      await expect(call(BRIDGE_CHANNELS.appInstall, 1)).rejects.toThrow(/Argumen tidak valid/);
      await expect(call(BRIDGE_CHANNELS.appReportUnsaved, { unsaved: 1 })).rejects.toThrow(
        /Argumen tidak valid/,
      );
      store.close();
      const untrusted = setup({ isTrustedSender: () => false });
      await expect(untrusted.call(BRIDGE_CHANNELS.appInstall)).rejects.toThrow(/tidak dipercaya/);
      untrusted.store.close();
    });
  });

  describe('ui', () => {
    test('ui.reload meneruskan ke proses utama; argumen apa pun ditolak; pengirim tak dipercaya ditolak', async () => {
      const { deps, call, store } = setup();
      deps.ui.reload = vi.fn(async () => false);
      // `false` = ditunda; harus sampai ke tampilan.
      expect(await call(BRIDGE_CHANNELS.uiReload)).toBe(false);
      expect(deps.ui.reload).toHaveBeenCalledOnce();
      await expect(call(BRIDGE_CHANNELS.uiReload, 'jalur-apa-saja')).rejects.toThrow(
        /Argumen tidak valid/,
      );
      expect(deps.ui.reload).toHaveBeenCalledOnce();
      store.close();
      const untrusted = setup({ isTrustedSender: () => false });
      await expect(untrusted.call(BRIDGE_CHANNELS.uiReload)).rejects.toThrow(/tidak dipercaya/);
      expect(untrusted.deps.ui.reload).not.toHaveBeenCalled();
      untrusted.store.close();
    });

    test('registerIpc melaporkan inject berjalan lewat isInjecting (dipakai pengelola bundel UI)', async () => {
      let release: () => void = () => undefined;
      let started: () => void = () => undefined;
      const startedPromise = new Promise<void>((r) => {
        started = r;
      });
      const { ipc, call, store } = setup({
        runInject: vi.fn(
          () =>
            new Promise<InjectOutcome>((resolveOutcome) => {
              started();
              release = () => resolveOutcome({ ok: true, reason: 'completed' });
            }),
        ),
      });
      expect(ipc.isInjecting()).toBe(false);
      const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
      await startedPromise;
      expect(ipc.isInjecting()).toBe(true);
      release();
      await running;
      expect(ipc.isInjecting()).toBe(false);
      store.close();
    });

    test('onInjectStart dipanggil segera setelah inject ditandai berjalan, sebelum eksekutor dan progres pertama', async () => {
      const atStart: Array<{ running: boolean; executed: number; progress: number }> = [];
      let release: () => void = () => undefined;
      let ipcLocal: { isSingleInjecting(): boolean } | undefined;
      let state: { runInject: { mock: { calls: unknown[] } }; progress: unknown[] } | undefined;
      const onInjectStart = vi.fn(() => {
        // Saat ini tanda "sedang berjalan" sudah terpasang: penampil yang terbuka diblokir (open baru juga ditolak).
        atStart.push({
          running: ipcLocal?.isSingleInjecting() ?? false,
          executed: state?.runInject.mock.calls.length ?? -1,
          progress: state?.progress.length ?? -1,
        });
      });
      const { call, store, ipc, progress, deps } = setup({
        onInjectStart,
        runInject: vi.fn(
          () =>
            new Promise<InjectOutcome>((resolveOutcome) => {
              release = () => resolveOutcome({ ok: true, reason: 'completed' });
            }),
        ),
      });
      ipcLocal = ipc;
      state = {
        runInject: deps.runInject as unknown as { mock: { calls: unknown[] } },
        progress,
      };
      const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
      await vi.waitFor(() => expect(onInjectStart).toHaveBeenCalledTimes(1));
      expect(atStart).toEqual([{ running: true, executed: 0, progress: 0 }]);
      await vi.waitFor(() => expect(deps.runInject).toHaveBeenCalled());
      release();
      await running;
      store.close();
    });

    test('onInjectIdle dipanggil saat inject terakhir selesai (sukses maupun gagal), tidak sebelumnya', async () => {
      let release: () => void = () => undefined;
      let started: () => void = () => undefined;
      const startedPromise = new Promise<void>((r) => {
        started = r;
      });
      const onInjectIdle = vi.fn();
      const failing = vi.fn(async () => {
        throw new Error('putus');
      });
      const { call, store, deps } = setup({
        onInjectIdle,
        runInject: vi.fn(
          () =>
            new Promise<InjectOutcome>((resolveOutcome) => {
              started();
              release = () => resolveOutcome({ ok: true, reason: 'completed' });
            }),
        ),
      });
      const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
      await startedPromise;
      expect(onInjectIdle).not.toHaveBeenCalled();
      release();
      await running;
      expect(onInjectIdle).toHaveBeenCalledTimes(1);

      // Gagal juga melapor idle.
      (deps.runInject as unknown as { mockImplementation(f: unknown): void }).mockImplementation(
        failing,
      );
      await call(BRIDGE_CHANNELS.injectRun, injectReq({ id: 'lain' }));
      expect(onInjectIdle).toHaveBeenCalledTimes(2);
      store.close();
    });
  });

  describe('pending', () => {
    test('add, list, dan remove lewat IPC', async () => {
      const { call, store } = setup();
      const entry = {
        serial: ' ab12 ',
        brand: 'mikrotik',
        tipe: 'hAP',
        date: '2026-11-12',
        timestamp: '2026-11-12T08:00:00.000Z',
      };
      expect(await call(BRIDGE_CHANNELS.pendingAdd, entry)).toBe('success');
      expect(await call(BRIDGE_CHANNELS.pendingAdd, entry)).toBe('duplicated');
      expect(((await call(BRIDGE_CHANNELS.pendingList)) as unknown[]).length).toBe(1);
      await call(BRIDGE_CHANNELS.pendingRemove, 'AB12');
      expect(await call(BRIDGE_CHANNELS.pendingList)).toEqual([]);
      store.close();
    });
  });

  describe('draft', () => {
    test('save lalu load lewat IPC; save kosong menghapus draft', async () => {
      const { call, store } = setup();
      expect(await call(BRIDGE_CHANNELS.draftLoad)).toEqual([]);
      await call(BRIDGE_CHANNELS.draftSave, [{ serial: 'AB12' }, { serial: 'CD34' }]);
      expect(await call(BRIDGE_CHANNELS.draftLoad)).toEqual([
        { serial: 'AB12' },
        { serial: 'CD34' },
      ]);
      await call(BRIDGE_CHANNELS.draftSave, []);
      expect(await call(BRIDGE_CHANNELS.draftLoad)).toEqual([]);
      store.close();
    });
  });

  describe('draft: galat penyimpanan', () => {
    test('pesan berkas draft rusak diteruskan; galat lain menjadi pesan generik tanpa isi aslinya', async () => {
      const { call, deps, store } = setup();
      deps.draft = {
        load: () => {
          throw new Error('Draft tersimpan rusak: isinya tidak terbaca.');
        },
        save: () => {
          throw new Error('SQLITE_FULL: rahasia di C:\\Users\\x\\draft.db');
        },
        close: () => undefined,
      };
      await expect(call(BRIDGE_CHANNELS.draftLoad)).rejects.toThrow('Draft tersimpan rusak');
      const failure = call(BRIDGE_CHANNELS.draftSave, [{ serial: 'A' }]);
      await expect(failure).rejects.toThrow('Draft tidak dapat disimpan');
      await expect(failure).rejects.not.toThrow(/SQLITE_FULL|draft\.db/);
      store.close();
    });
  });

  describe('inject.run', () => {
    test('mengambil host key router, merencanakan inject, menjalankan eksekutor dengan cara inject merk dan menyamarkan kata sandi', async () => {
      let captured: InjectOptions | undefined;
      const runInject = vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        captured = opts;
        // Perangkat mengembalikan sandi dalam bentuk terescape dan dengan urutan ANSI di tengahnya.
        const escaped = secretForms('Pa$$w"rd?')[1] ?? 'Pa$$w"rd?';
        opts.onProgress({ stage: 'sending', message: `\u001b[31mkirim ${escaped}\u001b[0m` });
        opts.onProgress({ stage: 'running', message: 'Pa$$w\u001b[0m"rd? dan Srv#Pw!9' });
        opts.onProgress({ stage: 'completed', message: 'selesai\r\n' });
        return { ok: true, reason: 'completed' };
      });
      // Ubiquiti memakai {sshKey}; konek ke Target (connectVia).
      const { deps, call, progress, store } = setup({ runInject });
      const result = await call(
        BRIDGE_CHANNELS.injectRun,
        injectReq({
          brand: 'ubiquiti',
          firmwareCode: 'WA',
          target: { ip: '192.168.1.20', username: 'ubnt', password: 'Pa$$w"rd?' },
        }),
      );
      // Tahap `verifying` (butir 64): sukses skrip diikuti SATU baca-ulang info; mocknya di `setup()` selalu sukses.
      expect(result).toEqual({
        ok: true,
        stage: 'completed',
        message: 'Inject selesai',
        info: { model: 'm', serial: 's', country: 'c' },
      });
      expect(deps.readDeviceInfo).toHaveBeenCalledWith('ubiquiti', {
        host: '192.168.1.20',
        username: 'ubnt',
        password: 'Pa$$w"rd?',
      });
      expect(deps.fetchHostKey).toHaveBeenCalledWith({
        host: '192.168.88.2',
        username: 'admin',
        password: SERVER_PASSWORD,
        signal: expect.any(AbortSignal),
      });
      expect(captured?.driver).toBe('ubiquiti');
      expect(captured?.script).toContain('QUFBQUhPU1RLRVk='); // {sshKey} terisi dari host key
      expect(captured?.host).toBe('192.168.1.20');
      // plan.secrets (semua bentuk) + sandi mentah target dan server diteruskan ke eksekutor
      for (const form of secretForms('Pa$$w"rd?')) expect(captured?.secrets).toContain(form);
      expect(captured?.secrets).toContain(SERVER_PASSWORD);
      // Progres ke renderer: sending/running/completed dari eksekutor, lalu SATU event `verifying` (butir 70:
      // tanpa `knownInfo` di permintaan ini, jadi tanpa `info` — bacaan baru pasca-skrip hanya mengisi `info`
      // pada HASIL AKHIR, tidak pernah lagi diemit sebagai progres kedua). Tanpa ANSI/kontrol dan tanpa sandi
      // (mentah maupun terescape).
      expect(progress).toHaveLength(4);
      for (const event of progress) {
        expect(event.id).toBe('run-1');
        expect(hasControlChars(event.message)).toBe(false);
        expect(event.message).not.toContain('Pa$$w');
        expect(event.message).not.toContain('Srv#Pw!9');
      }
      expect(progress[1]?.message).toBe('**** dan ****');
      expect(progress[3]).toEqual({
        id: 'run-1',
        stage: 'verifying',
        message: 'Memverifikasi perangkat…',
      });
      store.close();
    });

    test('butir 70: knownInfo pra-skrip dari renderer diteruskan apa adanya ke tahap verifying, terlihat SEGERA pada progres (sebelum readDeviceInfo baru)', async () => {
      const runInject = vi.fn(
        async (): Promise<InjectOutcome> => ({ ok: true, reason: 'completed' }),
      );
      const { call, progress, store } = setup({ runInject });
      const result = await call(
        BRIDGE_CHANNELS.injectRun,
        injectReq({ knownInfo: { model: 'RB941', serial: 'LAMA1', country: 'indonesia' } }),
      );
      // `setup()` bawaan: `readDeviceInfo` sukses dengan info lain ('m'/'s'/'c') — hasil akhir memakai bacaan
      // baru itu (verifikasi tambahan), BUKAN `knownInfo` yang diemit lebih awal.
      expect(result).toMatchObject({ ok: true, info: { model: 'm', serial: 's', country: 'c' } });
      const verifying = progress.find((event) => event.stage === 'verifying');
      expect(verifying).toEqual({
        id: 'run-1',
        stage: 'verifying',
        message: 'Memverifikasi perangkat…',
        info: { model: 'RB941', serial: 'LAMA1', country: 'indonesia' },
      });
      store.close();
    });

    test('Mikrotik: tanpa {sshKey} host key tidak diambil; cara inject mikrotik; hasil gagal dipetakan tanpa sandi', async () => {
      const runInject = vi.fn(async (opts: InjectOptions): Promise<InjectOutcome> => {
        expect(opts.driver).toBe('mikrotik');
        return { ok: false, reason: 'auth' };
      });
      const { deps, call, store } = setup({ runInject });
      const result = (await call(BRIDGE_CHANNELS.injectRun, injectReq())) as {
        ok: boolean;
        stage: string;
        message: string;
      };
      expect(deps.fetchHostKey).not.toHaveBeenCalled();
      expect(result).toMatchObject({ ok: false, stage: 'failed' });
      expect(result.message).not.toContain('Pa$$w');
      store.close();
    });

    test('bundel belum ada, firmware tak dikenal, firmware tanpa skrip, dan host key gagal menjadi hasil failed tanpa sandi', async () => {
      const none = setup({}, false);
      expect(await none.call(BRIDGE_CHANNELS.injectRun, injectReq())).toMatchObject({
        ok: false,
        stage: 'failed',
        message: 'Belum ada bundel Country Lock. Hubungkan ke server untuk menyinkronkan.',
      });
      none.store.close();

      const unknown = setup();
      const r1 = (await unknown.call(
        BRIDGE_CHANNELS.injectRun,
        injectReq({ firmwareCode: 'TIDAK-ADA' }),
      )) as { ok: boolean; message: string };
      expect(r1.ok).toBe(false);
      expect(r1.message).toContain('TIDAK-ADA');
      expect(unknown.deps.runInject).not.toHaveBeenCalled();
      unknown.store.close();

      const noScript = setup();
      installBundle(noScript.clStore, {
        number: 5,
        firmwares: [
          { brandId: 'brand-mikrotik-test', code: 'KOSONG', label: 'Kosong', scriptPath: null },
        ],
      });
      const r3 = (await noScript.call(
        BRIDGE_CHANNELS.injectRun,
        injectReq({ firmwareCode: 'KOSONG' }),
      )) as { ok: boolean; message: string };
      expect(r3).toEqual({
        ok: false,
        stage: 'failed',
        message: 'Firmware ini belum punya skrip di bundel aktif.',
      });
      expect(noScript.deps.runInject).not.toHaveBeenCalled();
      noScript.store.close();

      const { HostKeyError } = await import('./ssh/host-key');
      const hk = setup({
        fetchHostKey: vi.fn(async () => {
          throw new HostKeyError('AUTH', 'Kredensial router ditolak');
        }),
      });
      const r2 = (await hk.call(
        BRIDGE_CHANNELS.injectRun,
        injectReq({ brand: 'ubiquiti', firmwareCode: 'WA' }),
      )) as { ok: boolean; message: string };
      expect(r2).toEqual({ ok: false, stage: 'failed', message: 'Kredensial router ditolak' });
      expect(hk.deps.runInject).not.toHaveBeenCalled();
      hk.store.close();
    });

    test('brandId diteruskan ke runner: id tak dikenal = gagal tanpa menyentuh eksekutor', async () => {
      const { call, deps, store } = setup();
      const result = (await call(
        BRIDGE_CHANNELS.injectRun,
        injectReq({ brandId: 'tidak-ada' }),
      )) as { ok: boolean; message: string };
      expect(result).toEqual({
        ok: false,
        stage: 'failed',
        message: 'Bundel aktif tidak memuat Merk ini',
      });
      expect(deps.runInject).not.toHaveBeenCalled();
      store.close();
    });

    test('galat tak terduga saat inject tidak membocorkan sandi', async () => {
      const { call, store } = setup({
        runInject: vi.fn(async () => {
          throw new Error('ssh gagal dengan Pa$$w"rd?');
        }),
      });
      const result = (await call(BRIDGE_CHANNELS.injectRun, injectReq())) as { message: string };
      expect(result.message).toBe('Terjadi galat saat menyiapkan inject');
      store.close();
    });

    test('cancelInjects membatalkan semua inject tunggal (pilihan "Hentikan")', async () => {
      let started: () => void = () => undefined;
      const startedPromise = new Promise<void>((r) => {
        started = r;
      });
      const aborted = vi.fn();
      const runInject = vi.fn(
        (opts: InjectOptions) =>
          new Promise<InjectOutcome>((resolveOutcome) => {
            started();
            opts.signal?.addEventListener('abort', () => {
              aborted();
              resolveOutcome({ ok: false, reason: 'cancelled' });
            });
          }),
      );
      const { call, store, ipc } = setup({ runInject });
      const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
      await startedPromise;
      ipc.cancelInjects();
      await running;
      expect(aborted).toHaveBeenCalledOnce();
      expect(ipc.isSingleInjecting()).toBe(false);
      store.close();
    });

    test('refuseInjects menolak inject baru tanpa menyentuh perangkat, lalu dapat dilepas', async () => {
      const runInject = vi.fn(async () => ({ ok: false as const, reason: 'cancelled' as const }));
      const { call, store, ipc } = setup({ runInject });
      ipc.refuseInjects(true);
      expect(await call(BRIDGE_CHANNELS.injectRun, injectReq())).toMatchObject({
        ok: false,
        held: true,
      });
      expect(runInject).not.toHaveBeenCalled();
      ipc.refuseInjects(false);
      await call(BRIDGE_CHANNELS.injectRun, injectReq());
      expect(runInject).toHaveBeenCalledOnce();
      store.close();
    });

    test('inject.cancel menghentikan inject yang sedang berjalan', async () => {
      let started: () => void = () => undefined;
      const startedPromise = new Promise<void>((r) => {
        started = r;
      });
      const runInject = vi.fn(
        (opts: InjectOptions) =>
          new Promise<InjectOutcome>((resolveOutcome) => {
            started();
            opts.signal?.addEventListener('abort', () =>
              resolveOutcome({ ok: false, reason: 'cancelled' }),
            );
          }),
      );
      const { call, store } = setup({ runInject });
      const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
      await startedPromise;
      // id yang sama tidak boleh berjalan ganda
      expect(await call(BRIDGE_CHANNELS.injectRun, injectReq())).toMatchObject({
        ok: false,
        stage: 'failed',
      });
      await call(BRIDGE_CHANNELS.injectCancel, 'run-1');
      expect(await running).toEqual({
        ok: false,
        stage: 'cancelled',
        message: 'Inject dibatalkan',
      });
      // batal id yang tak ada tidak melempar
      await expect(call(BRIDGE_CHANNELS.injectCancel, 'tidak-ada')).resolves.toBeUndefined();
      store.close();
    });
  });

  describe('multi', () => {
    const validStart = () => ({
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
    });

    test('argumen divalidasi sebelum sampai ke host (concurrency di luar 1..32, MAC ngawur, argumen berlebih)', async () => {
      const { call, multi, store } = setup();
      const bad: Array<[string, unknown[]]> = [
        [BRIDGE_CHANNELS.multiStart, [{ ...validStart(), concurrency: 99 }]],
        [BRIDGE_CHANNELS.multiStart, [{ ...validStart(), concurrency: 0 }]],
        [BRIDGE_CHANNELS.multiStart, [{ ...validStart(), excludeIp: 'bukan-ip' }]],
        [BRIDGE_CHANNELS.multiStart, [{ ...validStart(), extra: 1 }]],
        [BRIDGE_CHANNELS.multiSetConcurrency, [99]],
        [BRIDGE_CHANNELS.multiInjectDevice, ['bukan-mac']],
        [BRIDGE_CHANNELS.multiCancelDevice, ['58:D6:1F:0E:4E']],
        [BRIDGE_CHANNELS.multiOpenWeb, ['xyz']],
        [BRIDGE_CHANNELS.multiStop, ['berlebih']],
        [BRIDGE_CHANNELS.multiSetBlocked, [123]],
        [BRIDGE_CHANNELS.multiAckInjected, ['bukan-array']],
        [BRIDGE_CHANNELS.multiAddCredential, [{ username: 'a' }]],
      ];
      for (const [channel, args] of bad) {
        await expect(call(channel, ...args)).rejects.toThrow('Argumen tidak valid');
      }
      expect(multi.handle).not.toHaveBeenCalled();
      store.close();
    });

    test('argumen sah diteruskan ke host dengan nama kunci kanal dan MAC yang sudah dinormalisasi', async () => {
      const { call, multi, store } = setup();
      await call(BRIDGE_CHANNELS.multiInjectDevice, '58-d6-1f-0e-4e-fe');
      expect(multi.handle).toHaveBeenLastCalledWith('multiInjectDevice', ['58:D6:1F:0E:4E:FE']);
      await call(BRIDGE_CHANNELS.multiStart, validStart());
      expect(multi.handle).toHaveBeenLastCalledWith('multiStart', [validStart()]);
      await call(BRIDGE_CHANNELS.multiSetBlocked, null);
      expect(multi.handle).toHaveBeenLastCalledWith('multiSetBlocked', [null]);
      store.close();
    });

    test('multiStart ditolak di proses utama bila jaringan menahan, dengan alasan yang sama seperti injectRun', async () => {
      const { call, multi, network, store } = setup();
      network.heldReason.mockReturnValue('Kabel Ethernet tidak tersambung');
      await expect(call(BRIDGE_CHANNELS.multiStart, validStart())).rejects.toThrow(
        'Kabel Ethernet tidak tersambung',
      );
      await expect(call(BRIDGE_CHANNELS.multiStart, validStart())).rejects.toBeInstanceOf(IpcError);
      expect(multi.handle).not.toHaveBeenCalled();
      // Kanal Multi lain (Hentikan, Scan, ...) tidak ikut ditolak.
      await call(BRIDGE_CHANNELS.multiStop);
      expect(multi.handle).toHaveBeenLastCalledWith('multiStop', []);
      network.heldReason.mockReturnValue(null);
      await call(BRIDGE_CHANNELS.multiStart, validStart());
      expect(multi.handle).toHaveBeenLastCalledWith('multiStart', [validStart()]);
      store.close();
    });

    test('hanya IpcError dari host yang diteruskan; galat lain menjadi pesan generik tanpa sandi', async () => {
      const { call, multi, store } = setup();
      multi.handle.mockRejectedValueOnce(new IpcError('Hentikan inject tunggal dulu'));
      await expect(call(BRIDGE_CHANNELS.multiStart, validStart())).rejects.toThrow(
        'Hentikan inject tunggal dulu',
      );
      multi.handle.mockRejectedValueOnce(new Error('ssh gagal dengan Pa$$w"rd?'));
      await expect(call(BRIDGE_CHANNELS.multiStart, validStart())).rejects.toThrow(
        'Terjadi galat pada proses utama',
      );
      store.close();
    });

    test('injectRun ditolak saat Multi sedang inject, dengan pesan jelas dan tanpa menyentuh eksekutor', async () => {
      const { call, multi, deps, store } = setup();
      multi.isRunning.mockReturnValue(true);
      multi.isInjecting.mockReturnValue(true);
      expect(await call(BRIDGE_CHANNELS.injectRun, injectReq())).toEqual({
        ok: false,
        stage: 'failed',
        message: 'Hentikan Multi dulu',
      });
      expect(deps.runInject).not.toHaveBeenCalled();
      multi.isRunning.mockReturnValue(false);
      multi.isInjecting.mockReturnValue(false);
      const ok = (await call(BRIDGE_CHANNELS.injectRun, injectReq())) as { message: string };
      expect(ok.message).not.toBe('Hentikan Multi dulu');
      store.close();
    });

    test('Multi sudah dihentikan tetapi sesinya belum tertutup: injectRun meminta menunggu, bukan menghentikan', async () => {
      const { call, multi, deps, store } = setup();
      multi.isInjecting.mockReturnValue(true);
      expect(await call(BRIDGE_CHANNELS.injectRun, injectReq())).toEqual({
        ok: false,
        stage: 'failed',
        message: 'Sesi inject Multi masih ditutup. Tunggu sebentar lalu coba lagi.',
      });
      expect(deps.runInject).not.toHaveBeenCalled();
      store.close();
    });

    test('isInjecting menggabungkan inject tunggal dan Multi; isMultiBusy hanya Multi', async () => {
      const { ipc, multi, call, deps, store } = setup();
      expect(ipc.isInjecting()).toBe(false);
      multi.isInjecting.mockReturnValue(true);
      expect(ipc.isInjecting()).toBe(true);
      expect(ipc.isMultiBusy()).toBe(true);
      expect(ipc.isSingleInjecting()).toBe(false);
      multi.isInjecting.mockReturnValue(false);

      let release: () => void = () => undefined;
      let started: () => void = () => undefined;
      const startedPromise = new Promise<void>((resolveStarted) => {
        started = resolveStarted;
      });
      vi.mocked(deps.runInject).mockImplementationOnce(
        () =>
          new Promise<InjectOutcome>((resolveRun) => {
            release = () => resolveRun({ ok: true, reason: 'completed' });
            started();
          }),
      );
      const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
      await startedPromise;
      expect(ipc.isSingleInjecting()).toBe(true);
      expect(ipc.isInjecting()).toBe(true);
      expect(ipc.isMultiBusy()).toBe(false);
      release();
      await running;
      expect(ipc.isInjecting()).toBe(false);
      store.close();
    });
  });
});

describe('kanal router (jembatan v15)', () => {
  test('status dan check (tanpa niat manual) diteruskan ke layanan dan hanya mengembalikan RouterStatus tanpa sandi', async () => {
    const { call, router, store } = setup();
    const status = await call(BRIDGE_CHANNELS.routerStatus);
    expect(router.status).toHaveBeenCalledOnce();
    const checked = await call(BRIDGE_CHANNELS.routerCheck);
    expect(router.check).toHaveBeenCalledOnce();
    // S-1/I-2 (re-review putaran 2, MEMBALIK perilaku putaran 1): SEBELUMNYA setiap panggilan kanal ini
    // meneruskan `bypassBackoff: true` tanpa syarat -- kanal ini JUGA dipicu pemasangan halaman dan fokus
    // jendela (`use-router.ts`), bukan hanya tombol "Periksa lagi", sehingga backoff 5 menit efektif tak
    // pernah berlaku. Kini: argumen hilang/`undefined` (seperti di sini) = TANPA niat manual = TANPA bypass.
    expect(router.check).toHaveBeenCalledWith({ bypassBackoff: false });
    for (const result of [status, checked]) {
      expect(Object.keys(result as object).sort()).toEqual([
        'busy',
        'checkedAt',
        'found',
        'paused',
        'router',
        'verdict',
      ]);
      expect(JSON.stringify(result)).not.toMatch(/password|sandi|authorization/i);
    }
    store.close();
  });

  test('S-1/I-2 (re-review putaran 2): check({manual:true}) -- SATU-SATUNYA jalur yang meneruskan bypassBackoff', async () => {
    const { call, router, store } = setup();
    await call(BRIDGE_CHANNELS.routerCheck, { manual: true });
    expect(router.check).toHaveBeenCalledWith({ bypassBackoff: true });
    store.close();
  });

  test('S-1/I-2 (re-review putaran 2): manual: false, hilang, atau undefined semuanya TANPA bypass', async () => {
    const { call, router, store } = setup();
    await call(BRIDGE_CHANNELS.routerCheck, { manual: false });
    await call(BRIDGE_CHANNELS.routerCheck, undefined);
    await call(BRIDGE_CHANNELS.routerCheck);
    for (const invocation of router.check.mock.calls) {
      expect(invocation[0]).toEqual({ bypassBackoff: false });
    }
    store.close();
  });

  test('argumen berlebih atau salah bentuk ditolak sebelum menyentuh layanan', async () => {
    const { call, router, store } = setup();
    await expect(call(BRIDGE_CHANNELS.routerStatus, 'x')).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.routerCheck, { password: 'x' })).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.routerCheck, { manual: true, extra: 1 })).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.routerCheck, { manual: 'ya' })).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.routerCheck, { manual: true }, 'x')).rejects.toThrow();
    expect(router.status).not.toHaveBeenCalled();
    expect(router.check).not.toHaveBeenCalled();
    store.close();
  });
});

describe('I-1 (re-review putaran 2): acquireRouterWrite()/releaseRouterWrite() -- mutual exclusion dua arah', () => {
  test('klaim kedua gagal selagi dipegang; lepas membuatnya tersedia lagi', () => {
    const { ipc, store } = setup();
    expect(ipc.acquireRouterWrite()).toBe(true);
    expect(ipc.isRouterApplying()).toBe(true);
    expect(ipc.acquireRouterWrite()).toBe(false); // sudah dipegang
    expect(ipc.isRouterApplying()).toBe(true); // TETAP true -- klaim kedua yang gagal tidak mengubah apa pun
    ipc.releaseRouterWrite();
    expect(ipc.isRouterApplying()).toBe(false);
    expect(ipc.acquireRouterWrite()).toBe(true); // tersedia lagi
    ipc.releaseRouterWrite();
    store.close();
  });

  test('klaim dari LUAR (simulasi silent-write C1 di router/service.ts) membuat isRouterApplying() true dan menolak jalur manual sampai dilepas', async () => {
    const { call, ipc, store } = setup();
    // `IpcHandle.acquireRouterWrite()`/`releaseRouterWrite()` dipanggil DI SINI langsung, memainkan peran
    // `RouterServiceDeps.acquireRouterWrite`/`releaseRouterWrite` nyata (disuntik `index.ts`, membungkus
    // method YANG SAMA ini) -- membuktikan `routerSyncBusy()`/`isRouterApplying()` di `ipc.ts` benar-benar
    // melihat klaim jalur LAIN terpegang, bukan hanya klaim dari dalam `registerIpc` sendiri.
    expect(ipc.acquireRouterWrite()).toBe(true);
    expect(ipc.isRouterApplying()).toBe(true);
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, [])).rejects.toThrow();

    ipc.releaseRouterWrite();
    expect(ipc.isRouterApplying()).toBe(false);
    // Tak lagi ditolak karena SIBUK (ditolak sebelumnya murni karena `routerApplyInFlight`, lihat dua baris di
    // atas): setelah dilepas, `routerSyncReadDiff` berjalan sampai ke `deps.routerSync.readAndDiff` (bawaan
    // tes ini `ok:false` -- respons NORMAL, bukan galat ditolak karena sibuk).
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).resolves.toEqual({
      ok: false,
      outcome: 'unavailable',
    });
    store.close();
  });
});

describe('canWriteRouter() (jembatan v19, gerbang sibuk gabungan rotasi interface)', () => {
  test('menolak saat inject berjalan, tanpa mengklaim mutex tulis router', () => {
    const { multi, ipc, store } = setup();
    multi.isInjecting.mockReturnValue(true);
    expect(ipc.canWriteRouter()).toBe(false);
    // TIDAK terklaim oleh canWriteRouter -- ditolak SEBELUM mencoba klaim, jadi acquireRouterWrite berikutnya
    // (simulasi jalur lain) masih berhasil.
    expect(ipc.acquireRouterWrite()).toBe(true);
    store.close();
  });

  test('menolak saat mutex tulis router sudah dipegang jalur lain', () => {
    const { ipc, store } = setup();
    ipc.acquireRouterWrite(); // simulasikan routerSync manual sedang berjalan
    expect(ipc.canWriteRouter()).toBe(false);
    store.close();
  });

  test('menerima saat semua kosong, lalu mengklaim (acquireRouterWrite berikutnya gagal)', () => {
    const { ipc, store } = setup();
    expect(ipc.canWriteRouter()).toBe(true);
    expect(ipc.acquireRouterWrite()).toBe(false); // sudah terklaim oleh canWriteRouter di atas
    store.close();
  });

  test('penolakan TIDAK memicu onRouterApplyIdle (beda dari klaim-lalu-lepas)', () => {
    const onRouterApplyIdle = vi.fn();
    const { multi, ipc, store } = setup({ onRouterApplyIdle });
    multi.isInjecting.mockReturnValue(true);
    ipc.canWriteRouter();
    expect(onRouterApplyIdle).not.toHaveBeenCalled();
    store.close();
  });
});

describe('kanal routerSync (jembatan v18, terapkan selisih router jump)', () => {
  // Satu bridge "missing" -- cukup untuk `buildApplyPlan` menghasilkan tepat satu langkah `add`, tanpa menyentuh
  // sub-operasi pool/NAT yang lebih rumit (sudah diuji tersendiri di `countrylock/src/router/apply-plan.test.ts`).
  const diffFixture = (): RouterDiff => ({
    bridges: [
      {
        kind: 'missing',
        key: 'BridgeAll',
        desired: { name: 'BridgeAll', disabled: false },
        actual: null,
      },
    ],
    addresses: [],
    dhcpServers: [],
    dhcpNetworks: [],
    nat: [],
    orphanPools: [],
    clean: false,
  });
  const inventoryFixture = (): RouterInventory => ({
    bridges: [],
    addresses: [],
    pools: [],
    dhcpServers: [],
    dhcpNetworks: [],
    nat: [],
  });

  // `overrides.routerSync` di `setup()` MENGGANTI seluruh objek (gabungan dangkal di tingkat `IpcDeps`), bukan
  // menggabungkan field; pabrik ini selalu memberi kelima field agar bawaan yang tak disentuh tes (`userDataDir`,
  // `emitProgress`, dst.) tak hilang menjadi `undefined`.
  const fakeRouterSync = (patch: Partial<IpcDeps['routerSync']> = {}): IpcDeps['routerSync'] => ({
    readAndDiff: vi.fn(async (_options: unknown) => ({
      ok: false as const,
      outcome: 'unavailable' as const,
    })),
    syncFiles: vi.fn(async (_options: unknown) => ({ ok: true as const, sent: 0, removed: 0 })),
    applyPlan: vi.fn(async () => ({ completed: [], failedAt: null, remaining: [] })),
    writeBackup: vi.fn(async (_input: unknown) => ({ path: 'router-backups/fake/at.json' })),
    // Langkah 4 (G1): bawaan "tak ada bridge aktif" dan "penanda sukses" -- tes yang menguji mode-detection/
    // penanda menimpa lewat `patch`.
    readBridgePortBridges: vi.fn(async (_options: unknown) => ({ ok: true as const, bridges: [] })),
    writeMarker: vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => ({
      ok: true as const,
    })),
    userDataDir: 'router-backups-root',
    emitProgress: vi.fn(),
    ...patch,
  });

  test('readDiff tanpa bundel: unavailable, tanpa memanggil readAndDiff', async () => {
    const routerSync = fakeRouterSync();
    const { call, store } = setup({ routerSync }, false);
    const result = await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    expect(result).toEqual({ ok: false, outcome: 'unavailable' });
    expect(routerSync.readAndDiff).not.toHaveBeenCalled();
    store.close();
  });

  test('readDiff: diteruskan ke deps.routerSync.readAndDiff dengan opsi dari bundel aktif; blockedBySelfConnection dihitung', async () => {
    const routerSync = fakeRouterSync({
      readAndDiff: vi.fn(async (_options: unknown) => ({
        ok: true as const,
        diff: diffFixture(),
        files: { send: [], remove: [], clean: true },
        inventory: inventoryFixture(),
      })),
    });
    const { call, store } = setup({ routerSync });
    const result = await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    expect(routerSync.readAndDiff).toHaveBeenCalledOnce();
    const options = vi.mocked(routerSync.readAndDiff).mock.calls[0]?.[0];
    expect(options).toMatchObject({
      host: '192.168.88.2',
      username: 'admin',
      password: SERVER_PASSWORD,
    });
    expect(result).toMatchObject({
      ok: true,
      diff: diffFixture(),
      actual: inventoryFixture(),
      blockedBySelfConnection: [],
    });
    store.close();
  });

  test('backupAndApply tanpa readDiff sebelumnya ditolak', async () => {
    const { call, store, deps } = setup();
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, [])).rejects.toThrow();
    expect(deps.routerSync.writeBackup).not.toHaveBeenCalled();
    store.close();
  });

  test('backupAndApply: mencadangkan lalu menerapkan rencana yang cocok dengan readDiff terakhir, meneruskan progres', async () => {
    const applyPlan = vi.fn(
      async (
        _options: unknown,
        plan: ApplyStep[],
        onProgress: (done: ApplyStep[], remaining: ApplyStep[]) => void,
      ) => {
        // `plan` punya tepat satu langkah (lihat `diffFixture`); `.slice` menghindari `ApplyStep | undefined`
        // dari `noUncheckedIndexedAccess` tanpa pernyataan non-null.
        onProgress(plan.slice(0, 1), []);
        return { completed: plan, failedAt: null, remaining: [] };
      },
    );
    const routerSync = fakeRouterSync({
      readAndDiff: vi.fn(async (_options: unknown) => ({
        ok: true as const,
        diff: diffFixture(),
        files: { send: [], remove: [], clean: true },
        inventory: inventoryFixture(),
      })),
      applyPlan,
      writeBackup: vi.fn(async (_input: unknown) => ({ path: 'router-backups/x/at.json' })),
    });
    const { call, store } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    expect(routerSync.writeBackup).toHaveBeenCalledOnce();
    const backupInput = vi.mocked(routerSync.writeBackup).mock.calls[0]?.[0];
    expect(backupInput).toMatchObject({ actual: inventoryFixture(), diff: diffFixture() });
    expect(applyPlan).toHaveBeenCalledOnce();
    const [applyOptions, appliedPlan] = applyPlan.mock.calls[0] ?? [];
    expect(applyOptions).toMatchObject({
      host: '192.168.88.2',
      username: 'admin',
      password: SERVER_PASSWORD,
    });
    expect(appliedPlan).toEqual(steps);
    expect(result).toEqual({
      completed: steps,
      failedAt: null,
      remaining: [],
      backupPath: 'router-backups/x/at.json',
    });
    expect(routerSync.emitProgress).toHaveBeenCalledWith([steps[0]], []);
    store.close();
  });

  test('backupAndApply menerima langkah `update` (membawa `actualId`+`expectedActual`, urutan field objek literal berbeda dari langkah `add` biasa)', async () => {
    // Beda dari `diffFixture()` (satu bridge "missing" -> langkah `add` tanpa `actualId`/`expectedActual`): di
    // sini bridge sudah ADA tapi `disabled` berbeda ("differs") -> `buildApplyPlan` menghasilkan langkah `update`
    // yang membawa field tambahan itu. Membuktikan perbandingan rencana (G5/K5c) tidak bergantung diam-diam pada
    // urutan properti objek literal `ApplyStep` -- lihat komentar di `ipc.ts` tentang menyamakan lewat
    // `RouterSyncPlanSchema.parse` sebelum `JSON.stringify`.
    const updateDiff = (): RouterDiff => ({
      bridges: [
        {
          kind: 'differs',
          key: 'BridgeAll',
          desired: { name: 'BridgeAll', disabled: false },
          actual: { name: 'BridgeAll', disabled: true },
          actualId: '*1',
        },
      ],
      addresses: [],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [],
      orphanPools: [],
      clean: false,
    });
    const updateInventory = (): RouterInventory => ({
      bridges: [{ id: '*1', name: 'BridgeAll', disabled: true }],
      addresses: [],
      pools: [],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [],
    });
    const writeBackup = vi.fn(async (_input: unknown) => ({ path: 'router-backups/x/at.json' }));
    const applyPlan = vi.fn(async (_options: unknown, plan: ApplyStep[]) => ({
      completed: plan,
      failedAt: null,
      remaining: [],
    }));
    const routerSync = fakeRouterSync({
      readAndDiff: vi.fn(async (_options: unknown) => ({
        ok: true as const,
        diff: updateDiff(),
        files: { send: [], remove: [], clean: true },
        inventory: updateInventory(),
      })),
      applyPlan,
      writeBackup,
    });
    const { call, store } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(updateDiff(), updateInventory(), '192.168.88.2').steps;
    expect(steps).toEqual([expect.objectContaining({ op: 'update', actualId: '*1' })]);
    const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    expect(result).toMatchObject({ completed: steps, failedAt: null, remaining: [] });
    expect(applyPlan).toHaveBeenCalledOnce();
    store.close();
  });

  test('backupAndApply menolak rencana yang tak cocok dengan selisih yang ditinjau (K5c/keutuhan rencana)', async () => {
    const routerSync = fakeRouterSync({
      readAndDiff: vi.fn(async (_options: unknown) => ({
        ok: true as const,
        diff: diffFixture(),
        files: { send: [], remove: [], clean: true },
        inventory: inventoryFixture(),
      })),
    });
    const { call, store } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const karangan = [
      {
        op: 'add',
        type: 'bridge',
        key: 'TidakAda',
        payload: { name: 'TidakAda', disabled: 'false' },
      },
    ];
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, karangan)).rejects.toThrow();
    expect(routerSync.writeBackup).not.toHaveBeenCalled();
    store.close();
  });

  test('backupAndApply ditolak bila bundel aktif sudah berganti sejak readDiff', async () => {
    const routerSync = fakeRouterSync({
      readAndDiff: vi.fn(async (_options: unknown) => ({
        ok: true as const,
        diff: diffFixture(),
        files: { send: [], remove: [], clean: true },
        inventory: inventoryFixture(),
      })),
    });
    const { call, store, clStore } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    makeBundle(clStore, { number: 2 });
    activateBundle(clStore, 2);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow();
    expect(routerSync.writeBackup).not.toHaveBeenCalled();
    store.close();
  });

  test('cache readDiff dibuang begitu dipakai (backupAndApply kedua berturut-turut ditolak)', async () => {
    const routerSync = fakeRouterSync({
      readAndDiff: vi.fn(async (_options: unknown) => ({
        ok: true as const,
        diff: diffFixture(),
        files: { send: [], remove: [], clean: true },
        inventory: inventoryFixture(),
      })),
    });
    const { call, store } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow();
    store.close();
  });

  // Langkah 4 (G1/N1), penanda `qc-state`: `writeMarker` HANYA dipanggil setelah penerapan sukses TOTAL --
  // `failedAt === null` (BUKAN `remaining.length === 0`, lihat tes "langkah TERAKHIR gagal" di bawah) DAN tanpa
  // langkah yang diblokir self-connection (K5c langkah 3).
  describe('backupAndApply: berkas /temp (jembatan v22)', () => {
    const PLAN: RouterFilePlan = {
      send: [{ path: 'a.bin', sha256: 'a'.repeat(64), size: 1, replaces: null }],
      remove: ['lama.bin'],
      clean: false,
    };
    const start = async (patch: Partial<IpcDeps['routerSync']> = {}) => {
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: { ...diffFixture(), bridges: [], clean: true },
          files: PLAN,
          inventory: inventoryFixture(),
        })),
        ...patch,
      });
      const t = setup({ routerSync });
      await t.call(BRIDGE_CHANNELS.routerSyncReadDiff);
      return { ...t, routerSync };
    };

    test('hanya berkas yang berbeda: dikirim sebelum konfigurasi, lalu penanda ditulis', async () => {
      const { call, store, routerSync } = await start();
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, [], PLAN);
      expect(result).toMatchObject({ files: { ok: true }, failedAt: null });
      expect(vi.mocked(routerSync.syncFiles).mock.calls[0]?.[0]).toMatchObject({ approved: PLAN });
      expect(vi.mocked(routerSync.syncFiles).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(routerSync.applyPlan).mock.invocationCallOrder[0] ?? 0,
      );
      expect(routerSync.writeMarker).toHaveBeenCalledOnce();
      store.close();
    });

    test('kiriman gagal: konfigurasi tidak diterapkan dan penanda tidak ditulis', async () => {
      const { call, store, routerSync } = await start({
        syncFiles: vi.fn(async (_options: unknown) => ({
          ok: false as const,
          sent: 0,
          removed: 0,
          reason: 'transfer' as const,
          path: 'a.bin',
        })),
      });
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, [], PLAN);
      expect(result).toMatchObject({ files: { ok: false, reason: 'transfer' } });
      expect(routerSync.applyPlan).not.toHaveBeenCalled();
      expect(routerSync.writeMarker).not.toHaveBeenCalled();
      store.close();
    });

    test('tanpa persetujuan berkas (UI lama): berkas tak dikirim dan penanda tidak ditulis', async () => {
      const { call, store, routerSync } = await start();
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, []);
      expect(result).toMatchObject({ files: { ok: false, reason: 'drift' } });
      expect(routerSync.syncFiles).not.toHaveBeenCalled();
      expect(routerSync.applyPlan).toHaveBeenCalledOnce();
      expect(routerSync.writeMarker).not.toHaveBeenCalled();
      store.close();
    });

    test('rencana berkas yang diubah renderer ditolak sebelum apa pun ditulis', async () => {
      const { call, store, routerSync } = await start();
      await expect(
        call(BRIDGE_CHANNELS.routerSyncBackupAndApply, [], { ...PLAN, remove: ['lain.bin'] }),
      ).rejects.toThrow('tidak cocok');
      expect(routerSync.writeBackup).not.toHaveBeenCalled();
      expect(routerSync.syncFiles).not.toHaveBeenCalled();
      store.close();
    });
  });

  describe('backupAndApply: penanda qc-state (langkah 4, G1/N1)', () => {
    // Satu bridge menampung alamat koneksi aplikasi sendiri (`192.168.88.2`, host bawaan `defaultSettings().router.ip`)
    // -- `buildApplyPlan` MEMBLOKIR address itu sendiri (K5c), menyisakan rencana KOSONG (steps: []) walau diff
    // tidak "clean". Sukses TOTAL atas rencana kosong BUKAN sukses sinkron SEUTUHNYA -- penanda tak boleh mengaku
    // in-sync.
    const selfConnectionDiff = (): RouterDiff => ({
      bridges: [],
      addresses: [
        {
          kind: 'extra-discard',
          key: '192.168.88.2/24@BridgeAll',
          desired: null,
          actual: { address: '192.168.88.2/24', bridge: 'BridgeAll', disabled: false },
          actualId: '*9',
        },
      ],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [],
      orphanPools: [],
      clean: false,
    });
    const selfConnectionInventory = (): RouterInventory => ({
      bridges: [],
      addresses: [
        {
          id: '*9',
          address: '192.168.88.2/24',
          bridge: 'BridgeAll',
          disabled: false,
          dynamic: false,
        },
      ],
      pools: [],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [],
    });

    test('sukses total: readBridgePortBridges lalu writeMarker dipanggil tepat sekali, argumen sesuai cache/mode', async () => {
      const applyPlan = vi.fn(
        async (
          _options: unknown,
          plan: ApplyStep[],
          onProgress: (done: ApplyStep[], remaining: ApplyStep[]) => void,
        ) => {
          onProgress(plan.slice(0, 1), []);
          return { completed: plan, failedAt: null, remaining: [] };
        },
      );
      const readBridgePortBridges = vi.fn(async (_options: unknown) => ({
        ok: true as const,
        // "BridgeAll" cocok dengan `modes.single.interfaceBridge` KEDUA profil bawaan (`defaultSettings()`) --
        // profil mikrotik (pertama di larik) menang, mode "single".
        bridges: ['BridgeAll'],
      }));
      const writeMarker = vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => ({
        ok: true as const,
      }));
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: diffFixture(),
          files: { send: [], remove: [], clean: true },
          inventory: inventoryFixture(),
        })),
        applyPlan,
        readBridgePortBridges,
        writeMarker,
      });
      const { call, store, clBundles } = setup({ routerSync });
      await call(BRIDGE_CHANNELS.routerSyncReadDiff);
      const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
      expect(result).toMatchObject({ completed: steps, failedAt: null, remaining: [] });

      expect(readBridgePortBridges).toHaveBeenCalledOnce();
      const bridgeOptions = readBridgePortBridges.mock.calls[0]?.[0];
      expect(bridgeOptions).toMatchObject({
        host: '192.168.88.2',
        username: 'admin',
        password: SERVER_PASSWORD,
      });

      expect(writeMarker).toHaveBeenCalledOnce();
      const [markerOptions, marker, nowFn] = writeMarker.mock.calls[0] ?? [];
      expect(markerOptions).toMatchObject({
        host: '192.168.88.2',
        username: 'admin',
        password: SERVER_PASSWORD,
      });
      expect(marker).toMatchObject({ bundle: 1, mode: 'single' });
      const markerRecord = marker as Record<string, unknown> | undefined;
      // Minor #4 (perbaikan final putaran whole-branch, review akhir): bandingkan NILAI, bukan hanya tipe --
      // sebelumnya `expect(typeof routerHash).toBe('string')` lolos walau nilainya sembarang string, tak
      // benar-benar membuktikan `routerHash` penanda SAMA dengan hash bundel yang sedang aktif.
      expect(markerRecord?.routerHash).toBe(clBundles.peek()?.manifest.routerHash);
      const nowFunction = nowFn as (() => string) | undefined;
      expect(typeof nowFunction).toBe('function');
      expect(typeof nowFunction?.()).toBe('string');
      store.close();
    });

    test('readBridgePortBridges tak menemukan bridge yang cocok -> writeMarker tetap dipanggil dengan mode kosong', async () => {
      const applyPlan = vi.fn(async (_options: unknown, plan: ApplyStep[]) => ({
        completed: plan,
        failedAt: null,
        remaining: [],
      }));
      const writeMarker = vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => ({
        ok: true as const,
      }));
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: diffFixture(),
          files: { send: [], remove: [], clean: true },
          inventory: inventoryFixture(),
        })),
        applyPlan,
        readBridgePortBridges: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          bridges: ['bridge-tak-dikenal'],
        })),
        writeMarker,
      });
      const { call, store } = setup({ routerSync });
      await call(BRIDGE_CHANNELS.routerSyncReadDiff);
      const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
      await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
      expect(writeMarker).toHaveBeenCalledOnce();
      const marker = writeMarker.mock.calls[0]?.[1];
      expect(marker).toMatchObject({ mode: '' });
      store.close();
    });

    test('readBridgePortBridges gagal (router tak terjangkau) -> writeMarker TETAP dipanggil dengan mode kosong, respons apply tak terpengaruh', async () => {
      const applyPlan = vi.fn(async (_options: unknown, plan: ApplyStep[]) => ({
        completed: plan,
        failedAt: null,
        remaining: [],
      }));
      const writeMarker = vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => ({
        ok: true as const,
      }));
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: diffFixture(),
          files: { send: [], remove: [], clean: true },
          inventory: inventoryFixture(),
        })),
        applyPlan,
        readBridgePortBridges: vi.fn(async (_options: unknown) => ({
          ok: false as const,
          outcome: 'unreachable' as const,
        })),
        writeMarker,
      });
      const { call, store } = setup({ routerSync });
      await call(BRIDGE_CHANNELS.routerSyncReadDiff);
      const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
      expect(result).toMatchObject({ completed: steps, failedAt: null, remaining: [] });
      expect(writeMarker).toHaveBeenCalledOnce();
      const marker = writeMarker.mock.calls[0]?.[1];
      expect(marker).toMatchObject({ mode: '' });
      store.close();
    });

    test('writeMarker gagal (ok:false) -> respons apply ke renderer TAK TERPENGARUH (penanda hanya pencatatan tambahan)', async () => {
      const applyPlan = vi.fn(async (_options: unknown, plan: ApplyStep[]) => ({
        completed: plan,
        failedAt: null,
        remaining: [],
      }));
      const writeMarker = vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => ({
        ok: false as const,
        outcome: 'unavailable' as const,
      }));
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: diffFixture(),
          files: { send: [], remove: [], clean: true },
          inventory: inventoryFixture(),
        })),
        applyPlan,
        writeMarker,
      });
      const { call, store } = setup({ routerSync });
      await call(BRIDGE_CHANNELS.routerSyncReadDiff);
      const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
      expect(result).toMatchObject({ completed: steps, failedAt: null, remaining: [] });
      expect(writeMarker).toHaveBeenCalledOnce();
      store.close();
    });

    test('writeMarker MELEMPAR -> respons apply ke renderer TAK TERPENGARUH (ditangkap, tak pernah rejects)', async () => {
      const applyPlan = vi.fn(async (_options: unknown, plan: ApplyStep[]) => ({
        completed: plan,
        failedAt: null,
        remaining: [],
      }));
      const writeMarker = vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => {
        throw new Error('galat jaringan tak terduga');
      });
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: diffFixture(),
          files: { send: [], remove: [], clean: true },
          inventory: inventoryFixture(),
        })),
        applyPlan,
        writeMarker,
      });
      const { call, store } = setup({ routerSync });
      await call(BRIDGE_CHANNELS.routerSyncReadDiff);
      const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
      await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).resolves.toMatchObject({
        completed: steps,
        failedAt: null,
        remaining: [],
      });
      store.close();
    });

    test('langkah TERAKHIR gagal (remaining: [] TAPI failedAt terisi) -> writeMarker TIDAK dipanggil (bukan remaining.length===0)', async () => {
      const writeMarker = vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => ({
        ok: true as const,
      }));
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: diffFixture(),
          files: { send: [], remove: [], clean: true },
          inventory: inventoryFixture(),
        })),
        // Rencana satu langkah: langkah itu (satu-satunya, jadi juga TERAKHIR) gagal -- `remaining` KOSONG persis
        // seperti sukses total (lihat `applyPlan` di `apply-client.ts`: `remaining = plan.slice(index + 1)`, untuk
        // langkah terakhir itu selalu `[]`), tapi `failedAt` terisi. Memakai `remaining.length === 0` SAJA sebagai
        // syarat sukses (seperti draf awal brief) akan menulis penanda in-sync yang keliru di sini.
        applyPlan: vi.fn(async (_options: unknown, plan: ApplyStep[]) => ({
          completed: [],
          failedAt: plan[0] ?? null,
          remaining: [],
          failure: { outcome: 'bad-response' as const },
        })),
        writeMarker,
      });
      const { call, store } = setup({ routerSync });
      await call(BRIDGE_CHANNELS.routerSyncReadDiff);
      const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
      expect(result).toMatchObject({ failedAt: steps[0], remaining: [] });
      expect(writeMarker).not.toHaveBeenCalled();
      store.close();
    });

    test('seluruh steps (kosong) sukses TAPI ada langkah yang diblokir self-connection (K5c) -> writeMarker TIDAK dipanggil (G1: penanda tak boleh mengaku in-sync)', async () => {
      const writeMarker = vi.fn(async (_options: unknown, _marker: unknown, _now: unknown) => ({
        ok: true as const,
      }));
      const routerSync = fakeRouterSync({
        readAndDiff: vi.fn(async (_options: unknown) => ({
          ok: true as const,
          diff: selfConnectionDiff(),
          files: { send: [], remove: [], clean: true },
          inventory: selfConnectionInventory(),
        })),
        writeMarker,
      });
      const { call, store } = setup({ routerSync });
      await call(BRIDGE_CHANNELS.routerSyncReadDiff);
      const steps = buildApplyPlan(
        selfConnectionDiff(),
        selfConnectionInventory(),
        '192.168.88.2',
      ).steps;
      // Satu-satunya item diff diblokir K5c -- rencana yang SUNGGUH dikirim ke `applyPlan` kosong.
      expect(steps).toEqual([]);
      const result = await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
      expect(result).toMatchObject({ completed: [], failedAt: null, remaining: [] });
      expect(writeMarker).not.toHaveBeenCalled();
      store.close();
    });
  });

  test('argumen berlebih/salah bentuk ditolak sebelum menyentuh layanan', async () => {
    const { call, deps, store } = setup();
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff, 'x')).rejects.toThrow();
    await expect(
      call(BRIDGE_CHANNELS.routerSyncBackupAndApply, [{ op: 'delete' }]),
    ).rejects.toThrow();
    expect(deps.routerSync.readAndDiff).not.toHaveBeenCalled();
    store.close();
  });

  // Payload `multiStart` minimal yang valid (sama bentuk dengan `validStart()` di describe('multi') -- didup-
  // likasi di sini karena beda scope, bukan dibagi).
  const validMultiStart = () => ({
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
  });

  test('readDiff dan backupAndApply ditolak selama Multi sedang jalan, walau sudah ada cache & rencana valid (menulis router bersamaan inject berisiko)', async () => {
    const readAndDiff = vi.fn(async (_options: unknown) => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const routerSync = fakeRouterSync({ readAndDiff });
    const { call, store, multi } = setup({ routerSync });
    // Cache diisi SAAT IDLE (sah): penolakan di bawah harus terbukti berasal dari pemeriksaan sibuk, bukan dari
    // "tak ada cache" atau "rencana tak cocok" -- dua tes sebelumnya tidak membedakan ini (keduanya memanggil
    // `backupAndApply` tanpa `readDiff` sukses lebih dulu, jadi penjaga cache kosong sudah cukup menolaknya).
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    multi.isInjecting.mockReturnValue(true);
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow();
    expect(readAndDiff).toHaveBeenCalledOnce(); // hanya dari panggilan idle di atas, bukan dari yang ditolak ini.
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow();
    expect(routerSync.writeBackup).not.toHaveBeenCalled();
    multi.isInjecting.mockReturnValue(false);
    store.close();
  });

  test('readDiff dan backupAndApply ditolak selama inject tunggal sedang jalan, walau sudah ada cache & rencana valid', async () => {
    let started: () => void = () => undefined;
    const startedPromise = new Promise<void>((r) => {
      started = r;
    });
    let release: () => void = () => undefined;
    const readAndDiff = vi.fn(async (_options: unknown) => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const routerSync = fakeRouterSync({ readAndDiff });
    const { call, store } = setup({
      routerSync,
      runInject: vi.fn(
        () =>
          new Promise<InjectOutcome>((resolveOutcome) => {
            started();
            release = () => resolveOutcome({ ok: true, reason: 'completed' });
          }),
      ),
    });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
    await startedPromise;
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow();
    expect(readAndDiff).toHaveBeenCalledOnce();
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow();
    expect(routerSync.writeBackup).not.toHaveBeenCalled();
    release();
    await running;
    store.close();
  });

  test('readDiff dan backupAndApply ditolak saat Multi RUNNING tetapi idle di antara perangkat (isInjecting palsu, isRunning benar)', async () => {
    const readAndDiff = vi.fn(async (_options: unknown) => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const routerSync = fakeRouterSync({ readAndDiff });
    const { call, store, multi } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    // Sesi Multi RUNNING tetapi SAAT ITU TIDAK meng-inject (menunggu lease perangkat berikutnya): `isInjecting()`
    // tetap `false`, hanya `isRunning()` yang benar. Auto-inject berbasis lease dapat memicu kapan saja selama
    // jendela ini, jadi routerSync tetap harus tertutup (ini sebabnya `routerSyncBusy` TIDAK memakai `isInjectBusy`
    // mentah, lihat komentarnya di `ipc.ts`).
    expect(multi.isInjecting()).toBe(false);
    multi.isRunning.mockReturnValue(true);
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow();
    expect(readAndDiff).toHaveBeenCalledOnce();
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow();
    expect(routerSync.writeBackup).not.toHaveBeenCalled();
    multi.isRunning.mockReturnValue(false);
    store.close();
  });

  test('injectRun, multiStart, dan readDiff ditolak selama backupAndApply masih menulis router (arah balik, G3/K12)', async () => {
    let applyStarted: () => void = () => undefined;
    const applyStartedPromise = new Promise<void>((r) => {
      applyStarted = r;
    });
    let releaseApply: () => void = () => undefined;
    const readAndDiff = vi.fn(async (_options: unknown) => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(
      () =>
        new Promise<{ completed: ApplyStep[]; failedAt: null; remaining: ApplyStep[] }>(
          (resolveApply) => {
            applyStarted();
            releaseApply = () => resolveApply({ completed: [], failedAt: null, remaining: [] });
          },
        ),
    );
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    const runInject = vi.fn(
      async (): Promise<InjectOutcome> => ({ ok: true, reason: 'completed' }),
    );
    const { call, store, multi } = setup({ routerSync, runInject });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    const applying = call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    await applyStartedPromise;
    // Masih di tengah `applyPlan` (belum di-resolve): inject baru lewat SEMUA jalurnya ditolak, dan `injectRun`
    // tak pernah menyentuh runner inject sungguhan.
    await expect(call(BRIDGE_CHANNELS.injectRun, injectReq())).resolves.toMatchObject({
      ok: false,
      stage: 'failed',
    });
    expect(runInject).not.toHaveBeenCalled();
    await expect(call(BRIDGE_CHANNELS.multiStart, validMultiStart())).rejects.toThrow();
    expect(multi.handle).not.toHaveBeenCalled();
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow();
    expect(readAndDiff).toHaveBeenCalledOnce(); // hanya pembacaan idle di awal tes.
    releaseApply();
    await applying;
    // Setelah apply selesai, inject baru berjalan normal lagi (runner benar-benar dipanggil, bukan ditolak).
    await expect(call(BRIDGE_CHANNELS.injectRun, injectReq())).resolves.toMatchObject({ ok: true });
    expect(runInject).toHaveBeenCalledOnce();
    store.close();
  });

  test('routerApplyInFlight dibuang lewat finally walau applyPlan melempar, sehingga inject berikutnya tidak ikut tertahan', async () => {
    const readAndDiff = vi.fn(async (_options: unknown) => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(async () => {
      throw new Error('REST router gagal');
    });
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    const runInject = vi.fn(
      async (): Promise<InjectOutcome> => ({ ok: true, reason: 'completed' }),
    );
    const { call, store } = setup({ routerSync, runInject });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow();
    // `finally` di `backupAndApply` sudah membuang `routerApplyInFlight`: inject berikutnya TIDAK ditolak dengan
    // alasan "Tunggu penerapan..." dan benar-benar mencapai runner.
    await expect(call(BRIDGE_CHANNELS.injectRun, injectReq())).resolves.toMatchObject({ ok: true });
    expect(runInject).toHaveBeenCalledOnce();
    store.close();
  });

  // Perbaikan final putaran whole-branch, item #1 (K-final): `applyPlan`'s `failure` harus sampai ke HASIL kanal
  // `routerSyncBackupAndApply` (bukan hanya ke tipe `ApplyPlanResult` di `apply-client.ts` -- mesti dibuktikan
  // melewati handler `ipc.ts` yang membungkusnya ke `{ ...result, backupPath }`, tempat field opsional semacam
  // ini bisa diam-diam hilang bila handler membangun objek field demi field alih-alih menyebar `result`).
  test('failure dari applyPlan ikut sampai ke hasil kanal routerSyncBackupAndApply (bukan dibuang handler)', async () => {
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(async () => ({
      completed: [],
      failedAt: buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps[0] ?? null,
      remaining: [],
      failure: { outcome: 'bad-response' as const, reason: 'changed-since-review' as const },
    }));
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    const { call, store } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    const result = (await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)) as {
      failure?: { outcome: string; reason?: string };
      backupPath: string;
    };
    expect(result.failure).toEqual({ outcome: 'bad-response', reason: 'changed-since-review' });
    // `backupPath` ikut terbungkus bersamanya -- memastikan handler SUNGGUH menyebar `result`, bukan hanya
    // field yang ditunggu tes ini kebetulan ada.
    expect(result.backupPath).toBe('router-backups/fake/at.json');
    store.close();
  });

  // Perbaikan final putaran whole-branch, item #3 (K13): `IpcHandle.isRouterApplying()` BARU, TERPISAH dari
  // `isInjecting()` yang TIDAK diubah -- dibaca titik "sibuk" lain di `index.ts` (restart auto-updater,
  // `ui.reload`, promosi bundel) yang diaudit satu per satu, bukan lewat tes ini (tes `index.ts` ada di luar
  // berkas ini); di sini cukup dibuktikan predikatnya SENDIRI benar: true hanya selama `backupAndApply` berjalan.
  test('isRouterApplying() true HANYA selama backupAndApply menulis router, false sebelum dan sesudah', async () => {
    let applyStarted: () => void = () => undefined;
    const applyStartedPromise = new Promise<void>((r) => {
      applyStarted = r;
    });
    let releaseApply: () => void = () => undefined;
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(
      () =>
        new Promise<{ completed: ApplyStep[]; failedAt: null; remaining: ApplyStep[] }>(
          (resolveApply) => {
            applyStarted();
            releaseApply = () => resolveApply({ completed: [], failedAt: null, remaining: [] });
          },
        ),
    );
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    const { call, store, ipc } = setup({ routerSync });
    expect(ipc.isRouterApplying()).toBe(false);
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    expect(ipc.isRouterApplying()).toBe(false); // readDiff saja: BUKAN apply.
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    const applying = call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    await applyStartedPromise;
    expect(ipc.isRouterApplying()).toBe(true);
    releaseApply();
    await applying;
    expect(ipc.isRouterApplying()).toBe(false);
    store.close();
  });

  // Item #3 (K13), lanjutan dari "routerApplyInFlight dibuang lewat finally..." di atas: `onRouterApplyIdle`
  // (dep BARU, perbaikan final) dipanggil TEPAT SEKALI setelah `backupAndApply` selesai, sukses MAUPUN gagal --
  // sama seperti `onInjectIdle` untuk inject. Tanpa ini, `qc://`/handoff yang tiba selama apply berjalan (ditahan
  // `reload-gate`) tak pernah dilepas lagi setelah apply selesai.
  test('onRouterApplyIdle dipanggil tepat sekali setelah backupAndApply selesai, sukses maupun gagal', async () => {
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const okPlan = vi.fn(async () => ({ completed: [], failedAt: null, remaining: [] }));
    const onRouterApplyIdle = vi.fn();
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan: okPlan });
    const { call, store } = setup({ routerSync, onRouterApplyIdle });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    await call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    expect(onRouterApplyIdle).toHaveBeenCalledOnce();

    // Gagal (melempar) juga melapor idle -- pola sama dengan `onInjectIdle`.
    const failingPlan = vi.fn(async () => {
      throw new Error('REST router gagal');
    });
    const routerSync2 = fakeRouterSync({ readAndDiff, applyPlan: failingPlan });
    const { call: call2, store: store2 } = setup({
      routerSync: routerSync2,
      onRouterApplyIdle,
    });
    await call2(BRIDGE_CHANNELS.routerSyncReadDiff);
    await expect(call2(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow();
    expect(onRouterApplyIdle).toHaveBeenCalledTimes(2);
    store.close();
    store2.close();
  });

  // Penting #1 (re-review putaran 2, perbaikan putaran 3): jalur silent-write C1 (`router/service.ts`) klaim/lepas
  // `routerApplyInFlight` lewat `ipc.acquireRouterWrite()`/`ipc.releaseRouterWrite()` LANGSUNG -- TANPA pernah
  // melalui handler `routerSyncBackupAndApply` di atas. SEBELUM perbaikan ini, `onRouterApplyIdle` HANYA dipanggil
  // dari `finally` handler itu, jadi jalur silent melepas flag TANPA memicu sinyal idle sama sekali (0 kali).
  // Dibuktikan dengan memanggil `acquireRouterWrite`/`releaseRouterWrite` langsung (simulasi jalur silent, tanpa
  // menyentuh handler manual sama sekali) dan memastikan `onRouterApplyIdle` terpicu TEPAT SEKALI.
  test('acquireRouterWrite/releaseRouterWrite langsung (jalur silent) memicu onRouterApplyIdle tepat sekali', () => {
    const onRouterApplyIdle = vi.fn();
    const { ipc, store } = setup({ onRouterApplyIdle });
    expect(onRouterApplyIdle).not.toHaveBeenCalled();
    expect(ipc.acquireRouterWrite()).toBe(true);
    expect(onRouterApplyIdle).not.toHaveBeenCalled(); // klaim saja: belum idle.
    ipc.releaseRouterWrite();
    expect(onRouterApplyIdle).toHaveBeenCalledOnce();
    store.close();
  });

  // M-1 (re-review putaran 3, putaran perbaikan 4): galat dari `onRouterApplyIdle` diisolasi di dalam
  // `releaseRouterWrite()` -- dicatat, tidak dilempar ulang ke pemanggil (jalur silent maupun manual).
  test('onRouterApplyIdle yang melempar: releaseRouterWrite langsung (jalur silent) tidak melempar dan kunci tetap terlepas', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onRouterApplyIdle = vi.fn(() => {
      throw new Error('callback idle rusak');
    });
    const { ipc, store } = setup({ onRouterApplyIdle });
    expect(ipc.acquireRouterWrite()).toBe(true);
    expect(() => ipc.releaseRouterWrite()).not.toThrow();
    expect(onRouterApplyIdle).toHaveBeenCalledOnce();
    expect(ipc.isRouterApplying()).toBe(false);
    expect(ipc.acquireRouterWrite()).toBe(true); // tidak macet
    expect(error).toHaveBeenCalledWith(
      '[routerSync] sinyal idle router gagal:',
      expect.stringContaining('callback idle rusak'),
    );
    error.mockRestore();
    store.close();
  });

  test('onRouterApplyIdle yang melempar: backupAndApply manual tetap mengembalikan hasilnya, dan galat aslinya tetap galat aslinya', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const onRouterApplyIdle = vi.fn(() => {
      throw new Error('callback idle rusak');
    });
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;

    const okPlan = vi.fn(async () => ({ completed: [], failedAt: null, remaining: [] }));
    const okSetup = setup({
      routerSync: fakeRouterSync({ readAndDiff, applyPlan: okPlan }),
      onRouterApplyIdle,
    });
    await okSetup.call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const result = await okSetup.call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    expect(result).toMatchObject({ failedAt: null });
    expect(okSetup.ipc.isRouterApplying()).toBe(false);

    // Galat ASLI yang dapat dibedakan: `IpcError` (diteruskan apa adanya ke renderer) dari dalam blok `try`
    // handler -- tanpa `readDiff` lebih dulu. Galat biasa disamarkan menjadi pesan umum sehingga tak dapat
    // membedakan galat asli dari galat callback; `IpcError` dapat. Sebelum M-1, galat callback di `finally`
    // MENGGANTIKAN galat ini (dan tersamar menjadi "Terjadi galat pada proses utama").
    const failSetup = setup({
      routerSync: fakeRouterSync({ readAndDiff, applyPlan: okPlan }),
      onRouterApplyIdle,
    });
    await expect(failSetup.call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow(
      'Hitung ulang selisih router dulu sebelum menerapkan',
    );
    expect(failSetup.ipc.isRouterApplying()).toBe(false);
    expect(onRouterApplyIdle).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(
      '[routerSync] sinyal idle router gagal:',
      expect.stringContaining('callback idle rusak'),
    );
    okSetup.store.close();
    failSetup.store.close();
    error.mockRestore();
  });

  // Item #4 (K14): `network.apply` (ganti adapter jaringan komputer) ditolak DI AWAL, SEBELUM menyentuh
  // `NetworkService.apply()` sama sekali, selama `backupAndApply` sedang menulis ke router -- ganti adapter di
  // tengah itu dapat memutus koneksi REST yang sedang dipakai apply.
  test('networkApply ditolak dengan reason "router-applying" SELAMA backupAndApply menulis router, TANPA memanggil NetworkService.apply (K14)', async () => {
    let applyStarted: () => void = () => undefined;
    const applyStartedPromise = new Promise<void>((r) => {
      applyStarted = r;
    });
    let releaseApply: () => void = () => undefined;
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(
      () =>
        new Promise<{ completed: ApplyStep[]; failedAt: null; remaining: ApplyStep[] }>(
          (resolveApply) => {
            applyStarted();
            releaseApply = () => resolveApply({ completed: [], failedAt: null, remaining: [] });
          },
        ),
    );
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    const { call, store, network } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    const applying = call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    await applyStartedPromise;
    const confirmed = {
      fix: 'disable-dhcp',
      adapterMac: 'AA-BB-CC-00-00-01',
      computerIp: '10.3.1.50',
      prefixLength: 24,
    };
    const res = (await call(BRIDGE_CHANNELS.networkApply, confirmed)) as {
      result: { ok: boolean; reason?: string };
    };
    expect(res.result).toEqual({ ok: false, reason: 'router-applying' });
    expect(network.apply).not.toHaveBeenCalled();
    releaseApply();
    await applying;
    // Setelah apply selesai, `network.apply` sungguhan dipanggil lagi seperti biasa.
    await call(BRIDGE_CHANNELS.networkApply, confirmed);
    expect(network.apply).toHaveBeenCalledOnce();
    store.close();
  });

  // Item #4 (K14), arah kedua ("Catatan realisasi arah kedua" di spek §8): `routerSyncBusy()` JUGA menutup
  // selama `NetworkService.status().busy` (ganti adapter jaringan, mis. prompt UAC Windows, sedang berjalan) --
  // bukan hanya satu arah (network.apply ditolak selama apply router). Pola sama dengan K12 yang dibuka kembali
  // untuk menutup gap satu-arahnya sendiri.
  test('readDiff dan backupAndApply ditolak SELAMA network.status().busy true, bukan selalu (K14, arah kedua)', async () => {
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(async () => ({ completed: [], failedAt: null, remaining: [] }));
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    // `busy` LOKAL yang dapat digeser DI TENGAH tes (default fixture `network` di `setup()` punya tipe literal
    // `busy: false` yang tak dapat ditimpa `mockReturnValue({ busy: true, ... })` tanpa fight tipe -- lebih
    // sederhana membangun `network.status` SENDIRI dengan anotasi tipe `NetworkStatus` eksplisit di sini).
    let busy = false;
    const networkStatusOf = (): NetworkStatus => ({
      verdict: {
        kind: 'ok',
        adapterMac: null,
        adapterName: null,
        fix: null,
        message: 'ok',
        choices: [],
      },
      held: null,
      bypassed: false,
      checkedAt: null,
      busy,
      expected: null,
      planText: null,
    });
    const { call, store } = setup({
      routerSync,
      network: {
        status: vi.fn(networkStatusOf),
        check: vi.fn(async () => networkStatusOf()),
        apply: vi.fn(async () => ({ result: { ok: true as const }, status: networkStatusOf() })),
        setAdapter: vi.fn(async () => networkStatusOf()),
        bypass: vi.fn(() => networkStatusOf()),
        heldReason: vi.fn((): string | null => null),
      },
    });
    // SEBELUM network sibuk: readDiff berjalan normal (membuktikan tes ini TIDAK vakum -- bukan "selalu ditolak").
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).resolves.toBeDefined();
    expect(readAndDiff).toHaveBeenCalledOnce();
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;

    // `network.status()` kini `busy`: mensimulasikan ganti adapter jaringan (prompt UAC) mulai berjalan.
    busy = true;

    // Pesan menyebut PENGGANTIAN ADAPTER JARINGAN, bukan teks lama "Tunggu sampai inject selesai..." -- sebab
    // sesungguhnya BUKAN inject (review akhir: teks lama di sini akan menyesatkan operator).
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow(
      /penggantian adapter jaringan/i,
    );
    // Ditolak SEBELUM menyentuh layanan `routerSync` sungguhan sama sekali -- bukan gagal karena sebab lain.
    expect(readAndDiff).toHaveBeenCalledOnce(); // masih SATU kali: panggilan kedua (saat busy) tak menambahnya.

    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow(
      /penggantian adapter jaringan/i,
    );
    expect(applyPlan).not.toHaveBeenCalled();

    // Busy reda lagi: readDiff berjalan normal sekali lagi (membuktikan penolakan memang TERIKAT pada `busy`,
    // bukan permanen setelah pernah ditolak).
    busy = false;
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).resolves.toBeDefined();
    expect(readAndDiff).toHaveBeenCalledTimes(2);
    store.close();
  });

  // Celah check-then-act pada K14 arah kedua, ditemukan saat re-review fix wave 2026-12-12: `NetworkService.apply()`
  // sungguhan (`network/service.ts`) menunggu `inflight` SEBELUM menyetel `applying = true`, jadi `network.status().busy`
  // TETAP `false` selama jendela itu meski `networkApply` sudah dipanggil dan belum selesai. `routerSyncBusy()` harus
  // tetap menolak selama jendela itu (flag `networkApplyPending`), bukan hanya setelah `applying` sungguhan tersetel --
  // tes ini meniru jendela itu dengan `network.apply` yang promise-nya BELUM diselesaikan sementara `network.status()`
  // terus melapor `busy: false` sepanjang tes (membedakannya dari tes "K14, arah kedua" di atas yang menggeser `busy`
  // langsung ke `true`).
  test('readDiff dan backupAndApply ditolak selama networkApply masih tertunda, SEBELUM network.status().busy jadi true (celah check-then-act)', async () => {
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(async () => ({ completed: [], failedAt: null, remaining: [] }));
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    const networkStatus: NetworkStatus = {
      verdict: {
        kind: 'ok',
        adapterMac: null,
        adapterName: null,
        fix: null,
        message: 'ok',
        choices: [],
      },
      held: null,
      bypassed: false,
      checkedAt: null,
      busy: false, // TETAP `false` sepanjang tes -- mensimulasikan jendela `inflight` SEBELUM `applying` disetel.
      expected: null,
      planText: null,
    };
    let resolveNetworkApply: (value: { result: { ok: true }; status: NetworkStatus }) => void =
      () => undefined;
    const networkApplyPromise = new Promise<{ result: { ok: true }; status: NetworkStatus }>(
      (resolve) => {
        resolveNetworkApply = resolve;
      },
    );
    const network = {
      status: vi.fn(() => networkStatus),
      check: vi.fn(async () => networkStatus),
      apply: vi.fn(() => networkApplyPromise),
      setAdapter: vi.fn(async () => networkStatus),
      bypass: vi.fn(() => networkStatus),
      heldReason: vi.fn((): string | null => null),
    };
    const { call, store } = setup({ routerSync, network });
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).resolves.toBeDefined();
    expect(readAndDiff).toHaveBeenCalledOnce();
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;

    // `networkApply` dipanggil tapi BELUM selesai -- jendela `inflight` yang masih diisi: `network.status().busy`
    // tetap `false` (bukan baru jadi `true` setelah jendela itu, seperti tes "K14, arah kedua").
    const networkApplyCall = call(BRIDGE_CHANNELS.networkApply, {
      fix: 'disable-dhcp',
      adapterMac: 'AA-BB-CC-00-00-01',
      computerIp: '10.3.1.50',
      prefixLength: 24,
    });
    expect(network.status().busy).toBe(false);

    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow(
      /penggantian adapter jaringan/i,
    );
    expect(readAndDiff).toHaveBeenCalledOnce(); // masih SATU kali: panggilan saat tertunda tak menambahnya.
    await expect(call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)).rejects.toThrow(
      /penggantian adapter jaringan/i,
    );
    expect(applyPlan).not.toHaveBeenCalled();

    resolveNetworkApply({ result: { ok: true }, status: networkStatus });
    await networkApplyCall;

    // Jendela tertutup: readDiff berjalan normal lagi (penolakan memang TERIKAT pada jendela tertunda, bukan permanen).
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).resolves.toBeDefined();
    expect(readAndDiff).toHaveBeenCalledTimes(2);
    store.close();
  });

  // Review akhir putaran whole-branch: saat sebab sibuknya adalah `routerApplyInFlight` (panggilan
  // `routerSyncBackupAndApply` LAIN yang masih berjalan), pesannya menyebut PENERAPAN ROUTER LAIN -- bukan
  // "inject" (yang menyesatkan, karena tak ada inject yang berjalan di sini) dan bukan teks "penggantian adapter
  // jaringan" (sebab itu juga tidak sedang terjadi).
  // Minor #3 (re-review putaran 2, putaran perbaikan 3): teksnya kini NETRAL ("perangkat sedang
  // menyinkronkan...", bukan "penerapan konfigurasi router LAIN sedang berjalan") karena `routerApplyInFlight`
  // sejak Penting #1 juga dipicu silent-write C1 yang tak dimulai operator -- cocokkan ke "menyinkronkan
  // konfigurasi router" (TANPA kata "inject"/"jaringan"), bukan ke kata "penerapan".
  test('pesan "sibuk" menyebut sinkronisasi konfigurasi router (bukan inject, bukan jaringan) saat sebabnya routerApplyInFlight', async () => {
    let applyStarted: () => void = () => undefined;
    const applyStartedPromise = new Promise<void>((r) => {
      applyStarted = r;
    });
    let releaseApply: () => void = () => undefined;
    const readAndDiff = vi.fn(async () => ({
      ok: true as const,
      diff: diffFixture(),
      files: { send: [], remove: [], clean: true },
      inventory: inventoryFixture(),
    }));
    const applyPlan = vi.fn(
      () =>
        new Promise<{ completed: ApplyStep[]; failedAt: null; remaining: ApplyStep[] }>(
          (resolveApply) => {
            applyStarted();
            releaseApply = () => resolveApply({ completed: [], failedAt: null, remaining: [] });
          },
        ),
    );
    const routerSync = fakeRouterSync({ readAndDiff, applyPlan });
    const { call, store } = setup({ routerSync });
    await call(BRIDGE_CHANNELS.routerSyncReadDiff);
    const steps = buildApplyPlan(diffFixture(), inventoryFixture(), '192.168.88.2').steps;
    const applying = call(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps);
    await applyStartedPromise;
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow(
      /menyinkronkan konfigurasi router/i,
    );
    releaseApply();
    await applying;
    store.close();
  });

  // Sebab inject SUNGGUHAN (Multi RUNNING, bukan `routerApplyInFlight` ATAU network.status().busy): pesan tetap
  // teks LAMA "Tunggu sampai inject selesai..." -- membuktikan `routerSyncBusyMessage` memang JATUH KE teks itu
  // untuk sebab lama, bukan selalu memakai salah satu dari dua teks BARU.
  test('pesan "sibuk" tetap menyebut inject saat sebabnya Multi sungguh berjalan (multi.isRunning true)', async () => {
    const { call, store, multi } = setup();
    multi.isRunning.mockReturnValue(true);
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.toThrow(/inject/i);
    await expect(call(BRIDGE_CHANNELS.routerSyncReadDiff)).rejects.not.toThrow(
      /penggantian adapter jaringan|menyinkronkan konfigurasi router/i,
    );
    store.close();
  });
});

describe('kanal routerRotation (jembatan v19, rotasi interface Mode Tunggal)', () => {
  test('routerRotationStatus menyertakan kunci router (SN) agar router yang ditukar ketahuan', async () => {
    const status = {
      activePort: 'ether3',
      switching: false,
      drift: 'none' as const,
      journal: null,
    };
    const { call, store } = setup({
      rotationService: {
        interfaces: vi.fn(async () => []),
        switchTo: vi.fn(),
        moveBridge: vi.fn(),
        status: vi.fn(async () => status),
        candidates: vi.fn(),
        setCandidates: vi.fn(),
      },
      currentBundleOptions: vi.fn(async () => ({
        options: { host: '192.168.88.1', username: 'admin', password: 'rahasia' },
        routerKey: 'sn:A',
        bridgeName: 'BridgeAll',
      })),
    });
    expect(await call(BRIDGE_CHANNELS.routerRotationStatus, 'a')).toEqual({
      ...status,
      routerKey: 'sn:A',
    });
    store.close();
  });

  test('routerRotationMoveTo: bridge asal dan tujuan dari bundel, bukan dari renderer; Merk tak dikenal ditolak', async () => {
    const moveBridge = vi.fn(async () => ({ ok: true as const, active: 'ether3' }));
    const options = { host: '192.168.88.1', username: 'admin', password: 'rahasia' };
    const { call, store } = setup({
      rotationService: {
        interfaces: vi.fn(async () => []),
        switchTo: vi.fn(),
        moveBridge,
        status: vi.fn(),
        candidates: vi.fn(),
        setCandidates: vi.fn(),
      },
      currentBundleOptions: vi.fn(async (brandId: string) =>
        brandId === 'tak-dikenal'
          ? null
          : { options, routerKey: 'sn:A', bridgeName: `bridge-${brandId}` },
      ),
    });
    expect(await call(BRIDGE_CHANNELS.routerRotationMoveTo, 'a', 'b', 'ether3', 'sn:A')).toEqual({
      ok: true,
      active: 'ether3',
    });
    expect(moveBridge).toHaveBeenCalledWith(options, 'sn:A', 'bridge-a', 'bridge-b', 'ether3');
    expect(
      await call(BRIDGE_CHANNELS.routerRotationMoveTo, 'a', 'tak-dikenal', 'ether3', 'sn:A'),
    ).toEqual({
      ok: false,
      outcome: 'unreachable',
    });
    await expect(
      call(BRIDGE_CHANNELS.routerRotationMoveTo, 'a', 'b', 'ether3; DROP', 'sn:A'),
    ).rejects.toThrow();
    // Router ditukar sejak operator melihatnya: tidak menulis.
    expect(await call(BRIDGE_CHANNELS.routerRotationMoveTo, 'a', 'b', 'ether3', 'sn:LAIN')).toEqual(
      {
        ok: false,
        outcome: 'unreachable',
      },
    );
    expect(moveBridge).toHaveBeenCalledTimes(1);
    store.close();
  });

  test('routerRotationSwitchTo: meresolusi options/routerKey/bridgeName dari bundel + brandId, meneruskan hasil switchTo', async () => {
    const switchTo = vi.fn(async () => ({ ok: true as const, active: 'ether3' }));
    const currentBundleOptions = vi.fn(async () => ({
      options: { host: '192.168.88.1', username: 'admin', password: 'rahasia' },
      // routerKey = identitas (keputusan pemilik 2026-12-13, Catatan Implementer butir 3), BUKAN IP.
      routerKey: 'MikroTik::RB760iGS',
      bridgeName: 'BridgeAll',
    }));
    const { call, store } = setup({
      rotationService: {
        interfaces: vi.fn(async () => []),
        switchTo,
        moveBridge: vi.fn(),
        status: vi.fn(),
        candidates: vi.fn(),
        setCandidates: vi.fn(),
      },
      currentBundleOptions,
    });
    const result = await call(BRIDGE_CHANNELS.routerRotationSwitchTo, 'merk-1', 'ether3');
    expect(result).toEqual({ ok: true, active: 'ether3' });
    expect(currentBundleOptions).toHaveBeenCalledWith('merk-1');
    expect(switchTo).toHaveBeenCalledWith(
      { host: '192.168.88.1', username: 'admin', password: 'rahasia' },
      'MikroTik::RB760iGS',
      'BridgeAll',
      'ether3',
    );
    store.close();
  });

  test('routerRotationSwitchTo: brandId tak dikenal atau tanpa bundel aktif -> unreachable tanpa memanggil switchTo', async () => {
    const switchTo = vi.fn();
    const { call, store } = setup({
      rotationService: {
        interfaces: vi.fn(async () => []),
        switchTo,
        moveBridge: vi.fn(),
        status: vi.fn(),
        candidates: vi.fn(),
        setCandidates: vi.fn(),
      },
      currentBundleOptions: vi.fn(async () => null),
    });
    const result = await call(BRIDGE_CHANNELS.routerRotationSwitchTo, 'merk-tak-dikenal', 'ether3');
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
    expect(switchTo).not.toHaveBeenCalled();
    store.close();
  });

  test('routerRotationStatus: tanpa bundel/brandId aktif -> null (BUKAN status drift palsu)', async () => {
    const status = vi.fn();
    const { call, store } = setup({
      rotationService: {
        interfaces: vi.fn(async () => []),
        switchTo: vi.fn(),
        moveBridge: vi.fn(),
        status,
        candidates: vi.fn(),
        setCandidates: vi.fn(),
      },
      currentBundleOptions: vi.fn(async () => null),
    });
    const result = await call(BRIDGE_CHANNELS.routerRotationStatus, 'merk-1');
    expect(result).toBeNull();
    expect(status).not.toHaveBeenCalled();
    store.close();
  });

  test('routerRotationInterfaces: TANPA brandId, meresolusi lewat currentRouterOptions', async () => {
    const interfaces = vi.fn(async () => [
      { name: 'ether1', running: true, mac: '00:11:22:33:44:55', type: 'ether', bridge: null },
    ]);
    const currentRouterOptions = vi.fn(async () => ({
      host: '192.168.88.1',
      username: 'admin',
      password: 'rahasia',
    }));
    const { call, store } = setup({
      rotationService: {
        interfaces,
        switchTo: vi.fn(),
        moveBridge: vi.fn(),
        status: vi.fn(),
        candidates: vi.fn(),
        setCandidates: vi.fn(),
      },
      currentRouterOptions,
    });
    const result = await call(BRIDGE_CHANNELS.routerRotationInterfaces);
    expect(result).toEqual([
      { name: 'ether1', running: true, mac: '00:11:22:33:44:55', type: 'ether', bridge: null },
    ]);
    expect(interfaces).toHaveBeenCalledWith({
      host: '192.168.88.1',
      username: 'admin',
      password: 'rahasia',
    });
    store.close();
  });

  test('routerRotationInterfaces: tanpa router aktif -> daftar kosong', async () => {
    const { call, store } = setup({ currentRouterOptions: vi.fn(async () => null) });
    const result = await call(BRIDGE_CHANNELS.routerRotationInterfaces);
    expect(result).toEqual([]);
    store.close();
  });

  test('routerRotationSetCandidates: meneruskan routerKey/bridgeName/selected ke layanan', async () => {
    const setCandidates = vi.fn();
    const { call, store } = setup({
      rotationService: {
        interfaces: vi.fn(async () => []),
        switchTo: vi.fn(),
        moveBridge: vi.fn(),
        status: vi.fn(),
        candidates: vi.fn(),
        setCandidates,
      },
      currentBundleOptions: vi.fn(async () => ({
        options: { host: '192.168.88.1', username: 'admin', password: 'x' },
        routerKey: 'MikroTik::RB760iGS',
        bridgeName: 'BridgeAll',
      })),
    });
    await call(BRIDGE_CHANNELS.routerRotationSetCandidates, 'merk-1', ['ether2', 'ether3']);
    expect(setCandidates).toHaveBeenCalledWith('MikroTik::RB760iGS', 'BridgeAll', [
      'ether2',
      'ether3',
    ]);
    store.close();
  });

  test('argumen tak valid ditolak sebelum menyentuh layanan (brandId kosong, target tak sah)', async () => {
    const switchTo = vi.fn();
    const { call, store } = setup({
      rotationService: {
        interfaces: vi.fn(async () => []),
        switchTo,
        moveBridge: vi.fn(),
        status: vi.fn(),
        candidates: vi.fn(),
        setCandidates: vi.fn(),
      },
    });
    await expect(call(BRIDGE_CHANNELS.routerRotationSwitchTo, '', 'ether3')).rejects.toThrow(
      /Argumen tidak valid/,
    );
    await expect(
      call(BRIDGE_CHANNELS.routerRotationSwitchTo, 'merk-1', 'ether3; DROP'),
    ).rejects.toThrow(/Argumen tidak valid/);
    expect(switchTo).not.toHaveBeenCalled();
    store.close();
  });
});

describe('kanal penampil web perangkat (jembatan v16)', () => {
  test('open meneruskan sasaran tervalidasi (tanpa URL) dan mengembalikan hanya empat kunci status', async () => {
    const { call, deviceWeb, store } = setup();
    const result = await call(BRIDGE_CHANNELS.deviceWebOpen, { kind: 'single', brandId: 'b1' });
    expect(deviceWeb.open).toHaveBeenCalledWith({ kind: 'single', brandId: 'b1' });
    expect(Object.keys(result as object).sort()).toEqual(['error', 'host', 'state', 'visible']);
    await call(BRIDGE_CHANNELS.deviceWebOpen, { kind: 'multi', mac: 'aa-bb-cc-dd-ee-01' });
    expect(deviceWeb.open).toHaveBeenLastCalledWith({ kind: 'multi', mac: 'AA:BB:CC:DD:EE:01' });
    store.close();
  });

  test('keluaran disaring ke empat kunci walau host mengembalikan field tambahan (URL, isi halaman)', async () => {
    const { call, deviceWeb, store } = setup();
    deviceWeb.status.mockReturnValueOnce({
      state: 'loaded',
      host: '192.168.88.5',
      visible: true,
      error: null,
      url: 'https://admin:pw@192.168.88.5/',
      html: '<b>x</b>',
    } as unknown as DeviceWebStatus);
    const result = (await call(BRIDGE_CHANNELS.deviceWebStatus)) as Record<string, unknown>;
    expect(Object.keys(result).sort()).toEqual(['error', 'host', 'state', 'visible']);
    expect(JSON.stringify(result)).not.toMatch(/admin|pw|html/);
    store.close();
  });

  test('argumen tak sah ditolak sebelum menyentuh host: URL, IP, kind asing, MAC buruk, kotak pecahan', async () => {
    const { call, deviceWeb, store } = setup();
    const bad: Array<[string, unknown[]]> = [
      [BRIDGE_CHANNELS.deviceWebOpen, ['https://evil.example.com/']],
      [BRIDGE_CHANNELS.deviceWebOpen, [{ kind: 'single', brandId: 'b', url: 'https://x/' }]],
      [BRIDGE_CHANNELS.deviceWebOpen, [{ kind: 'single', ip: '8.8.8.8' }]],
      [BRIDGE_CHANNELS.deviceWebOpen, [{ kind: 'url', url: 'https://x/' }]],
      [BRIDGE_CHANNELS.deviceWebOpen, [{ kind: 'multi', mac: 'bukan-mac' }]],
      [BRIDGE_CHANNELS.deviceWebOpen, []],
      [BRIDGE_CHANNELS.deviceWebReload, ['x']],
      [BRIDGE_CHANNELS.deviceWebClose, ['x']],
      [BRIDGE_CHANNELS.deviceWebStatus, ['x']],
      [BRIDGE_CHANNELS.deviceWebSetBounds, [{ x: 1.5, y: 0, width: 400, height: 300 }]],
      [BRIDGE_CHANNELS.deviceWebSetBounds, [{ x: 0, y: 0, width: 99999, height: 300 }]],
      [BRIDGE_CHANNELS.deviceWebSetBounds, [{ x: 0, y: 0, width: 400 }]],
      [BRIDGE_CHANNELS.deviceWebSetVisible, ['ya']],
    ];
    for (const [channel, args] of bad) {
      await expect(call(channel, ...args)).rejects.toThrow();
    }
    for (const fn of Object.values(deviceWeb)) expect(fn).not.toHaveBeenCalled();
    store.close();
  });

  test('reload, close, setBounds, setVisible, status diteruskan ke host', async () => {
    const { call, deviceWeb, store } = setup();
    await call(BRIDGE_CHANNELS.deviceWebReload);
    await call(BRIDGE_CHANNELS.deviceWebClose);
    await call(BRIDGE_CHANNELS.deviceWebSetBounds, { x: 10, y: 20, width: 800, height: 500 });
    await call(BRIDGE_CHANNELS.deviceWebSetVisible, false);
    await call(BRIDGE_CHANNELS.deviceWebStatus);
    expect(deviceWeb.reload).toHaveBeenCalledOnce();
    expect(deviceWeb.close).toHaveBeenCalledOnce();
    expect(deviceWeb.setBounds).toHaveBeenCalledWith({ x: 10, y: 20, width: 800, height: 500 });
    expect(deviceWeb.setVisible).toHaveBeenCalledWith(false);
    expect(deviceWeb.status).toHaveBeenCalledOnce();
    store.close();
  });

  test('pengirim tak dipercaya ditolak', async () => {
    const { call, deviceWeb, store } = setup({ isTrustedSender: () => false });
    await expect(
      call(BRIDGE_CHANNELS.deviceWebOpen, { kind: 'single', brandId: 'b1' }),
    ).rejects.toThrow('Pengirim tidak dipercaya');
    expect(deviceWeb.open).not.toHaveBeenCalled();
    store.close();
  });
});

describe('kanal network (jembatan v14)', () => {
  test('status, check, bypass, dan setAdapter diteruskan ke layanan', async () => {
    const { call, network, store } = setup();
    await call(BRIDGE_CHANNELS.networkStatus);
    expect(network.status).toHaveBeenCalledOnce();
    await call(BRIDGE_CHANNELS.networkCheck);
    expect(network.check).toHaveBeenCalledOnce();
    await call(BRIDGE_CHANNELS.networkBypass);
    expect(network.bypass).toHaveBeenCalledOnce();
    await call(BRIDGE_CHANNELS.networkSetAdapter, 'AA-BB-CC-00-00-01');
    expect(network.setAdapter).toHaveBeenLastCalledWith('AA-BB-CC-00-00-01');
    await call(BRIDGE_CHANNELS.networkSetAdapter, null);
    expect(network.setAdapter).toHaveBeenLastCalledWith(null);
    store.close();
  });

  test('apply meneruskan ke layanan dan mengembalikan hasil + status', async () => {
    const { call, network, store } = setup();
    const confirmed = {
      fix: 'disable-dhcp',
      adapterMac: 'AA-BB-CC-00-00-01',
      computerIp: '10.3.1.50',
      prefixLength: 24,
    };
    const res = (await call(BRIDGE_CHANNELS.networkApply, confirmed)) as {
      result: { ok: boolean };
    };
    expect(network.apply).toHaveBeenCalledOnce();
    // Yang diteruskan adalah yang dikonfirmasi operator (fix, adapter, alamat), bukan hasil tebakan proses utama.
    expect(network.apply).toHaveBeenLastCalledWith(confirmed);
    expect(res.result.ok).toBe(true);
    store.close();
  });

  test('argumen tak valid ditolak sebelum menyentuh layanan', async () => {
    const { call, network, store } = setup();
    await expect(call(BRIDGE_CHANNELS.networkApply, { ip: '1.2.3.4' })).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.networkApply)).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.networkApply, 'add')).rejects.toThrow();
    // Keputusan 37: tanpa prefixLength atau di luar 1-32 ditolak sebelum menyentuh layanan.
    for (const prefixLength of [undefined, 0, 33, 24.5, '24']) {
      await expect(
        call(BRIDGE_CHANNELS.networkApply, {
          fix: 'add',
          adapterMac: 'AA-BB-CC-00-00-01',
          computerIp: '10.3.1.50',
          prefixLength,
        }),
      ).rejects.toThrow();
    }
    await expect(
      call(BRIDGE_CHANNELS.networkApply, {
        fix: 'add',
        adapterMac: 'zz',
        computerIp: '10.3.1.50',
        prefixLength: 24,
      }),
    ).rejects.toThrow();
    await expect(
      call(BRIDGE_CHANNELS.networkApply, { fix: 'add', adapterMac: 'AA-BB-CC-00-00-01' }),
    ).rejects.toThrow();
    await expect(
      call(BRIDGE_CHANNELS.networkApply, {
        fix: 'add',
        adapterMac: 'AA-BB-CC-00-00-01',
        computerIp: '10.3.1.50',
        prefixLength: 24,
        lain: 1,
      }),
    ).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.networkSetAdapter, 'zz')).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.networkSetAdapter)).rejects.toThrow();
    await expect(call(BRIDGE_CHANNELS.networkStatus, 'x')).rejects.toThrow();
    expect(network.apply).not.toHaveBeenCalled();
    expect(network.setAdapter).not.toHaveBeenCalled();
    expect(network.status).not.toHaveBeenCalled();
    store.close();
  });

  test('injectRun ditolak (IpcError) bila jaringan menahan, dengan alasan itu; runInject tak dipanggil', async () => {
    const { call, network, deps, store } = setup();
    network.heldReason.mockReturnValue('Kabel Ethernet tidak tersambung');
    await expect(call(BRIDGE_CHANNELS.injectRun, injectReq())).rejects.toThrow(
      'Kabel Ethernet tidak tersambung',
    );
    await expect(call(BRIDGE_CHANNELS.injectRun, injectReq())).rejects.toBeInstanceOf(IpcError);
    expect(deps.runInject).not.toHaveBeenCalled();
    store.close();
  });

  test('injectRun jalan normal bila jaringan tidak menahan', async () => {
    const { call, network, deps, store } = setup();
    network.heldReason.mockReturnValue(null);
    const result = (await call(BRIDGE_CHANNELS.injectRun, injectReq())) as { ok: boolean };
    expect(result.ok).toBe(true);
    expect(deps.runInject).toHaveBeenCalledOnce();
    store.close();
  });
});

describe('mode router (jembatan v23)', () => {
  const goal = {
    mode: 'multi' as const,
    bridge: 'BridgeAll',
    dhcp: null,
    managedDhcp: [],
    profileBridges: ['BridgeAll'],
  };
  const ctx = { options: { host: 'h', username: 'u', password: 'p' }, routerKey: 'sn:1', goal };

  test('sasaran dari proses utama; renderer hanya memilih Merk, mode, dan port', async () => {
    const currentModeOptions = vi.fn(async () => ctx);
    const { call, deps, store } = setup({ currentModeOptions });
    await call(BRIDGE_CHANNELS.routerModeStatus, 'merk-1', 'multi');
    expect(currentModeOptions).toHaveBeenCalledWith('merk-1', 'multi');
    expect(deps.modeService.status).toHaveBeenCalledWith(ctx.options, 'sn:1', goal);
    expect(await call(BRIDGE_CHANNELS.routerModeApply, 'merk-1', 'multi', ['ether1'])).toEqual({
      ok: true,
    });
    expect(deps.modeService.apply).toHaveBeenCalledWith(ctx.options, 'sn:1', goal, ['ether1']);
    for (const args of [
      ['merk-1', 'lain', ['ether1']],
      ['merk-1', 'multi'],
      ['merk-1', 'multi', ['ether1; /system reset']],
    ]) {
      await expect(call(BRIDGE_CHANNELS.routerModeApply, ...args)).rejects.toThrow();
    }
    expect(deps.modeService.apply).toHaveBeenCalledOnce();
    store.close();
  });

  test('setup pabrik: sasaran dari bundel aktif, argumen dibatasi, sandi tak kembali', async () => {
    const goal = {
      ip: '192.168.88.2',
      address: '192.168.88.2/24',
      bridge: 'B',
      password: 'bundel',
      factoryEligible: true,
    };
    const without = setup();
    expect(await without.call(BRIDGE_CHANNELS.routerSetupRun, 'label', 'SN1')).toEqual({
      ok: false,
      reason: 'no-bundle',
    });
    expect(without.deps.setupService.run).not.toHaveBeenCalled();
    without.store.close();

    const { call, deps, store } = setup({ currentSetupGoal: () => goal });
    await call(BRIDGE_CHANNELS.routerSetupInspect, 'label');
    await call(BRIDGE_CHANNELS.routerSetupEnableAdvanced, 'label', 'SN1');
    await call(BRIDGE_CHANNELS.routerSetupRun, '', 'SN1');
    expect(deps.setupService.inspect).toHaveBeenCalledWith(goal, 'label');
    expect(deps.setupService.enableAdvanced).toHaveBeenCalledWith(goal, 'label', 'SN1');
    expect(deps.setupService.run).toHaveBeenCalledWith(goal, '', 'SN1');
    for (const args of [
      ['label'],
      ['label', ''],
      ['x'.repeat(129), 'SN1'],
      ['label', 'SN1', goal],
    ]) {
      const failed = call(BRIDGE_CHANNELS.routerSetupRun, ...args);
      await expect(failed).rejects.toThrow();
      await expect(failed).rejects.not.toThrow(/label|xxx/);
    }
    store.close();
  });

  test('device-mode dari kartu: akun router dari proses utama, renderer tak mengirim apa pun', async () => {
    const lost = setup();
    expect(await lost.call(BRIDGE_CHANNELS.routerSetupDeviceMode)).toBeNull();
    expect(await lost.call(BRIDGE_CHANNELS.routerSetupRequestAdvanced)).toEqual({
      ok: false,
      reason: 'no-bundle',
    });
    const dead = setup({ currentSetupGoal: () => 'unsupported-bundle' });
    expect(await dead.call(BRIDGE_CHANNELS.routerSetupRequestAdvanced)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
    dead.store.close();
    expect(lost.deps.setupService.requestAdvanced).not.toHaveBeenCalled();
    lost.store.close();

    const options = { host: '192.168.88.2', username: 'admin', password: 'bundel' };
    const { call, deps, store } = setup({ currentRouterOptions: async () => options });
    expect(await call(BRIDGE_CHANNELS.routerSetupDeviceMode)).toBe('ready');
    expect(await call(BRIDGE_CHANNELS.routerSetupRequestAdvanced)).toEqual({ ok: true });
    expect(deps.setupService.requestAdvanced).toHaveBeenCalledWith(options);
    await expect(call(BRIDGE_CHANNELS.routerSetupRequestAdvanced, 'x')).rejects.toThrow();
    store.close();
  });

  test('router tak terbaca: status null, terapkan unreachable', async () => {
    const { call, store } = setup();
    expect(await call(BRIDGE_CHANNELS.routerModeStatus, 'merk-1', 'single')).toBeNull();
    expect(await call(BRIDGE_CHANNELS.routerModeApply, 'merk-1', 'single', ['ether1'])).toEqual({
      ok: false,
      outcome: 'unreachable',
    });
    store.close();
  });

  test('pemeriksaan sebelum inject menahan Tunggal tanpa mengirim skrip, dan menahan Mulai Multi', async () => {
    const { call, deps, store } = setup({ injectPreflight: vi.fn(async () => 'Mode salah') });
    expect(await call(BRIDGE_CHANNELS.injectRun, injectReq())).toEqual({
      ok: false,
      stage: 'failed',
      message: 'Mode salah',
      held: true,
    });
    expect(deps.runInject).not.toHaveBeenCalled();
    await expect(
      call(BRIDGE_CHANNELS.multiStart, {
        firmwareCode: 'WA',
        brandId: 'merk-1',
        concurrency: 4,
        autoInject: false,
        target: {
          itemId: 'i',
          itemLabel: 'T',
          buId: 'b',
          buLabel: 'B',
          locationId: 'l',
          locationLabel: 'L',
        },
      }),
    ).rejects.toThrow('Mode salah');
    expect(deps.multi.handle).not.toHaveBeenCalled();
    store.close();
  });

  test('dibatalkan selagi router dibaca: skrip tidak dikirim', async () => {
    let answer = (_: string | null): void => undefined;
    const { call, deps, store } = setup({
      injectPreflight: vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve))),
    });
    const running = call(BRIDGE_CHANNELS.injectRun, injectReq());
    await call(BRIDGE_CHANNELS.injectCancel, injectReq().id);
    answer(null);
    expect(await running).toMatchObject({ ok: false, stage: 'cancelled' });
    expect(deps.runInject).not.toHaveBeenCalled();
    store.close();
  });
});
