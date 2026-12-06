// Tampilan Electron untuk penampil web perangkat. Halaman perangkat TIDAK dipercaya, jadi tampilan ini dibuat tanpa
// preload (tak ada jembatan), di partisi sendiri yang tidak persisten (bukan sesi aplikasi), dengan sandbox dan
// isolasi konteks, dan dikunci ke satu host. Perbandingan host ada di guards.ts; di sini hanya merakit pemanggilan.

import { type BrowserWindow, session, WebContentsView } from 'electron';
import { certAccepted, navigationAllowed, requestAllowed } from './guards';
import type { DeviceWebView } from './host';

// Tanpa awalan `persist:` = partisi di memori; cookie, cache, dan sandi tersimpan hilang dengan sesinya.
const PARTITION = 'device-web';

export function createElectronDeviceView(win: BrowserWindow, host: string): DeviceWebView {
  const ses = session.fromPartition(PARTITION);

  // Tanpa proksi sistem: perangkat ada di jaringan lokal dan lalu lintasnya tak boleh lewat proksi.
  void ses.setProxy({ mode: 'direct' });
  // Sertifikat perangkat biasanya ditandatangani sendiri: diterima hanya untuk host yang dilihat; selain itu verifikasi
  // bawaan (-3).
  ses.setCertificateVerifyProc((request, callback) => {
    callback(certAccepted(request.hostname, host) ? 0 : -3);
  });
  // Semua izin web (kamera, lokasi, notifikasi, ...) ditolak.
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  // Permintaan sumber daya ke host lain dibatalkan (tanpa kebocoran ke luar perangkat).
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !requestAllowed(details.url, host) });
  });
  // Unduhan dibatalkan.
  ses.on('will-download', (event) => event.preventDefault());

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const contents = view.webContents;
  contents.setAudioMuted(true);
  // Jendela baru dan autentikasi HTTP (dialog sandi) ditolak.
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('login', (event, _details, _authInfo, callback) => {
    event.preventDefault();
    callback();
  });
  // Navigasi dan pengalihan hanya ke host yang sama (http/https).
  contents.on('will-navigate', (event) => {
    if (!navigationAllowed(event.url, host)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!navigationAllowed(event.url, host)) event.preventDefault();
  });

  win.contentView.addChildView(view);
  view.setVisible(false);

  return {
    load: (url) => contents.loadURL(url),
    reload: () => contents.reload(),
    setBounds: (rect) => view.setBounds(rect),
    setVisible: (visible) => view.setVisible(visible),
    destroy: () => {
      try {
        win.contentView.removeChildView(view);
      } catch {
        // jendela sudah ditutup
      }
      if (!contents.isDestroyed()) contents.close();
      void ses.clearStorageData();
      ses.closeAllConnections().catch(() => undefined);
    },
    onEvent: (cb) => {
      contents.on('did-start-loading', () => cb({ type: 'loading' }));
      contents.on('did-finish-load', () => cb({ type: 'loaded' }));
      contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
        // -3 = dibatalkan (mis. navigasi baru menggantikan); bukan kegagalan.
        if (isMainFrame && code !== -3) cb({ type: 'failed' });
      });
      contents.on('render-process-gone', () => cb({ type: 'gone' }));
    },
  };
}
