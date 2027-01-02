// Entri proses utama QC App Desktop.
//   --smoke     : laporan runtime (Node, ssh2, node:sqlite) tanpa jendela (dipakai verify-pack).
//   --smoke-ui  : memuat app://qc/country-lock di jendela tersembunyi, mencetak
//                 {"bridgeVersion":N} dari window.qcBridge, lalu keluar. Memakai userData sementara
//                 agar tidak menyentuh data/instans pengguna.
//   (biasa)     : instans tunggal; qc://country-lock mengarahkan jendela yang sudah ada.

import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_STOPPING_EVENT,
  APP_UPDATE_EVENT,
  AUTH_CHANGE_EVENT,
  BRIDGE_VERSION,
  BUNDLE_CHANGE_EVENT,
  CATALOG_CHANGE_EVENT,
  CREDENTIALS_CHANGE_EVENT,
  DEVICE_WEB_CHANGE_EVENT,
  INJECT_ACTIVE_EVENT,
  INJECT_PROGRESS_EVENT,
  MULTI_CHANGE_EVENT,
  NETWORK_CHANGE_EVENT,
  ROUTER_CHANGE_EVENT,
  ROUTER_FILES_PROGRESS_EVENT,
  ROUTER_SYNC_PROGRESS_EVENT,
  TERMINAL_DATA_EVENT,
  TERMINAL_STATUS_EVENT,
  UI_UPDATE_READY_EVENT,
} from '@countrylock/bridge-channels';
import type { AuthStatus } from '@countrylock/bridge-contract';
// `createRotationService` (task 4) + `openRotationStore` (task 3): rotasi interface Mode Tunggal, fase 6
// potongan. `macKey` (`@countrylock/network`, SUDAH ADA) dipakai `computerPort` di bawah -- cocokkan MAC
// adaptor Ethernet AKTIF komputer (sudah dibaca `networkService`, JANGAN membaca ulang dari OS di sini) dengan
// entri `listBridgeHosts`.
import { macKey } from '@countrylock/network';
import { modeGoalOf, type RouterMode, setupGoalOf } from '@countrylock/router';
import { BUILD_ID_FILE } from '@shared/build-id';
import {
  app,
  type BrowserWindow,
  dialog,
  ipcMain,
  net,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import { createApiProxy } from './api-proxy';
import { APP_ORIGIN, APP_SCHEME, createAppHandler, isAppUrl } from './app-protocol';
import { createAccountWatch } from './auth/account-watch';
import { createHandoffFlow, type HandoffFlow, type HandoffInput } from './auth/handoff-flow';
import { createLoginFlow, LOGIN_MAX_AGE_MS, type LoginFlow } from './auth/login-flow';
import { closeLoginWindow, openLoginWindow } from './auth/login-window';
import {
  ERROR_PAGE_CLOSE_MS,
  LOGIN_FAILED_TITLE,
  LOGIN_SUCCESS_TITLE,
  startLoopback,
} from './auth/loopback';
import { createTokenStore } from './auth/token-store';
import { createBundleSession, type LoadedBundle } from './bundle/bundle-session';
import { createBundleStore } from './bundle/bundle-store';
import { createBundleSync } from './bundle/bundle-sync';
import { createCatalogStore } from './catalog/catalog-store';
import { createCatalogSync } from './catalog/catalog-sync';
import { CATALOG_TOKEN, CATALOG_TOKEN_PRODUCTION } from './catalog/catalog-token';
import { isParallelTipe } from './catalog/parallel-tipe';
import {
  APP_ID,
  APP_TITLE,
  BETA_SERVERS,
  DEEP_LINK,
  IS_BETA,
  readBetaServer,
  writeBetaServer,
} from './channel';
import {
  type ActivityState,
  createCloseGuard,
  createStopper,
  installHoldOf,
  restartHoldOf,
  shouldResumeHidden,
} from './close-guard';
import { createCredentialPool } from './credentials/pool';
import { readDeviceInfo, readRouterInfo } from './device/info';
import { pingOnce } from './device/ping';
import { createRememberedCredentials, deviceMac } from './device/remembered-credentials';
import { createRememberedDevices } from './device/remembered-devices';
import { createElectronDeviceView } from './device-web/electron-view';
import { createDeviceWebHost, type DeviceWebHost } from './device-web/host';
import { resolveDeviceTarget } from './device-web/target';
import { createInjectRunner } from './inject-runner';
import { type IpcHandle, registerIpc } from './ipc';
import { forwardBundleHold } from './multi/bundle-hold-forward';
import { createMultiHost } from './multi/host';
import { createMultiPorts } from './multi/ports';
import { applyIp } from './network/apply';
import { readArp } from './network/arp';
import { readNetwork } from './network/read';
import { createNetworkService, type NetworkService } from './network/service';
import {
  createTrayController,
  notificationsSupported,
  showOsNotification,
} from './notify/background';
import { forwardNotificationsChanged } from './notify/forward';
import { createNotificationStream } from './notify/notification-stream';
import { createNotifier } from './notify/notifier';
import { createOcrLinkIdentity } from './ocr-link';
import { devProtocolRegistration } from './protocol-registration';
import { parseQcUrl } from './qc-url';
import { applyPlan, readBridgePortBridges, writeMarker } from './router/apply-client';
import { attemptCredentialRotation } from './router/credential-rotation';
import { syncRouterFiles } from './router/file-sync';
import { createInjectPreflight, type InjectPreflightRequest } from './router/inject-preflight';
import { runMacTelnet } from './router/mactelnet-client';
import { discoverBlank, listenMndp } from './router/mndp-listener';
import { createModeService } from './router/mode-service';
import { networkInputKey } from './router/network-key';
import { createPortSetup } from './router/port-setup';
import {
  addBridgePort,
  clearArp,
  listBridgeHosts,
  listBridgePorts,
  listInterfaces,
  listPortConflicts,
  type ProbeRouterOptions,
  probeRouter,
  removeBridgePort,
} from './router/rest-client';
import { createRotationService } from './router/rotation-service';
import { openRotationStore } from './router/rotation-store';
import { writeRouterBackup } from './router/router-backup';
import { createRouterCredentialStore } from './router/router-credential-store';
import { bundleRouterFiles, readAndDiff, routerSyncOptionsFromBundle } from './router/router-sync';
import { createRouterService, type RouterService } from './router/service';
import { createSetupService } from './router/setup-service';
import { createSettingsStore } from './settings';
import { collectSmokeReport } from './smoke';
import { fetchHostKey } from './ssh/host-key';
import { runInjectDetailed } from './ssh/inject-session';
import { createTerminalHost, type TerminalHost } from './ssh/terminal-host';
import { resolveTerminalTarget } from './ssh/terminal-target';
import { type DraftStore, openDraftStore } from './store/draft-store';
import {
  type MultiEventStore,
  openMultiEventStore,
  openSingleEventStore,
  type SingleEventStore,
} from './store/multi-event-store';
import { openPendingStore } from './store/pending-store';
import { UI_PUBLIC_KEY_PEM } from './ui/public-key';
import { createReloadGate, type ReloadGate } from './ui/reload-gate';
import { createRenderProbe, RENDER_PROBE_TIMEOUT_MS } from './ui/render-probe';
import { createUiBundleManager } from './ui/ui-bundle';
import { type AppUpdater, shouldRunAppUpdater } from './update/app-updater';
import { downloadsPageUrl } from './update/downloads-url';
import { loadAutoUpdater } from './update/load-updater';
import {
  clearRelaunchMarker,
  consumeRelaunchMarker,
  writeRelaunchMarker,
} from './update/relaunch-marker';
import { RELEASE_PUBLIC_KEY_PEM } from './update/release-public-key';
import { startAppUpdate } from './update/start-app-update';
import { createMainWindow, lockDownSession } from './window';

const smoke = process.argv.includes('--smoke');
const smokeUi = process.argv.includes('--smoke-ui');
const PRELOAD_PATH = fileURLToPath(new URL('../preload/index.cjs', import.meta.url));
const SMOKE_UI_TIMEOUT_MS = 45_000;

// Harus dipanggil sebelum `app` ready.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

/** Jarak pemeriksaan bundel Country Lock selama jendela terlihat. */
const BUNDLE_POLL_MS = 60 * 1000;
/** Jarak pemeriksaan bundel tampilan (UI) selama jendela terlihat. */
const UI_POLL_MS = 60 * 1000;

function uiRoot(): string {
  // Terkemas: UI dasar di samping asar. Pengembangan: hasil `bun run build:web` (atau `bun run build`).
  return app.isPackaged
    ? join(process.resourcesPath, 'ui-baseline')
    : resolve(app.getAppPath(), '..', 'server', 'dist');
}

/** Terkemas: exe sudah membawa ikonnya. Pengembangan: exe-nya milik Electron, jadi berkasnya dipakai langsung. */
function devIconPath(): string | undefined {
  return app.isPackaged ? undefined : join(app.getAppPath(), 'assets', 'icon.ico');
}

function routeFromArgv(argv: readonly string[]): string | null {
  for (const arg of argv) {
    const parsed = arg.startsWith(`${DEEP_LINK}://`) ? parseQcUrl(arg) : null;
    if (parsed?.route) return parsed.route;
  }
  return null;
}

if (smoke) {
  collectSmokeReport()
    .then((report) => {
      process.stdout.write(`${JSON.stringify(report)}\n`, () => app.exit(0));
    })
    .catch((error: unknown) => {
      process.stderr.write(`smoke gagal: ${String(error)}\n`, () => app.exit(1));
    });
} else if (smokeUi) {
  void runSmokeUi();
} else {
  runApp();
}

async function runSmokeUi(): Promise<void> {
  const dataDir = mkdtempSync(join(tmpdir(), 'qc-smoke-ui-'));
  app.setPath('userData', dataDir);
  const finish = (code: number): void => {
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // Pembersihan best-effort.
    }
    app.exit(code);
  };
  const timer = setTimeout(() => {
    process.stderr.write('smoke-ui gagal: waktu habis\n', () => finish(1));
  }, SMOKE_UI_TIMEOUT_MS);
  try {
    await app.whenReady();
    protocol.handle(APP_SCHEME, createAppHandler(uiRoot(), undefined, undefined, uiRoot()));
    lockDownSession();
    const win = createMainWindow({
      preloadPath: PRELOAD_PATH,
      route: '/country-lock',
      show: false,
    });
    await new Promise<void>((resolveLoad, rejectLoad) => {
      win.webContents.once('did-finish-load', () => resolveLoad());
      win.webContents.once('did-fail-load', (_e, _code, description) =>
        rejectLoad(new Error(`gagal memuat UI: ${description}`)),
      );
    });
    const version = (await win.webContents.executeJavaScript(
      'window.qcBridge?.version',
    )) as unknown;
    clearTimeout(timer);
    process.stdout.write(`${JSON.stringify({ bridgeVersion: version ?? null })}\n`, () =>
      finish(typeof version === 'number' ? 0 : 1),
    );
  } catch (error) {
    clearTimeout(timer);
    process.stderr.write(`smoke-ui gagal: ${String(error)}\n`, () => finish(1));
  }
}

/** URL `qc://auth?...` pada argumen proses (cold start atau second-instance). */
function authUrlsFromArgv(argv: readonly string[]): string[] {
  return argv.filter((arg) => {
    if (!arg.startsWith(`${DEEP_LINK}://`)) return false;
    const parsed = parseQcUrl(arg);
    return parsed?.auth !== undefined || parsed?.authError !== undefined;
  });
}

/** Serah-terima dari peramban: `qc://country-lock?handoff=...` pada argumen proses (cold start atau second-instance). */
function handoffsFromArgv(argv: readonly string[]): HandoffInput[] {
  const found: HandoffInput[] = [];
  for (const arg of argv) {
    const handoff = arg.startsWith(`${DEEP_LINK}://`) ? parseQcUrl(arg)?.handoff : undefined;
    if (handoff) found.push(handoff);
  }
  return found;
}

/** ProgId peramban bawaan Windows untuk https (registri `UserChoice`); `null` bila tak terbaca. */
function readDefaultProgId(): Promise<string | null> {
  return new Promise((resolveProgId) => {
    execFile(
      'reg.exe',
      [
        'query',
        String.raw`HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice`,
        '/v',
        'ProgId',
      ],
      { windowsHide: true, timeout: 5000 },
      (error, stdout) => {
        const match = error ? null : /ProgId\s+REG_SZ\s+(\S+)/i.exec(stdout);
        resolveProgId(match?.[1] ?? null);
      },
    );
  });
}

/** Menjalankan program (tanpa shell) dan menunggu selesai; menolak bila gagal atau lewat batas waktu. */
function runProgram(file: string, args: string[]): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (error) =>
      error ? rejectRun(error) : resolveRun(),
    );
  });
}

/** Meluncurkan proses terlepas tanpa shell (URL sebagai satu argumen); menolak bila gagal diluncurkan. */
function launchDetached(exe: string, args: string[]): Promise<void> {
  return new Promise((resolveLaunch, rejectLaunch) => {
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', shell: false });
    child.once('error', rejectLaunch);
    child.once('spawn', () => {
      child.unref();
      resolveLaunch();
    });
  });
}

/** Peramban sistem hanya dibuka untuk https atau http localhost/127.0.0.1 (pengembangan). */
function isOpenableLoginUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') return true;
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

/** Masa tenang setelah inject berakhir sebelum halaman tertunda dimuat (pending.add renderer). */
const RELOAD_SETTLE_MS = 1500;
const RENDER_PROBE_INTERVAL_MS = 500;
/** Akar web (`<div id="app">` di web/index.html) berisi anak = React sudah mount. */
const ROOT_FILLED_SCRIPT = "(document.getElementById('app')?.childElementCount ?? 0) > 0";

function runApp(): void {
  // Identitas aplikasi untuk notifikasi Windows (harus sama dengan `appId` electron-builder agar toast tampil
  // dengan nama/ikon QC App dan kliknya sampai ke proses ini).
  // Mode dev memakai ID lain: Electron membuat `Electron.lnk` untuk ID itu, yang menimpa nama/ikon aplikasi terpasang.
  app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`);
  // Beta: folder data dipisah per server SEBELUM kunci instans tunggal dan sebelum `ready`, supaya draft, token, dan
  // bundel staging tak pernah terbawa ke production.
  const betaFile = join(app.getPath('userData'), 'beta-server.json');
  const betaServer = IS_BETA ? readBetaServer(betaFile) : null;
  if (betaServer) app.setPath('userData', join(app.getPath('userData'), betaServer));
  const catalogToken = betaServer === 'production' ? CATALOG_TOKEN_PRODUCTION : CATALOG_TOKEN;
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  let mainWindow: BrowserWindow | null = null;
  let loginFlow: LoginFlow | null = null;
  let reloadGate: ReloadGate | null = null;
  const initialRoute = routeFromArgv(process.argv) ?? '/country-lock';
  // Callback yang tiba sebelum aplikasi siap ditahan; alur login hanya menerima yang cocok dengan
  // login yang sedang berjalan, jadi URL asing/ulang diabaikan olehnya.
  const earlyAuthUrls: string[] = authUrlsFromArgv(process.argv);
  const dispatchAuthUrl = (url: string): void => {
    if (loginFlow) void loginFlow.handleCallback(url);
    else earlyAuthUrls.push(url);
  };
  // Serah-terima dari peramban yang tiba sebelum aplikasi siap ditahan, seperti `earlyAuthUrls`.
  let handoffFlow: HandoffFlow | null = null;
  const earlyHandoffs: HandoffInput[] = handoffsFromArgv(process.argv);
  const dispatchHandoff = (input: HandoffInput): void => {
    if (handoffFlow) void handoffFlow.handle(input);
    else earlyHandoffs.push(input);
  };
  const focusWindow = (): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      // Jendela bisa tersembunyi di tray (ditutup saat masuk): `show()` memunculkannya lagi.
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  };
  // Keluar sungguhan (menu tray, `app.quit()`, mematikan Windows): menutup jendela tak lagi disembunyikan ke tray.
  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });

  app.on('second-instance', (_event, argv) => {
    const handoffs = handoffsFromArgv(argv);
    // Tautan serah-terima memuat halamannya sendiri setelah selesai (`openCountryLock`); jangan memuat dua kali.
    const route = handoffs.length > 0 ? null : routeFromArgv(argv);
    for (const url of authUrlsFromArgv(argv)) dispatchAuthUrl(url);
    for (const handoff of handoffs) dispatchHandoff(handoff);
    focusWindow();
    if (route && mainWindow && !mainWindow.isDestroyed()) {
      // Ditunda bila inject berjalan: memuat halaman baru membuang hasil inject dari renderer.
      const url = `app://qc${route}`;
      if (reloadGate) reloadGate.loadUnlessDirty(url);
      else void mainWindow.loadURL(url);
    }
  });

  // macOS mengirim tautan protokol lewat open-url (di Windows lewat argumen proses).
  app.on('open-url', (event, url) => {
    event.preventDefault();
    const parsed = parseQcUrl(url);
    if (parsed?.auth || parsed?.authError) dispatchAuthUrl(url);
    if (parsed?.handoff) dispatchHandoff(parsed.handoff);
    focusWindow();
  });

  app.whenReady().then(() => {
    lockDownSession();
    // Mulai ulang sesudah pasang-saat-ditutup: jalan tersembunyi di tray (juga tanpa dialog pilih server beta).
    const relaunchMarker = join(app.getPath('userData'), 'relaunch-hidden.json');
    // Hanya peluncuran oleh installer (`--updated`); penanda tetap dibuang bila pengguna yang membuka lebih dulu.
    const resumeHidden = shouldResumeHidden({
      marker: consumeRelaunchMarker(relaunchMarker),
      argv: process.argv,
      deepLink: DEEP_LINK,
    });
    // Laporan renderer (jembatan v30); dibersihkan saat halaman dimuat ulang atau prosesnya mati.
    const NOTHING = { unsaved: false, writing: false, dialog: false, autoInject: false };
    let report = NOTHING;
    const activityState = (): ActivityState => {
      const multi = multiHost.isRunning();
      return {
        router: ipcHandle?.isRouterApplying() ?? false,
        network: ipcHandle?.isNetworkApplying() ?? false,
        // Batch Multi yang sudah dihentikan tetapi inject-nya belum tertutup juga dihitung.
        inject: (ipcHandle?.isSingleInjecting() ?? false) || (!multi && multiHost.isInjecting()),
        multi,
        ...report,
        terminal: terminal?.isOpen() ?? false,
      };
    };
    if (betaServer && !resumeHidden) {
      const other = betaServer === 'staging' ? 'production' : 'staging';
      const choice = dialog.showMessageBoxSync({
        type: betaServer === 'production' ? 'warning' : 'question',
        title: APP_TITLE,
        message: `Server: ${betaServer.toUpperCase()}`,
        detail:
          betaServer === 'production'
            ? 'Ini data asli. Versi beta dapat memuat fitur yang belum selesai diuji.'
            : 'Data uji. Ganti server akan membuka ulang aplikasi.',
        buttons: ['Lanjut', `Ganti ke ${other}`],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice === 1) {
        writeBetaServer(betaFile, other);
        app.relaunch();
        app.exit(0);
        return;
      }
    }
    // `qc://` didaftarkan pada aplikasi terkemas; saat pengembangan registri TIDAK ditulis kecuali diminta lewat
    // `QC_DEV_REGISTER_PROTOCOL=1` (tanpa pendaftaran, login Google desktop menggantung di peramban).
    // Beta mendaftarkan `qc-beta://`, rilis `qc://` (`DEEP_LINK`).
    if (app.isPackaged) {
      app.setAsDefaultProtocolClient(DEEP_LINK);
    } else {
      const dev = devProtocolRegistration(
        process.env,
        process.execPath,
        process.argv[1],
        app.getPath('userData'),
      );
      if (dev) app.setAsDefaultProtocolClient(DEEP_LINK, dev.execPath, dev.args);
    }

    const userData = app.getPath('userData');
    const settings = createSettingsStore(
      join(userData, 'settings.json'),
      betaServer ? BETA_SERVERS[betaServer] : undefined,
    );
    const ocrLinkIdentity = createOcrLinkIdentity(settings);
    // Token Bearer: terenkripsi safeStorage bila tersedia; bila tidak, hanya di memori.
    const tokens = createTokenStore(
      join(userData, 'auth.json'),
      safeStorage.isEncryptionAvailable()
        ? {
            encrypt: (plain) => safeStorage.encryptString(plain),
            decrypt: (data) => safeStorage.decryptString(data),
          }
        : null,
    );
    // Sandi router jump (langkah 4, rotasi kredensial): pola PERSIS token Bearer di atas -- terenkripsi
    // `safeStorage` bila tersedia, hanya di memori bila tidak. SATU instance untuk seluruh umur proses (disuntik
    // ke `createRouterService` di bawah dan tak pernah dibuat ulang): dua instance pada berkas yang sama akan
    // saling menimpa tanpa pernah melihat perubahan satu sama lain (lihat Task 2, `router-credential-store.ts`).
    const routerCredentials = createRouterCredentialStore(
      join(userData, 'router-credentials.json'),
      safeStorage.isEncryptionAvailable()
        ? {
            encrypt: (plain) => safeStorage.encryptString(plain),
            decrypt: (data) => safeStorage.decryptString(data),
          }
        : null,
    );
    // Diisi sesudah host Multi dibuat; akun yang keluar atau berganti mematikan Auto Inject dan menjeda antreannya.
    let stopMultiAuto = (): void => undefined;
    const accountWatch = createAccountWatch(tokens.get()?.email ?? null, () => stopMultiAuto());
    const emitAuth = (status: unknown): void => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(AUTH_CHANGE_EVENT, status);
      }
      // Sesudah status dikirim: tampilan masih sempat membaca Auto Inject yang menyala untuk memberi tahu operator.
      accountWatch((status as AuthStatus).email);
      syncBackground();
    };
    // Login lewat peramban sistem (PKCE); hanya satu login berjalan.
    const flow = createLoginFlow({
      settings: () => settings.get(),
      tokens,
      // Popup mode aplikasi Chrome/Edge bila peramban bawaan salah satunya; selain itu peramban biasa.
      openExternal: async (url) => {
        if (!isOpenableLoginUrl(url)) throw new Error('Alamat login tidak diizinkan');
        await openLoginWindow(url, {
          platform: process.platform,
          env: process.env,
          readDefaultProgId,
          exists: existsSync,
          launch: launchDetached,
          openExternal: (target) => shell.openExternal(target),
        });
      },
      requireLoopback: IS_BETA,
      startLoopback: (onCallback, onError) =>
        startLoopback({
          onCallback,
          onError,
          timeoutMs: LOGIN_MAX_AGE_MS,
          // Jeda singkat agar pengguna sempat melihat "Login berhasil" (atau pesan galat, lebih lama), lalu tutup
          // popup (window.close() dari halaman diabaikan peramban pada jendela berriwayat >1 halaman).
          onShown: (ok) => {
            setTimeout(
              () => {
                void closeLoginWindow(ok ? LOGIN_SUCCESS_TITLE : LOGIN_FAILED_TITLE, {
                  platform: process.platform,
                  env: process.env,
                  run: runProgram,
                });
              },
              ok ? 900 : ERROR_PAGE_CLOSE_MS,
            );
          },
        }),
      fetchImpl: net.fetch as typeof fetch,
      onChange: emitAuth,
    });
    loginFlow = flow;
    // Id build server beda dari id UI yang dipakai = periksa bundel UI baru segera (diisi setelah `runCheck` ada).
    let onServerBuild: (id: string) => void = () => undefined;
    // /api dan /auth diteruskan proses utama ke server (net.fetch); token tak pernah ke renderer.
    const proxy = createApiProxy({
      onServerBuild: (id) => onServerBuild(id),
      settings: () => settings.get(),
      tokens,
      fetchImpl: net.fetch as typeof fetch,
      onUnauthenticated: () => emitAuth(flow.status()),
    });
    // UI: bundel terunduh yang aktif bila ada, selain itu UI dasar terkemas. Bundel baru baru
    // diterapkan pada peluncuran berikutnya atau `ui.reload()`, tidak pernah di tengah inject.
    let ipcHandle: IpcHandle | null = null;
    const bundles = createUiBundleManager({
      dir: join(userData, 'ui'),
      baselineDir: uiRoot(),
      serverUrl: () => settings.get().serverUrl,
      publicKeyPem: UI_PUBLIC_KEY_PEM,
      bridgeVersion: BRIDGE_VERSION,
      // Audit K13 (perbaikan final putaran whole-branch): SENGAJA TANPA `isRouterApplying()` di sini -- `isBusy`
      // hanya menahan `check()` (unduh bundel ke `versions/`, tanpa menyentuh bundel AKTIF) dan `applyReady()`
      // (hanya menukar POINTER untuk pemuatan BERIKUTNYA). Penukaran yang sungguh menyela render sekarang (muat
      // ulang nyata) lewat `reload-gate`/`ui.reload` di bawah, yang KEDUANYA sudah dijaga `isRouterApplying()`.
      isBusy: () => ipcHandle?.isInjecting() ?? false,
      fetchImpl: net.fetch as typeof fetch,
    });
    // Katalog Tipe offline: cache lokal + sinkron berkala (token bersama hanya di proses utama, tak pernah ke renderer).
    const catalogStore = createCatalogStore(join(userData, 'catalog'));
    const catalog = createCatalogSync({
      store: catalogStore,
      settings: () => settings.get(),
      token: catalogToken,
      fetchImpl: net.fetch as typeof fetch,
      onStatus: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(CATALOG_CHANGE_EVENT, status);
        }
      },
    });
    protocol.handle(
      APP_SCHEME,
      createAppHandler(
        () => bundles.activeRoot(),
        proxy,
        {
          read: (id) => catalogStore.readFile(id),
        },
        uiRoot(),
      ),
    );
    let pending: ReturnType<typeof openPendingStore>;
    try {
      pending = openPendingStore(join(userData, 'pending.db'));
    } catch (error) {
      // Berkas pending rusak: beri tahu pengguna, jangan hapus berkasnya.
      dialog.showErrorBox('QC App', error instanceof Error ? error.message : String(error));
      app.exit(1);
      return;
    }

    // Draft Catat Serial Number: berkas rusak TIDAK menutup aplikasi (Country Lock tetap harus jalan); kanal draft
    // melempar galatnya sehingga renderer memblokir inject dan tidak menimpa draft. Berkas tak dihapus.
    let draft: DraftStore;
    try {
      draft = openDraftStore(join(userData, 'draft.db'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      draft = {
        load: () => {
          throw new Error(message);
        },
        save: () => {
          throw new Error(message);
        },
        close: () => undefined,
      };
    }

    // Peristiwa inject Multi: berkas yang sama dengan draft, sambungan sendiri. Gagal dibuka TIDAK menutup aplikasi:
    // pengganti yang melempar pada `add`/`list`/`ack` supaya engine menandai perangkat `failed` ("hasil gagal dicatat")
    // alih-alih menampilkan "Selesai" tanpa peristiwanya; berkas tak dihapus.
    let multiEvents: MultiEventStore;
    try {
      multiEvents = openMultiEventStore(join(userData, 'draft.db'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const broken = (): never => {
        throw new Error(message);
      };
      multiEvents = { add: broken, list: broken, ack: broken, close: () => undefined };
    }

    // Hasil inject Tunggal yang belum dicatat: gagal dibuka tidak menutup aplikasi, inject tetap jalan tanpa cadangan.
    let injectEvents: SingleEventStore;
    try {
      injectEvents = openSingleEventStore(join(userData, 'draft.db'));
    } catch {
      injectEvents = {
        add: () => undefined,
        list: () => [],
        ack: () => undefined,
        close: () => undefined,
      };
    }

    reloadGate = createReloadGate({
      // Audit K13 (perbaikan final putaran whole-branch): GUARD -- `load()` memanggil `mainWindow.loadURL`, yang
      // MENGGANTI halaman (menutup/membuang dialog "Terapkan konfigurasi router" bila sedang terbuka). Dipakai
      // F5/Ctrl+R (`shouldBlockReloadKey`), deep-link `qc://`, `openCountryLock()` dari handoff, dan pemulihan
      // cangkang basi -- SEMUANYA menyela render sekarang, bukan status tampilan saja.
      isInjecting: () =>
        (ipcHandle?.isInjecting() ?? false) || (ipcHandle?.isRouterApplying() ?? false),
      isDirty: () => {
        const { unsaved, writing } = activityState();
        return unsaved || writing;
      },
      load: (url) => {
        if (mainWindow && !mainWindow.isDestroyed()) void mainWindow.loadURL(url);
      },
      settleMs: RELOAD_SETTLE_MS,
    });
    const gate = reloadGate;
    // Serah-terima akun dari peramban (Country Lock di web): dialog konfirmasi bila akunnya berbeda dari yang sedang
    // masuk, ditolak selama inject berjalan. Halaman dimuat ulang lewat `gate` setelah selesai (juga membersihkan
    // cache akun sebelumnya di renderer: pemilik berbeda = boot baru).
    handoffFlow = createHandoffFlow({
      settings: () => settings.get(),
      tokens,
      fetchImpl: net.fetch as typeof fetch,
      confirmSwitch: async (current, next) => {
        focusWindow();
        const options = {
          type: 'question' as const,
          title: 'Ganti akun?',
          message: `Peramban masuk sebagai ${next}, sedangkan aplikasi desktop sedang masuk sebagai ${current}.`,
          detail:
            'Lanjut berarti aplikasi desktop berpindah ke akun peramban. Tetap berarti Country Lock dibuka dengan akun saat ini.',
          buttons: [`Lanjut sebagai ${next}`, `Tetap dengan ${current}`],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        };
        const result =
          mainWindow && !mainWindow.isDestroyed()
            ? await dialog.showMessageBox(mainWindow, options)
            : await dialog.showMessageBox(options);
        return result.response === 0 ? 'switch' : 'keep';
      },
      showError: (message) => {
        focusWindow();
        void dialog.showMessageBox({ type: 'warning', title: 'QC App', message, buttons: ['OK'] });
      },
      // Audit K13 (perbaikan final putaran whole-branch): SENGAJA TANPA `isRouterApplying()` di sini -- menukar
      // token login tak menyentuh REST router sama sekali (apply memakai kredensial yang sudah DICACHE di
      // `lastRouterSync`, `ipc.ts`, bukan dibaca ulang dari bundel/sesi saat apply berjalan). Satu-satunya
      // langkah lanjutan yang menyela render (`openCountryLock()` -> `gate.load()`) sudah dijaga `reload-gate`.
      isBusy: () => ipcHandle?.isInjecting() ?? false,
      onChange: (status) => emitAuth(status),
      openCountryLock: () => gate.load(`${APP_ORIGIN}/country-lock`),
    });

    // Bundel Country Lock dari server (pengaturan, firmware, skrip): satu sesi aktif dibagi IPC, runner Multi, dan host Multi.
    // Bundel `ready` hasil sinkron dipromosikan saat senggang; yang datang selama inject/Multi menunggu Terapkan. Token bersama
    // (`CATALOG_TOKEN`) hanya di proses utama; renderer hanya menerima `BundleStatus`/`BundleDto`.
    const clStore = createBundleStore(join(userData, 'countrylock'));
    const clBundles = createBundleSession({
      store: clStore,
      // Audit K13 (perbaikan final putaran whole-branch): GUARD -- "promosi bundel Country Lock" disebut
      // eksplisit di keputusan K13 (spek §8) sebagai titik yang harus ikut tertahan: promosi menukar bundel
      // `active` (host/username/password/routerDesired/NAT/network) yang `routerSyncOptions()` baca BERIKUTNYA,
      // sehingga apply yang sedang berjalan dan percobaan apply/baca-diff SELANJUTNYA tak boleh menyilang bundel
      // yang berbeda tanpa sepengetahuan operator.
      isBusy: () =>
        (ipcHandle?.isInjecting() ?? false) ||
        multiHost.isRunning() ||
        (ipcHandle?.isRouterApplying() ?? false),
      isInjecting: () => (ipcHandle?.isInjecting() ?? false) || multiHost.isRunning(),
      // Promosi, pemulihan, dan temuan rusak diteruskan ke renderer lewat status sinkron.
      onChange: (change) => clSync.sessionChanged(change),
    });
    // Sesudah sibuk, bundel `ready` yang tertahan dipakai, kecuali yang datang selama inject/Multi (menunggu Terapkan).
    const promoteIdleBundle = (): void => {
      try {
        clBundles.refresh();
      } catch {
        // Galat tak terduga (galat berkas dilaporkan sesi lewat `onChange`): dicoba lagi pada pemakaian berikutnya.
      }
    };
    // Unduhan bundel menahan mesin Multi yang belum berjalan dari status sinkron ini, tanpa bergantung pada renderer.
    const holdMulti = forwardBundleHold({
      setBundleHold: (reason) => multiHost.setBundleHold(reason),
      isRunning: () => multiHost.isRunning(),
    });
    // Layanan jaringan komputer (fase 3) dibuat setelah host Multi; sebelum itu pergantian bundel tak perlu diteruskan
    // karena layanan membaca bundel aktif dari `expected()` dan memeriksa saat `start()`.
    let network: NetworkService | null = null;
    // Layanan router jump (fase 5a) dibuat sesudah layanan jaringan; pergantian bundel diteruskan juga ke sana.
    let router: RouterService | null = null;
    // Penampil web perangkat (ruang kerja): dibuat sesudah host Multi; pergantian bundel menutupnya.
    let deviceWeb: DeviceWebHost | null = null;
    let terminal: TerminalHost | null = null;
    let lastActiveBundle: number | null | undefined;
    const clSync = createBundleSync({
      serverUrl: () => settings.get().serverUrl,
      token: catalogToken,
      appVersion: app.getVersion(),
      store: clStore,
      fetchImpl: net.fetch as typeof fetch,
      onStatus: (status) => {
        holdMulti(status);
        clBundles.holdReady({
          ready: status.readyNumber,
          downloading: status.state === 'syncing' && status.phase !== 'manifest',
        });
        // Bundel aktif berganti: IP komputer dan router yang diharapkan ikut berganti.
        if (status.activeNumber !== lastActiveBundle) {
          lastActiveBundle = status.activeNumber;
          network?.bundleChanged();
          router?.bundleChanged();
          deviceWeb?.closeFor('bundle');
          terminal?.closeWhere(() => true);
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(BUNDLE_CHANGE_EVENT, status);
        }
      },
    });
    const multiRunner = createInjectRunner({
      ensureBundle: () => clBundles.ensure(),
      fetchHostKey,
      runInject: runInjectDetailed,
    });
    // Kolam kredensial tambahan: SATU untuk mesin Multi dan jalur Tunggal (jembatan v17). `onChange` ke renderer hanya
    // jumlah; `credentials.list`/`update` (Task 15) memuat sandi ASLI apa adanya (keputusan pemilik produk 2026-12-07).
    // "Held" (Task 15) kini PER-ID (butir 71, lihat `credentials/pool.ts`): tanpa `busy` di sini — kolam menangkap
    // sendiri id yang dipegang mesin Multi dari panggilan `store.count`/`store.prune`-nya, dan `ipc.ts` menandai id
    // yang dicoba jalur Tunggal lewat `holdSingleAttempt`/`releaseSingleAttempt` (diteruskan ke `registerIpc` di
    // bawah).
    const credentialPool = createCredentialPool({
      now: () => Date.now(),
      onChange: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(CREDENTIALS_CHANGE_EVENT, status);
        }
      },
    });
    // Kredensial perangkat target yang terbukti berhasil: terenkripsi, sama dengan sandi router di atas.
    const rememberedCredentials = createRememberedCredentials(
      join(userData, 'device-credentials.json'),
      safeStorage.isEncryptionAvailable()
        ? {
            encrypt: (plain) => safeStorage.encryptString(plain),
            decrypt: (data) => safeStorage.decryptString(data),
          }
        : null,
      // Daftar kredensial memuat badge perangkat: dimuat ulang saat ingatannya berubah.
      () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(CREDENTIALS_CHANGE_EVENT, {
            count: credentialPool.count(),
          });
        }
      },
    );
    /** Sandi yang terbukti dipakai router didahulukan dari sandi bundel (bisa belum dirotasi). */
    const routerOptionsOf = (loaded: LoadedBundle): ProbeRouterOptions => {
      const base = routerSyncOptionsFromBundle(loaded);
      const known = routerCredentials.get(loaded.settings.router.ip);
      return known ? { ...base, password: known.password } : base;
    };
    // Layanan mode router dibuat sesudah jaringan dan Multi; sebelum itu tak ada inject yang dapat dimulai.
    let preflightWith: ReturnType<typeof createInjectPreflight> | null = null;
    const injectPreflight = async (request: InjectPreflightRequest): Promise<string | null> =>
      preflightWith?.(request) ?? null;
    const multiHost = createMultiHost({
      ports: createMultiPorts({
        ensureBundle: () => clBundles.ensure(),
        runner: multiRunner,
        events: multiEvents,
        logError: (scope, error) => console.error(`[${scope}]`, error),
        credentialStore: credentialPool.store,
        remembered: rememberedCredentials,
        computerArp: readArp,
        deviceMemory: createRememberedDevices(join(userData, 'multi-devices.json')),
      }),
      ensureBundle: () => clBundles.ensure(),
      emitChange: (snapshot) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(MULTI_CHANGE_EVENT, snapshot);
        }
        // Multi mulai/berhenti: status "ditunda" router ikut dihitung ulang.
        router?.injectionChanged();
        // Penampil: IP perangkat yang dilihat berubah = ditutup; baris itu mulai/selesai inject = disembunyikan/ditampilkan.
        deviceWeb?.checkIp((mac) => multiHost.webTarget(mac)?.ip ?? null);
        deviceWeb?.refreshBlocked();
        terminal?.checkIp((mac) => multiHost.webTarget(mac)?.ip ?? null);
        terminal?.refreshBlocked();
      },
      isSingleInjecting: () => ipcHandle?.isSingleInjecting() ?? false,
      isParallelTipe: (itemId, batch) => isParallelTipe(catalogStore, itemId, batch),
      excludeIp: () => clBundles.peek()?.settings.network.computerIp ?? '',
      openExternal: (url) => shell.openExternal(url),
      preflight: (brandId, ip) => injectPreflight({ mode: 'multi', brandId, ip }),
      // Muat ulang halaman yang tertunda selama Multi sibuk dilepas saat Multi berhenti sibuk.
      onIdle: () => gate.notifyIdle(),
      onStopped: () => {
        promoteIdleBundle();
        // Mode berganti: tampilan perangkat Multi (MAC dari batch itu) tak berlaku lagi. `onStopped` juga datang terlambat
        // dari sesi inject yang baru tertutup; tampilan mode tunggal yang dibuka sesudah Multi berhenti tak ikut ditutup.
        if (deviceWeb?.target()?.kind === 'multi') deviceWeb.closeFor('mode');
        terminal?.closeWhere((target) => target.kind === 'multi');
      },
      onStarted: () => {
        deviceWeb?.closeFor('mode');
        // Terminal router tidak ditahan oleh batch.
        terminal?.closeWhere((target) => target.kind !== 'router');
      },
    });
    // `stopQueue` membatalkan yang antre dan menunggu coba ulang; yang sedang di-inject diselesaikan.
    stopMultiAuto = () => {
      void multiHost.handle('multiSetAutoInject', [false]);
      void multiHost.handle('multiStopQueue', []);
    };

    // Jaringan komputer: angka yang diharapkan dari bundel aktif; keadaan penahannya diteruskan ke mesin Multi, dan gerbang
    // `injectRun` membaca layanan yang sama (ipc.ts).
    const networkService = createNetworkService({
      readNetwork: () => readNetwork(),
      applyIp,
      ping: async (host) => (await pingOnce(host, 1000)).ok,
      settings,
      expected: () => {
        const bundle = clBundles.peek()?.settings;
        return bundle
          ? {
              computerIp: bundle.network.computerIp,
              prefixLength: bundle.network.prefixLength,
              routerIp: bundle.router.ip,
            }
          : null;
      },
      now: () => Date.now(),
    });
    network = networkService;
    multiHost.setNetworkHold(networkService.heldReason());
    networkService.onChange((status) => {
      multiHost.setNetworkHold(status.held);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(NETWORK_CHANGE_EVENT, status);
      }
    });

    // Router jump, hanya-baca (fase 5a): sandi router dibaca dari bundel aktif tiap pemeriksaan dan hanya masuk ke satu
    // header `Authorization`; ke renderer hanya `RouterStatus` (tanpa sandi).
    const routerService = createRouterService({
      probe: probeRouter,
      // Adapter QC siap = minta penemuan lewat adapter itu (cepat); belum = dengar pasif.
      listen: (options) => {
        const adapter = networkService.adapter();
        return listenMndp({
          ...options,
          ...(adapter ? { discover: { bindAddress: adapter.ip } } : {}),
        });
      },
      bundle: () => {
        const loaded = clBundles.peek();
        return loaded
          ? {
              routerIp: loaded.settings.router.ip,
              username: loaded.settings.router.username,
              password: loaded.settings.router.password,
              routerHash: loaded.manifest.routerHash,
              files: bundleRouterFiles(loaded.manifest),
              number: loaded.number,
            }
          : null;
      },
      networkReady: () => {
        const s = networkService.status();
        return s.verdict.kind === 'ok' || s.bypassed;
      },
      // Pemeriksaan router ditunda selama inject tunggal ATAU mode Multi berjalan (spek 5.2).
      injecting: () => multiHost.isRunning() || (ipcHandle?.isSingleInjecting() ?? false),
      windowVisible: () =>
        mainWindow !== null &&
        !mainWindow.isDestroyed() &&
        mainWindow.isVisible() &&
        !mainWindow.isMinimized(),
      now: () => Date.now(),
      credentialStore: routerCredentials,
      rotateCredential: attemptCredentialRotation,
      // C1 (perbaikan final putaran whole-branch, review akhir): penulisan penanda `qc-state` DIAM-DIAM saat
      // konfigurasi SUDAH cocok tapi penanda basi/hilang -- I/O nyata yang SAMA dengan jalur manual
      // `routerSyncBackupAndApply` (`ipc.ts`), disuntik sama seperti `probe`/`listen`/`rotateCredential` di atas.
      readAndDiff,
      writeMarker,
      readBridgePortBridges,
      routerSyncOptionsOf: (bundle) => {
        const loaded = clBundles.peek();
        if (!loaded || loaded.number !== bundle.number) return null;
        return routerSyncOptionsFromBundle(loaded);
      },
      // I-1 (re-review putaran 2, menggantikan `routerBusy` baca-saja): klaim/lepas `routerApplyInFlight` SAMA
      // yang dipakai dialog "Terapkan..." manual (`routerSyncBackupAndApply`, `ipc.ts`) -- bukan `isInjecting()`
      // (lihat dokumentasinya di `ipc.ts`). Sama persis `injecting` di atas, `ipcHandle` belum ada saat opsi ini
      // dibangun, hanya saat FUNGSI ini DIPANGGIL belakangan (pola yang sama): tanpa `ipcHandle` (semestinya tak
      // terjadi -- `registerIpc` dipanggil lebih dulu, lihat urutan di bawah), gagal tertutup (`false` = tak
      // mengklaim, batalkan; `release` tak melakukan apa pun).
      acquireRouterWrite: () => ipcHandle?.acquireRouterWrite() ?? false,
      releaseRouterWrite: () => ipcHandle?.releaseRouterWrite(),
    });
    router = routerService;
    routerService.onChange((status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(ROUTER_CHANGE_EVENT, status);
      }
    });
    // Hanya perubahan verdict jaringan (atau pintasannya) yang membatalkan pemeriksaan router yang berjalan.
    let lastNetworkKey = networkInputKey(networkService.status());
    networkService.onChange((status) => {
      const key = networkInputKey(status);
      if (key === lastNetworkKey) return;
      lastNetworkKey = key;
      routerService.networkChanged();
    });

    // Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan): pindah port aktif ke router jump tanpa
    // colok-cabut kabel. Gagal buka berkas rotasi TIDAK menutup aplikasi (Country Lock/inject tetap harus
    // jalan; sama filosofinya dengan `draft`/`multiEvents` di atas) -- berdegradasi diam-diam ke penyimpan
    // kandidat/jurnal kosong (rotasi tetap berfungsi, hanya tanpa kandidat tersimpan dan tanpa deteksi drift
    // lintas-restart; berkas tak dihapus).
    let rotationStore: ReturnType<typeof openRotationStore>;
    try {
      rotationStore = openRotationStore(join(userData, 'router-rotation.db'));
    } catch (error) {
      console.error(
        '[rotation] gagal membuka router-rotation.db, berdegradasi tanpa kandidat/jurnal tersimpan:',
        String(error).slice(0, 200),
      );
      rotationStore = {
        candidates: { get: () => null, set: () => undefined },
        journal: { get: () => null, set: () => undefined, clear: () => undefined },
        close: () => undefined,
      };
    }
    // G3: cocokkan tiap entri `listBridgeHosts` dengan MAC adaptor Ethernet AKTIF komputer dari
    // `networkService.status().verdict.adapterMac` (SUDAH dibaca fase 3 -- JANGAN membaca ulang dari OS di
    // sini). Tak ketemu/gagal baca/tanpa adaptor terkonfirmasi -> null.
    const computerPort = async (options: ProbeRouterOptions): Promise<string | null> => {
      const mac = networkService.status().verdict.adapterMac;
      if (!mac) return null;
      const result = await listBridgeHosts(options);
      if (!result.ok) return null;
      const found = result.hosts.find((host) => macKey(host.mac) === macKey(mac));
      return found?.interface ?? null;
    };
    const rotationService = createRotationService({
      rest: {
        listInterfaces,
        listPortConflicts,
        listBridgePorts,
        addBridgePort,
        removeBridgePort,
        clearArp,
        listBridgeHosts,
      },
      store: rotationStore,
      // `canWriteRouter()` (task 6, dibangun di atas `routerSyncBusy()` SUDAH ADA): cek-dulu-klaim-belakangan,
      // bukan predikat baru yang hanya memeriksa inject. `ipcHandle` belum ada saat opsi ini dibangun, sama
      // seperti `acquireRouterWrite`/`releaseRouterWrite` di atas -- hanya saat FUNGSI ini dipanggil belakangan.
      tryAcquire: () => ipcHandle?.canWriteRouter() ?? false,
      release: () => ipcHandle?.releaseRouterWrite(),
      computerPort,
    });
    const modeService = createModeService({
      store: rotationStore,
      tryAcquire: () => ipcHandle?.canWriteRouter() ?? false,
      release: () => ipcHandle?.releaseRouterWrite(),
      computerPort,
      computerArp: readArp,
    });
    const setupService = createSetupService({
      tryAcquire: () => ipcHandle?.canWriteRouter() ?? false,
      release: () => ipcHandle?.releaseRouterWrite(),
      blank: {
        adapter: () => networkService.adapter(),
        discover: (bindAddress, routerIp) => discoverBlank({ bindAddress, routerIp }),
        macTelnet: runMacTelnet,
      },
    });
    const portSetup = createPortSetup({
      adapter: () => networkService.adapter(),
      discover: (bindAddress, routerIp) => discoverBlank({ bindAddress, routerIp }),
      macTelnet: runMacTelnet,
      router: () => clBundles.peek()?.settings.router ?? null,
      tryAcquire: () => ipcHandle?.canWriteRouter() ?? false,
      release: () => ipcHandle?.releaseRouterWrite(),
    });
    const currentSetupGoal = () => {
      const loaded = clBundles.peek();
      return loaded ? (setupGoalOf(loaded.settings) ?? 'unsupported-bundle') : 'no-bundle';
    };
    preflightWith = createInjectPreflight({
      bundle: () => clBundles.peek(),
      optionsOf: routerOptionsOf,
      preflight: modeService.preflight,
    });

    // `resolveRouterKey` (keputusan pemilik 2026-12-14, mengoreksi "Catatan Implementer butir 3" 2026-12-13):
    // routerKey = SERIAL NUMBER routerboard (`sn:<serial>`), BUKAN `identity::board` -- unik per UNIT FISIK,
    // sedangkan `identity` bisa diganti admin kapan saja dan `board` cuma nama model, sehingga dua router
    // baru-dari-pabrik model sama (identity default "MikroTik") bisa berbagi KEDUANYA dan tabrakan. Ini sejalan
    // dengan spek asli (`2026-12-10-country-lock-router-fase-6-design.md` §4/§5.7, G2: "identitas router
    // (MAC/serial)") yang sudah menyebut serial sebagai opsi utama sejak awal; implementasi 2026-12-13 sempat
    // menyimpang ke `identity::board` sebagai skema utama, diperbaiki di sini. Fallback `ib:<identity>::<board>`
    // HANYA untuk router yang tak melaporkan serial (CHR/non-RouterBoard) -- prefiks `sn:`/`ib:` memisahkan dua
    // namespace kunci secara eksplisit (tak pernah ambigu satu sama lain). BUKAN alamat IP. SENGAJA tanpa cache:
    // router lain dapat menempati IP yang sama, jadi kunci selalu dibaca dari probe segar (cache lama tak pernah
    // dibaca dan dibuang pada review PR 217-221); probe gagal = `null`.
    const resolveRouterKey = async (options: ProbeRouterOptions): Promise<string | null> => {
      const probe = await probeRouter(options);
      if (!probe.ok) return null;
      const key = probe.facts.serialNumber
        ? `sn:${probe.facts.serialNumber}`
        : `ib:${probe.facts.identity ?? ''}::${probe.facts.board}`;
      return key;
    };
    const resolveOptions = async (
      loaded: LoadedBundle,
    ): Promise<{ options: ProbeRouterOptions; routerKey: string } | null> => {
      const options = routerOptionsOf(loaded);
      const routerKey = await resolveRouterKey(options);
      return routerKey ? { options, routerKey } : null;
    };
    const currentRouterOptions = async (): Promise<ProbeRouterOptions | null> => {
      const loaded = clBundles.peek();
      if (!loaded) return null;
      const resolved = await resolveOptions(loaded);
      return resolved ? resolved.options : null;
    };
    const currentBundleOptions = async (
      brandId: string,
    ): Promise<{ options: ProbeRouterOptions; routerKey: string; bridgeName: string } | null> => {
      const loaded = clBundles.peek();
      if (!loaded) return null;
      const profile = loaded.settings.profiles.find((p) => p.brandId === brandId);
      if (!profile) return null;
      const resolved = await resolveOptions(loaded);
      return resolved ? { ...resolved, bridgeName: profile.modes.single.interfaceBridge } : null;
    };

    const currentModeOptions = async (brandId: string, mode: RouterMode) => {
      const loaded = clBundles.peek();
      const goal = loaded && modeGoalOf(loaded.settings, brandId, mode);
      if (!goal) return null;
      const resolved = await resolveOptions(loaded);
      return resolved ? { ...resolved, goal } : null;
    };

    // Penampil halaman web perangkat di dalam jendela utama. URL SELALU dari sini (bundel aktif atau snapshot Multi) lewat
    // `resolveDeviceTarget`; renderer hanya menyebut sasaran dan kotak letak. Tampilannya tanpa preload di partisi sendiri.
    deviceWeb = createDeviceWebHost({
      openExternal: (url) => shell.openExternal(url),
      createView: (host) => {
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Jendela belum siap');
        return createElectronDeviceView(mainWindow, host);
      },
      resolve: (target) =>
        resolveDeviceTarget({
          target,
          profiles: clBundles.peek()?.settings.profiles ?? null,
          multiDevice: (mac) => multiHost.webTarget(mac),
        }),
      zoomFactor: () => mainWindow?.webContents.getZoomFactor() ?? 1,
      contentSize: () => {
        const [width, height] = mainWindow?.getContentSize() ?? [0, 0];
        return { width: width ?? 0, height: height ?? 0 };
      },
      focusMain: () => {
        // Hanya bila jendela ini sedang dipakai: penampil dibuka ulang otomatis dan tak boleh merebut fokus aplikasi lain.
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
          mainWindow.webContents.focus();
        }
      },
      emit: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(DEVICE_WEB_CHANGE_EVENT, status);
        }
      },
      // Tak dibuka selama inject tunggal berjalan, atau baris Multi itu sedang inject.
      blocked: (target) =>
        target.kind === 'single'
          ? (ipcHandle?.isSingleInjecting() ?? false)
          : multiHost.isDeviceInjecting(target.mac),
    });

    terminal = createTerminalHost({
      resolve: (target) =>
        resolveTerminalTarget(target, {
          router: () => {
            const loaded = clBundles.peek();
            return loaded ? routerOptionsOf(loaded) : null;
          },
          profiles: () => clBundles.peek()?.settings.profiles ?? [],
          multiDevice: (mac) => multiHost.webTarget(mac),
          candidates: (base) => credentialPool.candidates(base),
          touch: (id) => credentialPool.touch(id),
          remembered: rememberedCredentials,
          mac: (host) => deviceMac(clBundles.peek()?.settings, host, readArp),
        }),
      blocked: (target) =>
        target.kind === 'single'
          ? (ipcHandle?.isSingleInjecting() ?? false)
          : target.kind === 'multi' &&
            (multiHost.isDeviceInjecting(target.mac) || multiHost.hasOpenSession(target.mac)),
      emitData: (id, data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(TERMINAL_DATA_EVENT, { id, data });
        }
      },
      emitStatus: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(TERMINAL_STATUS_EVENT, status);
        }
      },
    });

    // Pengendali pembaruan (diisi `startAppUpdate`, sesudah registerIpc): kanal `app.update` memakainya; null = tak aktif
    // (tak terkemas, tanpa kunci rilis, `--smoke`).
    let appUpdater: AppUpdater | null = null;
    ipcHandle = registerIpc({
      ipcMain,
      bundles: clBundles,
      bundleSync: clSync,
      multi: multiHost,
      remembered: rememberedCredentials,
      computerArp: readArp,
      credentials: {
        add: (cred) => multiHost.addCredential(cred),
        addScan: (entry) => multiHost.addScanned(entry),
        count: () => credentialPool.count(),
        candidates: (base) => credentialPool.candidates(base),
        touch: (id) => credentialPool.touch(id),
        report: (id, password, result, serial, username) =>
          credentialPool.report(id, password, result, serial, username),
        nextAlternative: (tried) => credentialPool.nextAlternative(tried),
        list: async () => credentialPool.list(),
        update: async (id, cred) => credentialPool.update(id, cred),
        remove: async (id) => credentialPool.remove(id),
        pairs: (id) => credentialPool.pairs(id),
        holdSingleAttempt: (id) => credentialPool.holdSingleAttempt(id),
        releaseSingleAttempt: () => credentialPool.releaseSingleAttempt(),
      },
      network: networkService,
      router: routerService,
      deviceWeb,
      terminal,
      ocrLink: ocrLinkIdentity,
      // Terapkan selisih router jump, langkah 3 (jembatan v18): I/O nyata (REST, cadangan berkas) disuntik sama
      // seperti `fetchHostKey`/`runInject` di bawah; `ipc.ts` sendiri sengaja bebas Electron.
      routerSync: {
        readAndDiff,
        syncFiles: (options) =>
          syncRouterFiles({
            ...options,
            readBlob: (sha256) => clStore.readBlob(sha256),
            onProgress: (progress) => {
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send(ROUTER_FILES_PROGRESS_EVENT, progress);
              }
            },
          }),
        applyPlan,
        writeBackup: writeRouterBackup,
        // Langkah 4 (G1): mode-detection (`readBridgePortBridges`) dan penulisan penanda `qc-state`
        // (`writeMarker`) -- I/O REST nyata, disuntik sama seperti `applyPlan`/`writeRouterBackup` di atas.
        readBridgePortBridges,
        writeMarker,
        userDataDir: userData,
        emitProgress: (done, remaining) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(ROUTER_SYNC_PROGRESS_EVENT, { done, remaining });
          }
        },
      },
      // Rotasi interface Mode Tunggal (jembatan v19, fase 6 potongan).
      rotationService,
      currentRouterOptions,
      currentBundleOptions,
      modeService,
      currentModeOptions,
      setupService,
      currentSetupGoal,
      portSetup,
      injectPreflight,
      ping: pingOnce,
      readDeviceInfo,
      readRouterInfo,
      fetchHostKey,
      runInject: runInjectDetailed,
      pending,
      draft,
      auth: {
        status: () => flow.status(),
        start: () => flow.start(),
        logout: () => flow.logout(),
        requestAccess: () => flow.requestAccess(),
      },
      injectEvents,
      emitInjectActive: (active) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(INJECT_ACTIVE_EVENT, active);
        }
      },
      emitProgress: (event) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(INJECT_PROGRESS_EVENT, event);
        }
        router?.injectionChanged();
        // Inject tunggal berjalan: penampil perangkat itu disembunyikan proses utama sendiri (tak hanya oleh renderer).
        deviceWeb?.refreshBlocked();
        terminal?.refreshBlocked();
      },
      catalog: {
        snapshot: () => {
          const stored = catalogStore.read();
          return stored ? { catalog: stored.catalog, syncedAt: stored.syncedAt } : null;
        },
        status: () => catalog.status(),
        refresh: () => catalog.refresh(),
      },
      ui: {
        reload: async () => {
          // Tidak berbuat apa-apa saat inject ATAU apply router (K13, perbaikan final putaran whole-branch, nama
          // eksplisit "ui.reload" pada keputusan): memuat ulang akan memutus tampilan sesi (dan membuang dialog
          // "Terapkan konfigurasi router" bila sedang terbuka) persis seperti saat inject berjalan.
          if (ipcHandle?.isInjecting() || ipcHandle?.isRouterApplying()) return false;
          bundles.applyReady();
          mainWindow?.webContents.reloadIgnoringCache();
          return true;
        },
      },
      app: {
        version: () => app.getVersion(),
        download: async (expectedVersion) =>
          appUpdater
            ? appUpdater.download(expectedVersion)
            : {
                status: 'unavailable' as const,
                message: 'Pembaruan otomatis tidak aktif di instalasi ini',
              },
        install: () =>
          appUpdater?.installNow() ?? {
            status: 'unavailable' as const,
            message: 'Pembaruan otomatis tidak aktif di instalasi ini',
          },
        state: () => appUpdater?.state() ?? { status: 'idle' as const },
        reportUnsaved: (next) => {
          report = next;
        },
        update: async (expectedVersion) =>
          appUpdater
            ? appUpdater.updateNow(expectedVersion)
            : {
                status: 'unavailable' as const,
                message: 'Pembaruan otomatis tidak aktif di instalasi ini',
              },
        check: async () =>
          appUpdater
            ? appUpdater.check()
            : {
                status: 'unavailable' as const,
                message: 'Pembaruan otomatis tidak aktif di instalasi ini',
              },
        openDownloads: async () => {
          // Pembaruan beta selalu dari staging, apa pun server yang dipilih.
          const url = downloadsPageUrl(IS_BETA ? BETA_SERVERS.staging : settings.get().serverUrl);
          if (url === null) throw new Error('alamat server tidak sah');
          await shell.openExternal(url);
        },
      },
      // Inject tunggal baru ditandai berjalan (sebelum bundel/host key diproses dan sebelum progres pertama): penampil
      // perangkat itu langsung disembunyikan.
      onInjectStart: () => {
        router?.injectionChanged();
        deviceWeb?.refreshBlocked();
        terminal?.refreshBlocked();
      },
      onInjectIdle: () => {
        router?.injectionChanged();
        deviceWeb?.refreshBlocked();
        promoteIdleBundle();
        gate.notifyIdle();
      },
      // Perbaikan final putaran whole-branch: `routerSyncBackupAndApply` selesai (sukses/gagal/melempar) juga
      // melepas hal-hal yang DIGERBANGI `isRouterApplying()` di tempat lain pada berkas ini -- deep-link
      // `qc://`/handoff yang tiba SELAMA apply berjalan ditahan `reload-gate` (K13) dan HANYA `gate.notifyIdle()`
      // yang melepasnya, dan promosi bundel yang ditahan `createBundleSession.isBusy` dilepas `promoteIdleBundle()`.
      // SENGAJA TANPA panggilan `router?.injectionChanged` ATAU penampil-web-perangkat (beda dari `onInjectIdle`
      // di atas): keduanya hanya bereaksi pada status inject/Multi (spek 5.2), yang TIDAK ikut `isRouterApplying`
      // -- memanggilnya di sini murni tak berbuat apa-apa.
      onRouterApplyIdle: () => {
        promoteIdleBundle();
        gate.notifyIdle();
      },
      isTrustedSender: (event) => isAppUrl(event.senderFrame?.url ?? ''),
    });

    mainWindow = createMainWindow({
      // Beta: server aktif selalu terlihat di bilah judul dan taskbar.
      ...(betaServer
        ? { title: `${APP_TITLE} · ${betaServer === 'production' ? 'PRODUCTION' : 'Staging'}` }
        : {}),
      preloadPath: PRELOAD_PATH,
      route: initialRoute,
      iconPath: devIconPath(),
      blockReload: () => gate.isReloadBlocked(),
      // Tanpa token, `syncBackground` di bawah tetap menampilkannya.
      show: !resumeHidden,
    });
    // Halaman baru atau proses mati: tak ada lagi isian di sana (halaman baru melapor ulang sendiri).
    const resetUnsaved = (): void => {
      report = NOTHING;
    };
    mainWindow.webContents.on('did-navigate', resetUnsaved);
    mainWindow.webContents.on('render-process-gone', resetUnsaved);
    mainWindow.webContents.on('destroyed', resetUnsaved);
    mainWindow.on('closed', () => {
      deviceWeb?.closeFor('quit');
      terminal?.closeWhere(() => true, true);
      mainWindow = null;
    });
    // Penampil ikut ditutup saat halaman utama dinavigasi (muat ulang, ganti rute lewat muat penuh) atau prosesnya mati;
    // navigasi di dalam dokumen (router klien) tidak menutupnya.
    mainWindow.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) deviceWeb?.closeFor('navigation');
    });
    // Terminal ikut ditutup saat UI dimuat ulang atau crash, dan saat jendela hancur.
    mainWindow.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) terminal?.closeWhere(() => true);
    });
    mainWindow.webContents.on('render-process-gone', () => terminal?.closeWhere(() => true, true));
    mainWindow.webContents.on('destroyed', () => terminal?.closeWhere(() => true, true));
    mainWindow.webContents.on('render-process-gone', () => deviceWeb?.closeFor('crash'));
    mainWindow.webContents.on('destroyed', () => deviceWeb?.closeFor('quit'));

    // Notifikasi latar (Web Push tidak tersedia di Electron; keputusan pemilik 2026-11-16): selama masuk, aliran
    // SSE dari server menjadi notifikasi OS dan menutup jendela hanya menyembunyikannya ke tray.
    const contents = mainWindow.webContents;
    // Penjaga `beforeunload` di halaman diam-diam membatalkan tutup/muat ulang. Sesudah diputuskan, jangan.
    let unloadAllowed = false;
    contents.on('will-prevent-unload', (event) => {
      if (quitting || unloadAllowed) event.preventDefault();
    });
    /** Renderer macet tak boleh menahan penutupan: paling lama 5 dtk. */
    const reloadUi = async (): Promise<boolean> => {
      unloadAllowed = true;
      let timer: NodeJS.Timeout | undefined;
      const loaded = new Promise<boolean>((done) => {
        contents.once('did-finish-load', () => done(true));
        timer = setTimeout(() => done(false), 5000);
      });
      contents.reloadIgnoringCache();
      const ok = await loaded;
      clearTimeout(timer);
      unloadAllowed = false;
      return ok;
    };
    const stopActivities = createStopper({
      state: activityState,
      refuseInjects: (on) => ipcHandle?.refuseInjects(on),
      announce: (stopping) => {
        if (!contents.isDestroyed()) contents.send(APP_STOPPING_EVENT, stopping);
      },
      stopWork: () => {
        ipcHandle?.cancelInjects();
        if (multiHost.isRunning()) void multiHost.handle('multiStop', []);
        terminal?.closeWhere(() => true);
      },
      reload: reloadUi,
      resetReport: () => {
        report = NOTHING;
      },
      delay: (ms) => new Promise((done) => setTimeout(done, ms)),
    });
    const showMessage = (options: Electron.MessageBoxOptions) =>
      mainWindow && !mainWindow.isDestroyed()
        ? dialog.showMessageBox(mainWindow, options)
        : dialog.showMessageBox(options);
    const closeGuard = createCloseGuard({
      state: activityState,
      updateReady: () => appUpdater?.state().status === 'ready',
      ask: async (prompt) => {
        focusWindow();
        const result = await showMessage({
          type: 'warning',
          title: 'Tutup QC App?',
          message: prompt.message,
          detail: prompt.detail,
          buttons: prompt.choices.map((choice) => choice.label),
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        return prompt.choices[result.response]?.id ?? 'cancel';
      },
      stop: stopActivities,
      stopFailed: (reason) => {
        void showMessage({
          type: 'warning',
          title: APP_TITLE,
          message: `${
            reason === 'timeout' ? 'Kegiatan belum berhenti' : 'Ada kegiatan baru saat menghentikan'
          }, jadi jendela tidak ditutup. Coba tutup lagi nanti.`,
          buttons: ['OK'],
        });
      },
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
    });
    const tray = createTrayController({
      openWindow: focusWindow,
      quit: () => closeGuard.request(() => app.quit()),
      iconPath: devIconPath(),
    });
    const notifier = createNotifier({
      supported: notificationsSupported,
      // Jendela terlihat, tidak terminimalkan, dan fokus: lonceng sudah berubah seketika, popup OS dilewati.
      isWindowFocused: () =>
        mainWindow !== null &&
        !mainWindow.isDestroyed() &&
        mainWindow.isVisible() &&
        !mainWindow.isMinimized() &&
        mainWindow.isFocused(),
      show: showOsNotification,
      focusWindow,
      openPath: (path) => gate.loadUnlessDirty(`${APP_ORIGIN}${path}`),
    });
    const stream = createNotificationStream({
      serverUrl: () => settings.get().serverUrl,
      token: () => tokens.get()?.token ?? null,
      fetchImpl: net.fetch as typeof fetch,
      onNotice: (notice) => {
        notifier.handle(notice);
        // Lonceng di header ikut berubah seketika (sinyal tanpa muatan; renderer memuat ulang lewat API).
        forwardNotificationsChanged(mainWindow);
      },
      onSignedOut: () => emitAuth(flow.status()),
      onUnauthorized: (used) => {
        // Hanya bila MASIH token yang dipakai (401 terlambat dari token lama tak boleh mengeluarkan login baru).
        if (tokens.get()?.token === used) {
          tokens.clear();
          emitAuth(flow.status());
        }
      },
    });
    function syncBackground(): void {
      if (quitting) return;
      if (tokens.get()) {
        stream.start();
        tray.show();
      } else {
        stream.stop();
        tray.destroy();
        // Jendela yang tersembunyi di tray tak boleh tertinggal tanpa ikon: tampilkan agar layar login terlihat.
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) focusWindow();
      }
    }
    let trayHinted = false;
    const finishClose = (): void => {
      // Tanpa login tak ada tray: menutup jendela = keluar.
      if (!tokens.get()) {
        app.quit();
        return;
      }
      mainWindow?.hide();
      // Pembaruan terunduh: pasang senyap sekarang, lalu aplikasi jalan lagi tersembunyi.
      if (appUpdater?.installOnClose()) return;
      if (!trayHinted) {
        trayHinted = true;
        tray.hint(
          'QC App tetap berjalan',
          'Notifikasi tetap diterima. Klik ikon ini untuk membuka kembali.',
        );
      }
    };
    mainWindow.on('close', (event) => {
      if (quitting) return;
      if (!tokens.get() && closeGuard.idle()) return;
      event.preventDefault();
      closeGuard.request(finishClose);
    });
    mainWindow.on('session-end', () => {
      quitting = true;
    });
    app.on('will-quit', () => {
      deviceWeb?.closeFor('quit');
      terminal?.closeWhere(() => true, true);
      networkService.stop();
      routerService.stop();
      stream.stop();
      tray.destroy();
      flow.dispose();
      // Menghentikan engine Multi (abort inject berjalan) sebelum penyimpanan peristiwa ditutup.
      multiHost.dispose();
      pending.close();
      draft.close();
      multiEvents.close();
      injectEvents.close();
      rotationStore.close(); // Minor, review akhir: lupa ditutup saat shutdown (pola sama dengan tiga di atas)
    });
    syncBackground();
    // Pemeriksaan jaringan komputer dimulai di urutan start-up, setelah semuanya terpasang (jembatan, jendela, bundel);
    // bukan di `emitAuth`, yang jalan tiap status login berubah.
    networkService.start();
    routerService.start();

    // Pemulihan UI: muat berhasil mereset hitungan; dua kegagalan berturut-turut kembali ke bundel
    // sebelumnya lalu ke UI dasar (dan memuat ulang).
    const announceReady = (): void => {
      const uiVersion = bundles.readyVersion();
      if (uiVersion && !contents.isDestroyed()) {
        contents.send(UI_UPDATE_READY_EVENT, { uiVersion });
      }
    };
    // `did-finish-load` hanya berarti index.html terkirim. UI dianggap sehat bila akar web (#app)
    // terisi dalam batas waktu; bundel yang rusak secara logika (layar kosong) tak pernah mengisinya,
    // lalu `markLoadFailed()` menjalankan rantai pemulihan (dua kali gagal -> previous -> dasar).
    const recover = (): void => {
      if (bundles.markLoadFailed() !== 'none') gate.load(`${APP_ORIGIN}${initialRoute}`);
    };
    const probe = createRenderProbe({
      check: async () =>
        !contents.isDestroyed() && (await contents.executeJavaScript(ROOT_FILLED_SCRIPT)) === true,
      onOk: () => {
        bundles.markLoadOk();
        announceReady();
      },
      onFailed: () => {
        if (!contents.isDestroyed()) recover();
      },
      intervalMs: RENDER_PROBE_INTERVAL_MS,
      timeoutMs: RENDER_PROBE_TIMEOUT_MS,
    });
    contents.on('did-start-loading', () => probe.cancel());
    contents.on('did-finish-load', () => {
      if (isAppUrl(contents.getURL())) probe.start();
    });
    mainWindow.on('closed', () => probe.cancel());
    contents.on('did-fail-load', (_event, errorCode, _description, _url, isMainFrame) => {
      // -3 = navigasi dibatalkan (bukan kegagalan muat).
      if (!isMainFrame || errorCode === -3) return;
      recover();
    });

    // Pemeriksaan pembaruan UI: saat dibuka, saat jendela fokus (jarak >= 10 menit), dan tiap menit selama terlihat.
    let lastCheck = 0;
    const runCheck = async (minGapMs: number): Promise<void> => {
      if (Date.now() - lastCheck < minGapMs) return;
      lastCheck = Date.now();
      try {
        const result = await bundles.checkForUpdate();
        if (result.status === 'ready') announceReady();
      } catch {
        // Pemeriksaan tak boleh menjatuhkan aplikasi.
      }
    };
    void runCheck(0);
    // Setiap respons API membawa id build web server (`X-QC-Build`): bila beda dari id UI yang sedang dipakai
    // (`build-id.txt` di akar aktif), server sudah punya versi baru, jadi periksa bundel UI sekarang, tanpa menunggu jam
    // berikutnya. Sekali per id server (id yang sama tak memicu ulang walau bundel baru belum diterapkan); renderer
    // memasangnya sendiri begitu aman (`useAutoUiReload`), tak pernah saat inject (`isBusy`).
    let lastServerBuild = '';
    onServerBuild = (id) => {
      if (id === lastServerBuild) return;
      lastServerBuild = id;
      let current = '';
      try {
        current = readFileSync(join(bundles.activeRoot(), BUILD_ID_FILE), 'utf8').trim();
      } catch {
        // UI tanpa penanda (lebih lama dari fitur ini): anggap berbeda.
      }
      if (current !== id) void runCheck(0);
    };
    mainWindow.on('focus', () => void runCheck(10 * 60 * 1000));
    // Manifest ber-ETag (304 bila sama): cukup murah untuk diperiksa tiap menit selama jendela terlihat, supaya tampilan
    // baru terpasang segera sesudah server berganti (keputusan pemilik 2026-12-24).
    setInterval(() => {
      if (mainWindow?.isVisible() && !mainWindow.isMinimized()) void runCheck(0);
    }, UI_POLL_MS).unref();
    // Sinkron katalog Tipe offline: saat dibuka, saat jendela fokus (jarak >= 30 dtk), tiap menit selama jendela terlihat,
    // dan tiap jam selama tersembunyi (keputusan pemilik 2026-12-27). `refresh` tak
    // pernah melempar dan tanpa token (build tanpa katalog) tak menyentuh jaringan.
    let lastCatalog = 0;
    const runCatalog = (minGapMs: number): void => {
      if (Date.now() - lastCatalog < minGapMs) return;
      lastCatalog = Date.now();
      void catalog.refresh();
    };
    runCatalog(0);
    mainWindow.on('focus', () => runCatalog(30 * 1000));
    setInterval(() => runCatalog(0), 60 * 60 * 1000).unref();
    // Bundel Country Lock: diperiksa saat dibuka, saat jendela fokus, dan tiap menit selama jendela terlihat, supaya
    // bundel baru sampai tanpa membuka ulang aplikasi. Manifest (juga 304) dan unduhan berbagi batas 600 permintaan per
    // 10 menit per IP: 30 komputer di satu jaringan memakai sekitar 300, sisanya untuk unduhan. "Halaman dibuka"
    // ditangani renderer lewat `bundle.sync()` tanpa `force`, sehingga jarak minimum 30 dtk mesin sinkron berlaku; hanya
    // tombol manual yang memakai `force`. `refresh` tak pernah melempar; tanpa token tak menyentuh jaringan.
    void clSync.refresh();
    mainWindow.on('focus', () => void clSync.refresh({ quiet: true }));
    // Jendela yang ditutup hanya sembunyi ke tray: menampilkannya lagi = aplikasi dibuka kembali, jadi bundel yang menunggu
    // dipakai (selama masih sibuk tetap menunggu).
    mainWindow.on('show', () => {
      // Pasang-saat-ditutup yang gagal membiarkan aplikasi hidup: jendela dibuka lagi = penanda tak berlaku.
      clearRelaunchMarker(relaunchMarker);
      try {
        clBundles.apply();
      } catch {
        // Dicoba lagi pada pemakaian berikutnya.
      }
    });
    setInterval(() => {
      if (mainWindow?.isVisible() && !mainWindow.isMinimized()) {
        void clSync.refresh({ quiet: true });
        runCatalog(0);
      }
    }, BUNDLE_POLL_MS).unref();
    // Pembaruan otomatis aplikasi (spek desktop 5.5, rencana bagian 4): hanya aplikasi terkemas (bukan smoke) dengan kunci
    // rilis tertanam dan alamat server sah. Alamat server yang diubah pengguna berlaku setelah aplikasi dimulai ulang.
    const updateServerUrl = IS_BETA ? BETA_SERVERS.staging : settings.get().serverUrl;
    if (
      RELEASE_PUBLIC_KEY_PEM !== null &&
      shouldRunAppUpdater({
        isPackaged: app.isPackaged,
        smoke,
        smokeUi,
        serverUrl: updateServerUrl,
        publicKeyPem: RELEASE_PUBLIC_KEY_PEM,
      })
    ) {
      startAppUpdate({
        loadUpdater: loadAutoUpdater,
        configDir: join(userData, 'updater'),
        serverUrl: updateServerUrl,
        publicKeyPem: RELEASE_PUBLIC_KEY_PEM,
        installedVersion: app.getVersion(),
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        fetchImpl: net.fetch as typeof fetch,
        dialog: { showMessageBox: (options) => dialog.showMessageBox(options) },
        cacheBase: process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local'),
        onState: (state) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(APP_UPDATE_EVENT, state);
          }
        },
        installHold: () => installHoldOf(activityState()),
        restartHold: () => restartHoldOf(activityState()),
        markRelaunch: () => writeRelaunchMarker(relaunchMarker),
        clearRelaunch: () => clearRelaunchMarker(relaunchMarker),
        // Audit K13 (perbaikan final putaran whole-branch, nama eksplisit "restart auto-updater" pada
        // keputusan): GUARD -- tanpa ini auto-updater dapat memicu restart aplikasi SENDIRI (tanpa operator
        // memilih) di tengah `backupAndApply` menulis ke router nyata. `busyMessage` membedakan tekstual sebab
        // apply dari sebab inject biasa supaya operator tak salah paham.
        // Minor #3 (re-review putaran 2, putaran perbaikan 3): teks cabang `isRouterApplying()` diubah menjadi
        // NETRAL -- sejak Penting #1, flag ini dibagi jalur manual DAN silent-write C1 (`router/service.ts`), jadi
        // "penerapan konfigurasi router sedang berjalan" (menyiratkan operator menekan "Terapkan..." secara
        // sadar) tak selalu akurat; "menyinkronkan" benar untuk KEDUA kasus tanpa perlu membedakan sumbernya.
        // Sesi Multi yang menunggu perangkat juga sibuk: mulai ulang memutus sesinya.
        isBusy: () =>
          (ipcHandle?.isInjecting() ?? false) ||
          multiHost.isRunning() ||
          (ipcHandle?.isRouterApplying() ?? false),
        busyMessage: () => {
          if (ipcHandle?.isRouterApplying())
            return 'Perangkat sedang menyinkronkan konfigurasi router, tunggu selesai dulu';
          return multiHost.isRunning()
            ? 'Mode Multi sedang berjalan, hentikan dulu'
            : 'Inject sedang berjalan, tunggu selesai dulu';
        },
        log: (message) => console.log(`[pembaruan] ${message}`),
      })
        .then((controller) => {
          appUpdater = controller;
        })
        .catch((error) =>
          console.error(`[pembaruan] gagal dimulai: ${String(error).slice(0, 200)}`),
        );
    }
    for (const url of earlyAuthUrls.splice(0)) void flow.handleCallback(url);
    for (const handoff of earlyHandoffs.splice(0)) void handoffFlow.handle(handoff);
  });

  app.on('window-all-closed', () => app.quit());
}
