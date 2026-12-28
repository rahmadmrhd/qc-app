// Jendela utama: terisolasi penuh (contextIsolation + sandbox, tanpa Node di renderer) dan terkunci
// ke `app://qc`: navigasi ke origin lain dan jendela baru ditolak.

import { BrowserWindow, session } from 'electron';
import { APP_ORIGIN, isAppUrl } from './app-protocol';
import { APP_TITLE } from './channel';
import { allowPermissionCheck, allowPermissionRequest } from './permissions';
import { shouldBlockReloadKey } from './ui/reload-gate';
import { applyWindowShortcut, windowShortcutAction } from './window-shortcuts';

export interface WindowOptions {
  preloadPath: string;
  /** Rute awal, mis. `/country-lock`. */
  route: string;
  /** Ikon jendela saat pengembangan; terkemas = ikon exe. */
  iconPath?: string;
  /** `false` untuk smoke tanpa antarmuka. */
  show?: boolean;
  /** Pintasan muat ulang (F5, Ctrl+R) diblokir selama ini mengembalikan true (inject berjalan). */
  blockReload?: () => boolean;
  /** Judul selain bawaan (beta memuat nama server). */
  title?: string;
}

/** Judul jendela (taskbar, Alt+Tab); membedakan aplikasi ini dari PWA. */
export const WINDOW_TITLE = APP_TITLE;

/** Ukuran minimal jendela utama; di bawah ini tata letak ruang kerja Country Lock tidak muat. */
export const WINDOW_MIN = { width: 800, height: 560 } as const;

export function createMainWindow(opts: WindowOptions): BrowserWindow {
  const win = new BrowserWindow({
    title: opts.title ?? WINDOW_TITLE,
    width: 1280,
    height: 800,
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: opts.show ?? true,
    ...(opts.iconPath ? { icon: opts.iconPath } : {}),
    webPreferences: {
      preload: opts.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  // Menu bawaan Electron (View > Reload/Force Reload/DevTools) melewati penjaga muat ulang saat inject
  // berjalan; aplikasi tak memakainya, jadi dibuang (salin/tempel Chromium tetap jalan). Pintasan zoom dan F11 yang
  // ikut hilang dipulihkan di before-input-event di bawah (window-shortcuts.ts).
  win.removeMenu();

  // `<title>` halaman web sama dengan PWA; judul jendela tetap milik cangkang.
  win.on('page-title-updated', (event) => event.preventDefault());

  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const blockForeign = (event: { preventDefault(): void }, url: string): void => {
    if (!isAppUrl(url)) event.preventDefault();
  };
  contents.on('will-navigate', (event, url) => blockForeign(event, url));
  contents.on('will-redirect', (event, url) => blockForeign(event, url));
  contents.on('will-attach-webview', (event) => event.preventDefault());
  // Memuat ulang di tengah inject membuang hasilnya (serial tak tercatat, risiko inject ulang).
  contents.on('before-input-event', (event, input) => {
    if (shouldBlockReloadKey(input, opts.blockReload?.() ?? false)) {
      event.preventDefault();
      return;
    }
    // Zoom dan F11 (menu bawaan dibuang): hanya pintasan yang dikenali yang ditelan, sisanya sampai ke halaman.
    const action = windowShortcutAction(input);
    if (action === null) return;
    event.preventDefault();
    applyWindowShortcut(action, {
      getZoomLevel: () => contents.getZoomLevel(),
      setZoomLevel: (level) => contents.setZoomLevel(level),
      isFullScreen: () => win.isFullScreen(),
      setFullScreen: (flag) => win.setFullScreen(flag),
    });
  });

  void win.loadURL(`${APP_ORIGIN}${opts.route}`);
  return win;
}

/**
 * Tolak semua izin perangkat (lokasi, mikrofon, notifikasi web, dll.) KECUALI kamera untuk halaman `app://qc`: pemindai
 * serial dan foto bukti Catat Serial Number memakainya (`permissions.ts`).
 */
export function lockDownSession(): void {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const media = details as { mediaTypes?: readonly string[] };
    callback(
      allowPermissionRequest(permission, {
        requestingUrl: details.requestingUrl,
        isMainFrame: details.isMainFrame,
        mediaTypes: media.mediaTypes,
      }),
    );
  });
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin, details) =>
      allowPermissionCheck(permission, requestingOrigin, {
        mediaType: (details as { mediaType?: string }).mediaType,
      }),
  );
}
