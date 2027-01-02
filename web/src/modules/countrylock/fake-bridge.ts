// Jembatan palsu untuk tes (hanya diimpor berkas `*.test.tsx`; tidak pernah dijangkau dari kode
// produksi, sehingga tidak ikut build). Perilaku bawaan: perangkat dan router menjawab ping,
// serial terbaca, inject sukses dan mengirim progres.

import { BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type {
  ActiveInject,
  AuthStatus,
  BundleDto,
  BundleStatus,
  CatalogStatus,
  CredentialListDto,
  DeviceWebStatus,
  DeviceWebTarget,
  InjectedEvent,
  InjectProgressDto,
  InjectRequest,
  InjectResult,
  MultiDeviceDto,
  MultiSnapshot,
  NetworkApplyRequest,
  NetworkApplyResponse,
  NetworkStatus,
  QcBridge,
  Rect,
  RouterDiff,
  RouterInventory,
  RouterStatus,
  SingleInjectEvent,
  TerminalDataDto,
  TerminalStatusDto,
} from '@countrylock/bridge-contract';
import { addPending, type PendingEntry } from '@countrylock/pending';

export type FakeOverrides = {
  version?: number;
  bundle?: Partial<QcBridge['bundle']>;
  network?: Partial<QcBridge['network']>;
  router?: Partial<QcBridge['router']>;
  routerSync?: Partial<QcBridge['routerSync']>;
  routerRotation?: Partial<QcBridge['routerRotation']>;
  routerMode?: Partial<QcBridge['routerMode']>;
  routerSetup?: Partial<QcBridge['routerSetup']>;
  routerPort?: Partial<QcBridge['routerPort']>;
  ocrLink?: Partial<NonNullable<QcBridge['ocrLink']>>;
  deviceWeb?: Partial<QcBridge['deviceWeb']>;
  terminal?: Partial<NonNullable<QcBridge['terminal']>>;
  device?: Partial<QcBridge['device']>;
  inject?: Partial<QcBridge['inject']>;
  pending?: Partial<QcBridge['pending']>;
  draft?: Partial<QcBridge['draft']>;
  auth?: Partial<QcBridge['auth']>;
  ui?: Partial<QcBridge['ui']>;
  catalog?: Partial<QcBridge['catalog']>;
  notifications?: Partial<QcBridge['notifications']>;
  multi?: Partial<QcBridge['multi']>;
  credentials?: Partial<QcBridge['credentials']>;
  app?: Partial<QcBridge['app']>;
};

/** Satu panggilan ke `bridge.multi.*` (nama metode + argumen), dipakai tes untuk memeriksa aksi dan urutannya. */
export interface MultiCall {
  name: string;
  args: unknown[];
}

export interface FakeBridge extends QcBridge {
  /** Hasil inject Tunggal yang belum di-ack (tes mengisinya; `inject.ack` membuangnya). */
  readonly singleEvents: SingleInjectEvent[];
  /** Menyiarkan inject Tunggal yang berjalan di proses utama. */
  emitActive(active: ActiveInject | null): void;
  readonly terminalCalls: Array<{ name: 'open' | 'write' | 'resize' | 'close'; args: unknown[] }>;
  emitTerminalData(id: string, data: Uint8Array): void;
  emitTerminalStatus(status: TerminalStatusDto): void;
  /** Mengirim peristiwa progres ke semua pendengar (id bawaan: inject terakhir yang dijalankan). */
  emitProgress(progress: InjectProgressDto, id?: string): void;
  /** Daftar pending di memori (dipakai tes untuk memeriksa pencatatan). */
  readonly pendingList: PendingEntry[];
  /** Snapshot draft di memori (dipakai tes untuk memeriksa penyimpanan draft). */
  readonly draftRows: unknown[];
  /** Permintaan inject yang pernah diterima. */
  readonly injectRequests: InjectRequest[];
  /** Semua panggilan `multi.*` (kecuali `snapshot`, `pendingEvents`, `onChange`) menurut urutan. */
  readonly multiCalls: MultiCall[];
  /** Peristiwa `injected` yang belum di-ack (tes mengisinya; `ackInjected` membuangnya). */
  readonly multiEvents: InjectedEvent[];
  /** Snapshot Multi saat ini (tes dapat menggantinya lewat `emitMulti`). */
  readonly multiState: MultiSnapshot;
  /** Menetapkan snapshot Multi lalu memberitahu semua pendengar `multi.onChange`. */
  emitMulti(patch: Partial<MultiSnapshot>): void;
  /** Kredensial yang dikirim lewat `credentials.add` menurut urutan (jembatan v17); `add` menaikkan jumlah antrean. */
  readonly credentialAdds: Array<{ username: string; password: string }>;
  /** Menetapkan jumlah antrean kredensial lalu memberitahu semua pendengar `credentials.onChange`. */
  emitCredentials(count: number): void;
  /**
   * Entri antrean kredensial yang dibaca `credentials.list` (Task 15, jembatan v17; sandi ASLI apa adanya seperti
   * proses utama nyata). Tes dapat menaruh entri langsung lewat `setCredentialEntries` tanpa lewat `credentials.add`.
   */
  readonly credentialEntries: CredentialListDto[];
  setCredentialEntries(entries: CredentialListDto[]): void;
  /** Berapa kali `bundle.get` dan `bundle.sync` dipanggil (tes memeriksa pemicu sinkron dan muat ulang). */
  readonly bundleCalls: { get: number; apply: number; sync: number; status: number };
  /** Nilai `force` tiap panggilan `bundle.sync` menurut urutan (tombol manual = true, halaman dibuka = false). */
  readonly bundleSyncForced: boolean[];
  /** Bundel yang dikembalikan `bundle.get` (tes dapat menggantinya; `null` = belum ada bundel). */
  setBundle(bundle: BundleDto | null): void;
  /** Menetapkan status sinkron lalu memberitahu semua pendengar `bundle.onChange`. */
  emitBundle(status: Partial<BundleStatus>): void;
  /** Tanda "sedang menghentikan" dari proses utama. */
  emitStopping(stopping: boolean): void;
  /** Berapa kali tiap metode `network.*` dipanggil; `setAdapter` menyimpan argumennya menurut urutan. */
  readonly networkCalls: {
    status: number;
    check: number;
    apply: number;
    /** Konfirmasi (fix, adapter, alamat) yang dikirim tiap panggilan `network.apply`, menurut urutan. */
    applied: NetworkApplyRequest[];
    bypass: number;
    setAdapter: Array<string | null>;
  };
  /** Status jaringan saat ini (tes dapat menggantinya lewat `emitNetwork`). */
  readonly networkState: NetworkStatus;
  /** Menetapkan status jaringan lalu memberitahu semua pendengar `network.onChange`. */
  emitNetwork(patch: Partial<NetworkStatus>): void;
  /** Berapa kali tiap metode `router.*` dipanggil. */
  readonly routerCalls: { status: number; check: number };
  /**
   * S-1/I-2 (re-review putaran 2): nilai `manual` tiap panggilan `router.check` menurut urutan (tombol
   * "Periksa lagi" lewat `UseRouter.check()` = `true`; pemasangan halaman, fokus jendela, dan I1 = `false`) --
   * pola sama dengan `bundleSyncForced` di atas.
   */
  readonly routerCheckManual: boolean[];
  /** Status router saat ini (tes dapat menggantinya lewat `emitRouter`). */
  readonly routerState: RouterStatus;
  /** Menetapkan status router lalu memberitahu semua pendengar `router.onChange`. */
  emitRouter(patch: Partial<RouterStatus>): void;
  /** Panggilan `deviceWeb.*` menurut urutan (`status` dan `onChange` tidak dicatat). `open` mencatat sasarannya apa adanya. */
  readonly deviceWebCalls: Array<
    | { name: 'open'; target: DeviceWebTarget }
    | { name: 'openExternal' }
    | { name: 'reload' | 'close' }
    | { name: 'setBounds'; rect: Rect }
    | { name: 'setVisible'; visible: boolean }
  >;
  /** Status penampil saat ini (tes dapat menggantinya lewat `emitDeviceWeb`). */
  readonly deviceWebState: DeviceWebStatus;
  /** Menetapkan status penampil lalu memberitahu semua pendengar `deviceWeb.onChange`. */
  emitDeviceWeb(patch: Partial<DeviceWebStatus>): void;
  /** Hasil yang dikembalikan `network.apply` berikutnya (bawaan sukses); statusnya selalu status saat ini. */
  setNetworkApplyResult(result: NetworkApplyResponse['result']): void;
}

/** Status penampil dasar: kosong (belum ada perangkat yang dibuka). */
export function createFakeDeviceWebStatus(patch: Partial<DeviceWebStatus> = {}): DeviceWebStatus {
  return { state: 'idle', host: null, visible: false, error: null, ...patch };
}

/** Status jaringan dasar: bundel ada, adapter Ethernet sesuai, tidak menahan inject. */
export function createFakeNetworkStatus(patch: Partial<NetworkStatus> = {}): NetworkStatus {
  return {
    verdict: {
      kind: 'ok',
      adapterMac: 'AA-BB-CC-00-00-01',
      adapterName: 'Ethernet',
      fix: null,
      message: 'Jaringan komputer sudah sesuai (192.168.1.20/24).',
      choices: [],
    },
    held: null,
    bypassed: false,
    checkedAt: 1,
    busy: false,
    expected: { computerIp: '192.168.1.20', prefixLength: 24 },
    planText: null,
    ...patch,
  };
}

/** Status router dasar: terhubung, RouterOS 7, penanda belum ada. */
export function createFakeRouterStatus(patch: Partial<RouterStatus> = {}): RouterStatus {
  return {
    verdict: { kind: 'ok', message: 'Router terhubung' },
    router: {
      version: '7.22.2 (stable)',
      board: 'RB850Gx2',
      identity: 'Country Lock - 03',
      marker: 'none',
      deviceModeKnown: true,
      flagged: false,
    },
    found: [],
    checkedAt: 1,
    busy: false,
    paused: false,
    ...patch,
  };
}

/** Selisih router jump kosong ("sudah cocok"): cukup untuk dialog Terapkan merender tanpa router nyata. */
export const FAKE_ROUTER_DIFF: RouterDiff = {
  bridges: [],
  addresses: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
  orphanPools: [],
  clean: true,
};

/** Inventaris router jump kosong, berpasangan dengan `FAKE_ROUTER_DIFF`. */
export const FAKE_ROUTER_INVENTORY: RouterInventory = {
  bridges: [],
  addresses: [],
  pools: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
};

export function createFakeMultiDevice(overrides: Partial<MultiDeviceDto> = {}): MultiDeviceDto {
  return {
    mac: 'AA:BB:CC:DD:EE:01',
    ip: '192.168.88.21',
    status: 'ready',
    message: 'Siap inject',
    pingable: true,
    model: 'NanoStation M2',
    serial: 'AABBCCDDEE01',
    country: 'indonesia',
    credentialsExhausted: false,
    alreadyRegistered: false,
    injectedThisSession: false,
    log: [],
    credentialSource: 'Default',
    ...overrides,
  };
}

/** Hitungan ringkasan sama dengan `countDevices` engine (dipakai agar snapshot palsu selaras). */
export function createFakeMultiSnapshot(
  patch: Partial<MultiSnapshot> = {},
  devices: MultiDeviceDto[] = patch.devices ?? [],
): MultiSnapshot {
  const counts = { waiting: 0, queued: 0, injecting: 0, success: 0, failed: 0, active: 0 };
  for (const d of devices) {
    if (d.status === 'queued') counts.queued += 1;
    else if (d.status === 'injecting') counts.injecting += 1;
    else if (d.status === 'success') counts.success += 1;
    else if (d.status === 'failed') counts.failed += 1;
    else if (d.status !== 'disconnected') counts.waiting += 1;
    if (d.status !== 'disconnected') counts.active += 1;
  }
  return {
    running: false,
    blockedReason: null,
    queueStopped: false,
    autoInject: false,
    concurrency: 4,
    parallel: true,
    credentialCount: 0,
    message: '',
    injectedSeq: 0,
    counts,
    ...patch,
    devices,
  };
}

export const FAKE_BRAND_PASSWORD = 'sandi-bawaan-merk';
/** Id Merk di bundel palsu (kunci profil dan firmware). */
export const FAKE_MIKROTIK_BRAND_ID = 'brand-mikrotik';
export const FAKE_UBIQUITI_BRAND_ID = 'brand-ubiquiti';

const DISABLED_CATALOG: CatalogStatus = {
  state: 'disabled',
  itemCount: 0,
  syncedAt: null,
  error: null,
};

/** Status sinkron bundel dasar: tidak sedang menyinkronkan, bundel nomor 1 aktif. */
export function createFakeBundleStatus(patch: Partial<BundleStatus> = {}): BundleStatus {
  return {
    state: 'idle',
    phase: null,
    progress: null,
    activeNumber: 1,
    readyNumber: null,
    syncedAt: null,
    error: null,
    retryAfterSeconds: null,
    ...patch,
  };
}

/** Bundel palsu: profil Mikrotik (firmware AC, WA) dan Ubiquiti (firmware XW); sandi router sudah dikosongkan seperti di DTO nyata. */
export function createFakeBundle(overrides: Partial<BundleDto> = {}): BundleDto {
  const mode = { ip: '192.168.1.20', ipServer: '192.168.1.1', connectVia: 'Server' as const };
  return {
    number: 1,
    computerHash: 'a'.repeat(64),
    routerHash: 'b'.repeat(64),
    settings: {
      schema: 3,
      router: { ip: '192.168.88.1', username: 'admin', password: '', interfaceBridge: 'bridge1' },
      routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
      network: { computerIp: '192.168.88.10', prefixLength: 24 },
      profiles: [
        {
          brandId: FAKE_MIKROTIK_BRAND_ID,
          driver: 'mikrotik',
          username: 'admin',
          password: FAKE_BRAND_PASSWORD,
          web: 'http://{ip}',
          modes: {
            single: { ...mode, interfaceBridge: 'bridge1' },
            multi: { ...mode, ip: '', interfaceBridge: 'bridge1' },
          },
          nat: { srcNat: null, dstNat: null },
        },
        {
          brandId: FAKE_UBIQUITI_BRAND_ID,
          driver: 'ubiquiti',
          username: 'ubnt',
          password: 'ubnt',
          web: 'https://{ip}',
          modes: {
            single: { ...mode, connectVia: 'Target', interfaceBridge: 'bridge1' },
            multi: { ...mode, ip: '', connectVia: 'Target', interfaceBridge: 'bridge1' },
          },
          nat: { srcNat: null, dstNat: null },
        },
      ],
    },
    firmwares: [
      {
        brandId: FAKE_MIKROTIK_BRAND_ID,
        code: 'AC',
        label: 'AC 6.x',
        scriptPath: 'MIKROTIK/ac.txt',
      },
      {
        brandId: FAKE_MIKROTIK_BRAND_ID,
        code: 'WA',
        label: 'WA 7.x',
        scriptPath: 'MIKROTIK/wa.txt',
      },
      { brandId: FAKE_UBIQUITI_BRAND_ID, code: 'XW', label: 'XW', scriptPath: 'UBIQUITI/xw.txt' },
    ],
    routerFileCount: 0,
    ...overrides,
  };
}

export function createFakeBridge(overrides: FakeOverrides = {}): FakeBridge {
  const listeners = new Set<(e: { id: string } & InjectProgressDto) => void>();
  const pendingList: PendingEntry[] = [];
  const draftRows: unknown[] = [];
  const injectRequests: InjectRequest[] = [];
  let lastInjectId = '';
  const singleEvents: SingleInjectEvent[] = [];
  let activeInject: ActiveInject | null = null;
  const activeListeners = new Set<(active: ActiveInject | null) => void>();
  const multiCalls: MultiCall[] = [];
  const multiEvents: InjectedEvent[] = [];
  const multiListeners = new Set<(s: MultiSnapshot) => void>();
  let multiState = createFakeMultiSnapshot();
  const credentialAdds: Array<{ username: string; password: string }> = [];
  let ocrEpoch = 'fake-epoch-1';
  let ocrRotateSeq = 1;
  let credentialCount = 0;
  // Entri antrean untuk `credentials.list/update/remove` (Task 15): sandi disimpan ASLI apa adanya, sama seperti
  // proses utama nyata (keputusan pemilik produk 2026-12-07).
  const credentialEntries: CredentialListDto[] = [];
  let nextCredentialEntryId = 1;
  const credentialListeners = new Set<(s: { count: number }) => void>();
  const setCredentialCount = (count: number) => {
    credentialCount = count;
    for (const listener of [...credentialListeners]) listener({ count });
  };
  let currentBundle: BundleDto | null = createFakeBundle();
  let bundleStatus = createFakeBundleStatus();
  const bundleListeners = new Set<(s: BundleStatus) => void>();
  const stoppingListeners = new Set<(stopping: boolean) => void>();
  const bundleCalls = { get: 0, apply: 0, sync: 0, status: 0 };
  const bundleSyncForced: boolean[] = [];
  let networkState = createFakeNetworkStatus();
  const networkListeners = new Set<(s: NetworkStatus) => void>();
  const networkCalls: FakeBridge['networkCalls'] = {
    status: 0,
    check: 0,
    apply: 0,
    applied: [],
    bypass: 0,
    setAdapter: [],
  };
  let networkApplyResult: NetworkApplyResponse['result'] = { ok: true };
  let routerState = createFakeRouterStatus();
  const routerListeners = new Set<(s: RouterStatus) => void>();
  const routerCalls: FakeBridge['routerCalls'] = { status: 0, check: 0 };
  const routerCheckManual: boolean[] = [];
  const terminalCalls: FakeBridge['terminalCalls'] = [];
  const terminalData = new Set<(event: TerminalDataDto) => void>();
  const terminalStatus = new Set<(status: TerminalStatusDto) => void>();
  const terminalCall =
    (name: FakeBridge['terminalCalls'][number]['name']) =>
    async (...args: unknown[]) => {
      terminalCalls.push({ name, args });
    };
  let deviceWebState = createFakeDeviceWebStatus();
  const deviceWebListeners = new Set<(s: DeviceWebStatus) => void>();
  const deviceWebCalls: FakeBridge['deviceWebCalls'] = [];
  const setDeviceWeb = (patch: Partial<DeviceWebStatus>) => {
    deviceWebState = { ...deviceWebState, ...patch };
    for (const listener of [...deviceWebListeners]) listener(deviceWebState);
  };
  const setMulti = (patch: Partial<MultiSnapshot>) => {
    const devices = patch.devices ?? multiState.devices;
    const { counts: _counts, ...rest } = multiState;
    multiState = createFakeMultiSnapshot({ ...rest, ...patch }, devices);
    for (const listener of [...multiListeners]) listener(multiState);
  };
  // Metode `multi` bawaan: mencatat panggilan dan menjaga keadaan sederhana; tes menimpa lewat `overrides.multi`.
  const record =
    <A extends unknown[]>(name: string, apply?: (...args: A) => void) =>
    async (...args: A): Promise<void> => {
      multiCalls.push({ name, args });
      apply?.(...args);
    };

  const emit = (e: { id: string } & InjectProgressDto) => {
    for (const listener of [...listeners]) listener(e);
  };

  const defaultRun = async (req: InjectRequest): Promise<InjectResult> => {
    emit({ id: req.id, stage: 'connecting', message: 'Menghubungkan ke perangkat' });
    emit({ id: req.id, stage: 'running', message: 'Skrip berjalan' });
    return {
      ok: true,
      stage: 'completed',
      message: 'Inject selesai',
      // Bacaan sesudah skrip (mode tunggal): negara Indonesia = terverifikasi.
      info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
    };
  };
  const run = overrides.inject?.run ?? defaultRun;

  return {
    version: overrides.version ?? BRIDGE_VERSION,
    bundle: {
      get: async () => {
        bundleCalls.get += 1;
        return currentBundle;
      },
      apply: async () => {
        bundleCalls.apply += 1;
        return currentBundle;
      },
      sync: async (options) => {
        bundleCalls.sync += 1;
        bundleSyncForced.push(options?.force === true);
        // Selaras dengan mesin nyata: sync mengembalikan status yang sama dengan `status()` (juga bila ditimpa tes).
        return overrides.bundle?.status ? overrides.bundle.status() : bundleStatus;
      },
      status: async () => {
        bundleCalls.status += 1;
        return bundleStatus;
      },
      onChange: (cb) => {
        bundleListeners.add(cb);
        return () => {
          bundleListeners.delete(cb);
        };
      },
      ...overrides.bundle,
    },
    network: {
      status: async () => {
        networkCalls.status += 1;
        return networkState;
      },
      check: async () => {
        networkCalls.check += 1;
        return networkState;
      },
      apply: async (request) => {
        networkCalls.apply += 1;
        networkCalls.applied.push(request);
        return { result: networkApplyResult, status: networkState };
      },
      setAdapter: async (mac) => {
        networkCalls.setAdapter.push(mac);
        return networkState;
      },
      bypass: async () => {
        networkCalls.bypass += 1;
        return networkState;
      },
      onChange: (cb) => {
        networkListeners.add(cb);
        return () => {
          networkListeners.delete(cb);
        };
      },
      ...overrides.network,
    },
    router: {
      status: async () => {
        routerCalls.status += 1;
        return routerState;
      },
      check: async (opts) => {
        routerCalls.check += 1;
        routerCheckManual.push(opts?.manual === true);
        return routerState;
      },
      onChange: (cb) => {
        routerListeners.add(cb);
        return () => {
          routerListeners.delete(cb);
        };
      },
      ...overrides.router,
    },
    // Bawaan: selisih kosong (sudah cocok) dan rencana yang selesai tanpa langkah -- cukup bagi dialog Terapkan
    // untuk merender di pratinjau web tanpa router nyata; tes menimpa lewat `overrides.routerSync`.
    routerSync: {
      readDiff: async () => ({
        ok: true as const,
        diff: FAKE_ROUTER_DIFF,
        actual: FAKE_ROUTER_INVENTORY,
        blockedBySelfConnection: [],
        files: { send: [], remove: [], clean: true },
      }),
      backupAndApply: async () => ({
        completed: [],
        failedAt: null,
        // `failure` (perbaikan final: alasan kegagalan `applyPlan` sampai ke dialog) sengaja TAK ADA di sini --
        // `failedAt` sudah `null` (seluruh rencana sukses), jadi tak ada kegagalan untuk dijelaskan. Tes yang
        // mensimulasikan kegagalan menimpa lewat `overrides.routerSync` dan WAJIB mengisi `failure` sendiri.
        remaining: [],
        backupPath: 'router-backups/fake-router/fake.json',
      }),
      onProgress: () => () => undefined,
      onFileProgress: () => () => undefined,
      ...overrides.routerSync,
    },
    // Bawaan: router sudah di target yang diminta (tanpa drift, tanpa jurnal) -- cukup bagi pratinjau web untuk
    // merender baris Interface tanpa router nyata; tes menimpa lewat `overrides.routerRotation`.
    routerRotation: {
      interfaces: async () => [],
      candidates: async () => ({ computerPort: null, selected: [] }),
      setCandidates: async () => undefined,
      switchTo: async (_brandId, target) => ({ ok: true as const, active: target }),
      moveTo: async (_from, _to, port) => ({ ok: true as const, active: port }),
      status: async () => ({
        activePort: null,
        switching: false,
        drift: 'none' as const,
        journal: null,
      }),
      ...overrides.routerRotation,
    },
    // Bawaan: router tak terbaca = tanpa peringatan mode dan tanpa penahan.
    routerMode: {
      status: async () => null,
      apply: async () => ({ ok: true as const }),
      ...overrides.routerMode,
    },
    routerSetup: {
      inspect: async () => ({ ok: false as const, reason: 'unreachable' as const }),
      enableAdvanced: async () => ({ ok: true as const }),
      run: async () => ({ ok: true as const }),
      deviceMode: async () => null,
      requestAdvanced: async () => ({ ok: true as const }),
      ...overrides.routerSetup,
    },
    terminalCalls,
    emitTerminalData: (id, data) => {
      for (const listener of terminalData) listener({ id, data });
    },
    emitTerminalStatus: (status) => {
      for (const listener of terminalStatus) listener(status);
    },
    terminal: {
      open: terminalCall('open'),
      write: terminalCall('write'),
      resize: terminalCall('resize'),
      close: terminalCall('close'),
      onData: (cb) => {
        terminalData.add(cb);
        return () => terminalData.delete(cb);
      },
      onStatus: (cb) => {
        terminalStatus.add(cb);
        return () => terminalStatus.delete(cb);
      },
      ...overrides.terminal,
    },
    deviceWeb: {
      // Perilaku bawaan: open mulai memuat host contoh dan langsung selesai; tes menimpa lewat `overrides.deviceWeb`.
      open: async (target) => {
        deviceWebCalls.push({ name: 'open', target });
        setDeviceWeb({ state: 'loaded', host: '192.168.88.5', error: null });
        return deviceWebState;
      },
      reload: async () => {
        deviceWebCalls.push({ name: 'reload' });
        return deviceWebState;
      },
      close: async () => {
        deviceWebCalls.push({ name: 'close' });
        setDeviceWeb({ state: 'idle', host: null, visible: false, error: null });
        return deviceWebState;
      },
      setBounds: async (rect) => {
        deviceWebCalls.push({ name: 'setBounds', rect });
      },
      setVisible: async (visible) => {
        deviceWebCalls.push({ name: 'setVisible', visible });
      },
      status: async () => deviceWebState,
      openExternal: async () => {
        deviceWebCalls.push({ name: 'openExternal' });
      },
      onChange: (cb) => {
        deviceWebListeners.add(cb);
        return () => {
          deviceWebListeners.delete(cb);
        };
      },
      ...overrides.deviceWeb,
    },
    device: {
      ping: async () => ({ ok: true, kind: 'success' as const }),
      readInfo: async () => ({
        ok: true as const,
        info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
      }),
      readRouterInfo: async () => ({ ok: true as const, serial: 'ROUTER1', model: 'RB2011' }),
      ...overrides.device,
    },
    inject: {
      cancel: async () => undefined,
      onProgress: (cb) => {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      },
      active: async () => activeInject,
      onActive: (cb) => {
        activeListeners.add(cb);
        return () => {
          activeListeners.delete(cb);
        };
      },
      pending: async () => structuredClone(singleEvents),
      ack: async (ids) => {
        for (let i = singleEvents.length - 1; i >= 0; i -= 1) {
          if (ids.includes(singleEvents[i]?.eventId ?? '')) singleEvents.splice(i, 1);
        }
      },
      ...overrides.inject,
      // Dibungkus agar id terakhir tercatat (dipakai `emitProgress`) dan permintaan dapat diperiksa.
      run: async (req) => {
        lastInjectId = req.id;
        injectRequests.push(req);
        return run(req);
      },
    },
    auth: {
      status: async (): Promise<AuthStatus> => ({
        signedIn: false,
        email: null,
        serverUrl: 'https://qc.rhd.my.id',
      }),
      login: async () => undefined,
      logout: async () => undefined,
      requestAccess: async () => 'sent' as const,
      onChange: () => () => undefined,
      ...overrides.auth,
    },
    ui: {
      onUpdateReady: () => () => undefined,
      reload: async () => undefined,
      ...overrides.ui,
    },
    // Bawaan: katalog dinonaktifkan (build tanpa token); tes katalog menimpa.
    catalog: {
      get: async () => null,
      refresh: async (): Promise<CatalogStatus> => DISABLED_CATALOG,
      status: async (): Promise<CatalogStatus> => DISABLED_CATALOG,
      onChange: () => () => undefined,
      ...overrides.catalog,
    },
    notifications: {
      onChange: () => () => undefined,
      ...overrides.notifications,
    },
    // Bawaan: pembaruan otomatis tak aktif; tes layar penahan menimpa.
    app: {
      version: async () => '0.0.0',
      update: async () => ({
        status: 'unavailable' as const,
        message: 'Pembaruan otomatis tidak aktif di instalasi ini',
      }),
      openDownloads: async () => undefined,
      download: async () => ({ status: 'unavailable' as const, message: 'Tidak aktif' }),
      install: async () => ({ status: 'unavailable' as const, message: 'Tidak aktif' }),
      state: async () => ({ status: 'idle' as const }),
      onState: () => () => undefined,
      reportUnsaved: async () => undefined,
      onStopping: (cb) => {
        stoppingListeners.add(cb);
        return () => {
          stoppingListeners.delete(cb);
        };
      },
      check: async () => ({
        status: 'unavailable' as const,
        message: 'Pembaruan otomatis tidak aktif di instalasi ini',
      }),
      ...overrides.app,
    },
    pending: {
      list: async () => [...pendingList],
      add: async (entry) => {
        const { list, result } = addPending(pendingList, entry);
        pendingList.splice(0, pendingList.length, ...list);
        return result;
      },
      remove: async (serial) => {
        const index = pendingList.findIndex((e) => e.serial === serial);
        if (index >= 0) pendingList.splice(index, 1);
      },
      ...overrides.pending,
    },
    draft: {
      load: async () => structuredClone(draftRows),
      save: async (rows) => {
        draftRows.splice(0, draftRows.length, ...structuredClone([...rows]));
      },
      ...overrides.draft,
    },
    multi: {
      start: record('start', (cfg: Parameters<QcBridge['multi']['start']>[0]) =>
        setMulti({
          running: true,
          concurrency: cfg.concurrency,
          autoInject: cfg.autoInject,
          queueStopped: false,
        }),
      ),
      stop: record('stop', () => setMulti({ running: false, devices: [] })),
      scan: record('scan'),
      setConcurrency: record('setConcurrency', (n: number) => setMulti({ concurrency: n })),
      setAutoInject: record('setAutoInject', (on: boolean) => setMulti({ autoInject: on })),
      injectDevice: record('injectDevice'),
      cancelDevice: record('cancelDevice'),
      injectAll: record('injectAll'),
      stopQueue: record('stopQueue'),
      cancelAll: record('cancelAll'),
      addCredential: record('addCredential', () =>
        setMulti({ credentialCount: multiState.credentialCount + 1 }),
      ),
      setBlocked: record('setBlocked', (reason: string | null) =>
        setMulti({ blockedReason: reason }),
      ),
      setRegistered: record('setRegistered'),
      snapshot: async () => multiState,
      pendingEvents: async () => structuredClone(multiEvents),
      ackInjected: record('ackInjected', (ids: readonly string[]) => {
        for (const id of ids) {
          const at = multiEvents.findIndex((e) => e.eventId === id);
          if (at >= 0) multiEvents.splice(at, 1);
        }
      }),
      openWeb: record('openWeb'),
      onChange: (cb) => {
        multiListeners.add(cb);
        return () => {
          multiListeners.delete(cb);
        };
      },
      ...overrides.multi,
    },
    routerPort: {
      inspect: async () => ({
        ok: true as const,
        serial: 'SN-R',
        port: 'ether3',
        toBridge: 'bridge',
        fromBridge: null,
      }),
      add: async () => ({ ok: true as const }),
      ...overrides.routerPort,
    },
    ocrLink: {
      identity: async () => ({
        computerId: 'fake-computer-1',
        name: 'PC-FAKE',
        epoch: ocrEpoch,
        session: 'fake-session-1',
      }),
      rotate: async () => {
        ocrRotateSeq += 1;
        ocrEpoch = `fake-epoch-${ocrRotateSeq}`;
      },
      ...overrides.ocrLink,
    },
    credentials: {
      add: async (cred) => {
        credentialAdds.push({ ...cred });
        credentialEntries.push({ id: nextCredentialEntryId++, ...cred });
        setCredentialCount(credentialCount + 1);
      },
      addScan: async (entry) => {
        if (entry.username.trim() === '' || entry.password === '') return 'invalid' as const;
        credentialEntries.push({
          id: nextCredentialEntryId++,
          username: entry.username,
          password: entry.password,
          source: entry.source,
          state: 'waiting',
        });
        setCredentialCount(credentialCount + 1);
        return 'added' as const;
      },
      status: async () => ({ count: credentialCount }),
      list: async () => credentialEntries.map((e) => ({ ...e })),
      tryDevice: async () => ({
        ok: true as const,
        info: { model: 'RB941', serial: 'ABC123', country: 'indonesia' },
      }),
      update: async (id, cred) => {
        const at = credentialEntries.findIndex((e) => e.id === id);
        if (at < 0) return false;
        credentialEntries[at] = { id, username: cred.username, password: cred.password };
        // Jumlah tak berubah, tetapi pendengar tetap diberitahu (sama seperti proses utama nyata, Task 15).
        setCredentialCount(credentialCount);
        return true;
      },
      remove: async (id) => {
        const at = credentialEntries.findIndex((e) => e.id === id);
        if (at < 0) return false;
        credentialEntries.splice(at, 1);
        setCredentialCount(credentialCount - 1);
        return true;
      },
      onChange: (cb) => {
        credentialListeners.add(cb);
        return () => {
          credentialListeners.delete(cb);
        };
      },
      ...overrides.credentials,
    },
    credentialAdds,
    emitCredentials: setCredentialCount,
    get credentialEntries() {
      return credentialEntries.map((e) => ({ ...e }));
    },
    setCredentialEntries(entries) {
      credentialEntries.length = 0;
      credentialEntries.push(...entries.map((e) => ({ ...e })));
      nextCredentialEntryId = Math.max(0, ...entries.map((e) => e.id)) + 1;
      setCredentialCount(entries.length);
    },
    emitProgress: (progress, id) => emit({ id: id ?? lastInjectId, ...progress }),
    pendingList,
    draftRows,
    singleEvents,
    emitActive: (next) => {
      activeInject = next;
      for (const listener of [...activeListeners]) listener(next);
    },
    injectRequests,
    multiCalls,
    multiEvents,
    get multiState() {
      return multiState;
    },
    emitMulti: setMulti,
    bundleCalls,
    bundleSyncForced,
    setBundle: (bundle) => {
      currentBundle = bundle;
    },
    emitBundle: (patch) => {
      bundleStatus = { ...bundleStatus, ...patch };
      for (const listener of [...bundleListeners]) listener(bundleStatus);
    },
    networkCalls,
    get networkState() {
      return networkState;
    },
    emitNetwork: (patch) => {
      networkState = { ...networkState, ...patch };
      for (const listener of [...networkListeners]) listener(networkState);
    },
    deviceWebCalls,
    get deviceWebState() {
      return deviceWebState;
    },
    emitDeviceWeb: setDeviceWeb,
    routerCalls,
    routerCheckManual,
    get routerState() {
      return routerState;
    },
    emitStopping: (stopping) => {
      for (const listener of [...stoppingListeners]) listener(stopping);
    },
    emitRouter: (patch) => {
      routerState = { ...routerState, ...patch };
      for (const listener of [...routerListeners]) listener(routerState);
    },
    setNetworkApplyResult: (result) => {
      networkApplyResult = result;
    },
  };
}
