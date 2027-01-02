// Preload (CommonJS, ter-sandbox): satu-satunya jembatan renderer -> proses utama. Hanya fungsi
// berparameter data yang diekspos (`window.qcBridge`); objek `ipcRenderer`, peristiwa mentah, dan
// jalur berkas tidak pernah sampai ke renderer. Validasi ada di proses utama (`ipc.ts`).

import {
  APP_STOPPING_EVENT,
  APP_UPDATE_EVENT,
  AUTH_CHANGE_EVENT,
  BRIDGE_CHANNELS,
  BRIDGE_VERSION,
  BUNDLE_CHANGE_EVENT,
  CATALOG_CHANGE_EVENT,
  CREDENTIALS_CHANGE_EVENT,
  DEVICE_WEB_CHANGE_EVENT,
  INJECT_ACTIVE_EVENT,
  INJECT_PROGRESS_EVENT,
  MULTI_CHANGE_EVENT,
  NETWORK_CHANGE_EVENT,
  NOTIFICATIONS_CHANGE_EVENT,
  ROUTER_CHANGE_EVENT,
  ROUTER_FILES_PROGRESS_EVENT,
  ROUTER_SYNC_PROGRESS_EVENT,
  TERMINAL_DATA_EVENT,
  TERMINAL_STATUS_EVENT,
  UI_UPDATE_READY_EVENT,
} from '@countrylock/bridge-channels';
import type { QcBridge } from '@countrylock/bridge-contract';
import { contextBridge, ipcRenderer } from 'electron';

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const bridge: QcBridge = {
  version: BRIDGE_VERSION,
  bundle: {
    get: () => invoke(BRIDGE_CHANNELS.bundleGet),
    apply: () => invoke(BRIDGE_CHANNELS.bundleApply),
    sync: (options) => invoke(BRIDGE_CHANNELS.bundleSync, { force: options?.force === true }),
    status: () => invoke(BRIDGE_CHANNELS.bundleStatus),
    onChange: (cb) => {
      // Hanya `BundleStatus` (tanpa token) yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(BUNDLE_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(BUNDLE_CHANGE_EVENT, listener);
      };
    },
  },
  network: {
    status: () => invoke(BRIDGE_CHANNELS.networkStatus),
    check: () => invoke(BRIDGE_CHANNELS.networkCheck),
    apply: (request) => invoke(BRIDGE_CHANNELS.networkApply, request),
    setAdapter: (mac) => invoke(BRIDGE_CHANNELS.networkSetAdapter, mac),
    bypass: () => invoke(BRIDGE_CHANNELS.networkBypass),
    onChange: (cb) => {
      // Hanya `NetworkStatus` yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(NETWORK_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(NETWORK_CHANGE_EVENT, listener);
      };
    },
  },
  router: {
    status: () => invoke(BRIDGE_CHANNELS.routerStatus),
    // S-1/I-2 (re-review putaran 2): `opts` diteruskan apa adanya (termasuk `undefined` bila pemanggil tak
    // memberi apa pun) -- proses utama (`ipc.ts`) yang memutuskan apakah `manual: true` di dalamnya berarti
    // melewati backoff, bukan preload.
    check: (opts) => invoke(BRIDGE_CHANNELS.routerCheck, opts),
    onChange: (cb) => {
      // Hanya `RouterStatus` (tanpa sandi) yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(ROUTER_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(ROUTER_CHANGE_EVENT, listener);
      };
    },
  },
  routerSync: {
    readDiff: () => invoke(BRIDGE_CHANNELS.routerSyncReadDiff),
    backupAndApply: (steps, files) =>
      files === undefined
        ? invoke(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps)
        : invoke(BRIDGE_CHANNELS.routerSyncBackupAndApply, steps, files),
    onFileProgress: (cb) => {
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(ROUTER_FILES_PROGRESS_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(ROUTER_FILES_PROGRESS_EVENT, listener);
      };
    },
    onProgress: (cb) => {
      // Satu muatan `{ done, remaining }` lewat IPC, dibongkar jadi dua argumen di sini; objek `event` Electron
      // tidak bocor ke renderer.
      const listener = (
        _event: unknown,
        payload: { done: Parameters<typeof cb>[0]; remaining: Parameters<typeof cb>[1] },
      ): void => cb(payload.done, payload.remaining);
      ipcRenderer.on(ROUTER_SYNC_PROGRESS_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(ROUTER_SYNC_PROGRESS_EVENT, listener);
      };
    },
  },
  routerRotation: {
    interfaces: () => invoke(BRIDGE_CHANNELS.routerRotationInterfaces),
    candidates: (brandId) => invoke(BRIDGE_CHANNELS.routerRotationCandidates, brandId),
    setCandidates: (brandId, selected) =>
      invoke(BRIDGE_CHANNELS.routerRotationSetCandidates, brandId, selected),
    switchTo: (brandId, target) => invoke(BRIDGE_CHANNELS.routerRotationSwitchTo, brandId, target),
    moveTo: (fromBrandId, toBrandId, port, routerKey) =>
      invoke(BRIDGE_CHANNELS.routerRotationMoveTo, fromBrandId, toBrandId, port, routerKey),
    status: (brandId) => invoke(BRIDGE_CHANNELS.routerRotationStatus, brandId),
  },
  routerMode: {
    status: (brandId, mode) => invoke(BRIDGE_CHANNELS.routerModeStatus, brandId, mode),
    apply: (brandId, mode, ports) => invoke(BRIDGE_CHANNELS.routerModeApply, brandId, mode, ports),
  },
  routerSetup: {
    inspect: (password) => invoke(BRIDGE_CHANNELS.routerSetupInspect, password),
    enableAdvanced: (password, serial) =>
      invoke(BRIDGE_CHANNELS.routerSetupEnableAdvanced, password, serial),
    run: (password, serial) => invoke(BRIDGE_CHANNELS.routerSetupRun, password, serial),
    deviceMode: () => invoke(BRIDGE_CHANNELS.routerSetupDeviceMode),
    requestAdvanced: () => invoke(BRIDGE_CHANNELS.routerSetupRequestAdvanced),
  },
  terminal: {
    open: (request) => invoke(BRIDGE_CHANNELS.terminalOpen, request),
    write: (id, data) => invoke(BRIDGE_CHANNELS.terminalWrite, id, data),
    resize: (id, cols, rows) => invoke(BRIDGE_CHANNELS.terminalResize, id, cols, rows),
    close: (id) => invoke(BRIDGE_CHANNELS.terminalClose, id),
    onData: (cb) => {
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(TERMINAL_DATA_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(TERMINAL_DATA_EVENT, listener);
      };
    },
    onStatus: (cb) => {
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(TERMINAL_STATUS_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(TERMINAL_STATUS_EVENT, listener);
      };
    },
  },
  deviceWeb: {
    open: (target) => invoke(BRIDGE_CHANNELS.deviceWebOpen, target),
    reload: () => invoke(BRIDGE_CHANNELS.deviceWebReload),
    close: () => invoke(BRIDGE_CHANNELS.deviceWebClose),
    setBounds: (rect) => invoke(BRIDGE_CHANNELS.deviceWebSetBounds, rect),
    setVisible: (visible) => invoke(BRIDGE_CHANNELS.deviceWebSetVisible, visible),
    status: () => invoke(BRIDGE_CHANNELS.deviceWebStatus),
    openExternal: () => invoke(BRIDGE_CHANNELS.deviceWebOpenExternal),
    onChange: (cb) => {
      // Hanya `DeviceWebStatus` yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(DEVICE_WEB_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(DEVICE_WEB_CHANGE_EVENT, listener);
      };
    },
  },
  device: {
    ping: (host) => invoke(BRIDGE_CHANNELS.devicePing, host),
    readInfo: (req) => invoke(BRIDGE_CHANNELS.deviceReadInfo, req),
    readRouterInfo: (req) => invoke(BRIDGE_CHANNELS.deviceReadRouterInfo, req),
  },
  routerPort: {
    inspect: () => invoke(BRIDGE_CHANNELS.routerPortInspect),
    add: (request) => invoke(BRIDGE_CHANNELS.routerPortAdd, request),
  },
  ocrLink: {
    identity: () => invoke(BRIDGE_CHANNELS.ocrLinkIdentity),
    rotate: () => invoke(BRIDGE_CHANNELS.ocrLinkRotate),
  },
  credentials: {
    add: (cred) => invoke(BRIDGE_CHANNELS.credentialAdd, cred),
    addScan: (entry) => invoke(BRIDGE_CHANNELS.credentialAddScan, entry),
    status: () => invoke(BRIDGE_CHANNELS.credentialStatus),
    list: () => invoke(BRIDGE_CHANNELS.credentialList),
    update: (id, cred) => invoke(BRIDGE_CHANNELS.credentialUpdate, { id, ...cred }),
    remove: (id) => invoke(BRIDGE_CHANNELS.credentialRemove, id),
    tryDevice: (req) => invoke(BRIDGE_CHANNELS.credentialTry, req),
    onChange: (cb) => {
      // Hanya `CredentialStatusDto` (jumlah, tanpa sandi) yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(CREDENTIALS_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(CREDENTIALS_CHANGE_EVENT, listener);
      };
    },
  },
  inject: {
    run: (req) => invoke(BRIDGE_CHANNELS.injectRun, req),
    cancel: (id) => invoke(BRIDGE_CHANNELS.injectCancel, id),
    active: () => invoke(BRIDGE_CHANNELS.injectActive),
    pending: () => invoke(BRIDGE_CHANNELS.injectPending),
    ack: (eventIds) => invoke(BRIDGE_CHANNELS.injectAck, [...eventIds]),
    onActive: (cb) => {
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(INJECT_ACTIVE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(INJECT_ACTIVE_EVENT, listener);
      };
    },
    onProgress: (cb) => {
      // Hanya data progres yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(INJECT_PROGRESS_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(INJECT_PROGRESS_EVENT, listener);
      };
    },
  },
  auth: {
    status: () => invoke(BRIDGE_CHANNELS.authStatus),
    login: () => invoke(BRIDGE_CHANNELS.authLogin),
    logout: () => invoke(BRIDGE_CHANNELS.authLogout),
    requestAccess: () => invoke(BRIDGE_CHANNELS.authRequestAccess),
    onChange: (cb) => {
      // Hanya `AuthStatus` (tanpa token) yang diteruskan; objek `event` Electron tidak bocor.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(AUTH_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(AUTH_CHANGE_EVENT, listener);
      };
    },
  },
  ui: {
    onUpdateReady: (cb) => {
      // Hanya `UiUpdateInfo` yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(UI_UPDATE_READY_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(UI_UPDATE_READY_EVENT, listener);
      };
    },
    reload: () => invoke(BRIDGE_CHANNELS.uiReload),
  },
  app: {
    version: () => invoke(BRIDGE_CHANNELS.appVersion),
    update: (expectedVersion) =>
      invoke(BRIDGE_CHANNELS.appUpdate, ...(expectedVersion ? [expectedVersion] : [])),
    check: () => invoke(BRIDGE_CHANNELS.appCheck),
    openDownloads: () => invoke(BRIDGE_CHANNELS.appOpenDownloads),
    download: (expectedVersion) =>
      invoke(BRIDGE_CHANNELS.appDownload, ...(expectedVersion ? [expectedVersion] : [])),
    install: () => invoke(BRIDGE_CHANNELS.appInstall),
    state: () => invoke(BRIDGE_CHANNELS.appState),
    onState: (cb) => {
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(APP_UPDATE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(APP_UPDATE_EVENT, listener);
      };
    },
    reportUnsaved: (report) => invoke(BRIDGE_CHANNELS.appReportUnsaved, report),
    onStopping: (cb) => {
      const listener = (_event: unknown, stopping: boolean): void => cb(stopping);
      ipcRenderer.on(APP_STOPPING_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(APP_STOPPING_EVENT, listener);
      };
    },
  },
  catalog: {
    get: () => invoke(BRIDGE_CHANNELS.catalogGet),
    refresh: () => invoke(BRIDGE_CHANNELS.catalogRefresh),
    status: () => invoke(BRIDGE_CHANNELS.catalogStatus),
    onChange: (cb) => {
      // Hanya `CatalogStatus` (tanpa token) yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(CATALOG_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(CATALOG_CHANGE_EVENT, listener);
      };
    },
  },
  notifications: {
    onChange: (cb) => {
      // Sinyal tanpa muatan: argumen `event` Electron tidak diteruskan ke renderer.
      const listener = (): void => cb();
      ipcRenderer.on(NOTIFICATIONS_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(NOTIFICATIONS_CHANGE_EVENT, listener);
      };
    },
  },
  pending: {
    list: () => invoke(BRIDGE_CHANNELS.pendingList),
    add: (entry) => invoke(BRIDGE_CHANNELS.pendingAdd, entry),
    remove: (serial) => invoke(BRIDGE_CHANNELS.pendingRemove, serial),
  },
  draft: {
    load: () => invoke(BRIDGE_CHANNELS.draftLoad),
    save: (rows) => invoke(BRIDGE_CHANNELS.draftSave, rows),
  },
  multi: {
    start: (cfg) => invoke(BRIDGE_CHANNELS.multiStart, cfg),
    stop: () => invoke(BRIDGE_CHANNELS.multiStop),
    scan: () => invoke(BRIDGE_CHANNELS.multiScan),
    setConcurrency: (n) => invoke(BRIDGE_CHANNELS.multiSetConcurrency, n),
    setAutoInject: (on) => invoke(BRIDGE_CHANNELS.multiSetAutoInject, on),
    injectDevice: (mac) => invoke(BRIDGE_CHANNELS.multiInjectDevice, mac),
    cancelDevice: (mac) => invoke(BRIDGE_CHANNELS.multiCancelDevice, mac),
    injectAll: () => invoke(BRIDGE_CHANNELS.multiInjectAll),
    stopQueue: () => invoke(BRIDGE_CHANNELS.multiStopQueue),
    cancelAll: () => invoke(BRIDGE_CHANNELS.multiCancelAll),
    addCredential: (cred) => invoke(BRIDGE_CHANNELS.multiAddCredential, cred),
    setBlocked: (reason) => invoke(BRIDGE_CHANNELS.multiSetBlocked, reason),
    // Salinan array biasa: argumen `readonly` dari renderer dikloning struktural oleh IPC.
    setRegistered: (serials) => invoke(BRIDGE_CHANNELS.multiSetRegistered, [...serials]),
    snapshot: () => invoke(BRIDGE_CHANNELS.multiSnapshot),
    pendingEvents: () => invoke(BRIDGE_CHANNELS.multiPendingEvents),
    ackInjected: (eventIds) => invoke(BRIDGE_CHANNELS.multiAckInjected, [...eventIds]),
    openWeb: (mac) => invoke(BRIDGE_CHANNELS.multiOpenWeb, mac),
    onChange: (cb) => {
      // Hanya `MultiSnapshot` (tanpa sandi) yang diteruskan; objek `event` Electron tidak bocor ke renderer.
      const listener = (_event: unknown, payload: Parameters<typeof cb>[0]): void => cb(payload);
      ipcRenderer.on(MULTI_CHANGE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(MULTI_CHANGE_EVENT, listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld('qcBridge', bridge);
