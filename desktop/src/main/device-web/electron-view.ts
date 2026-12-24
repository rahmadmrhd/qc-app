// Tampilan Electron untuk penampil web perangkat. Halaman perangkat TIDAK dipercaya, jadi tampilan ini dibuat tanpa
// preload (tak ada jembatan), di partisi sendiri yang tidak persisten dan BARU untuk tiap tampilan (cookie, cache HTTP,
// autentikasi, dan service worker satu perangkat tak terbawa ke perangkat lain di IP yang sama), dengan sandbox dan
// isolasi konteks, dan dikunci ke satu host. Perbandingan host ada di guards.ts; di sini hanya merakit pemanggilan.

import { type BrowserWindow, session, WebContentsView } from 'electron';
import { handleWindowShortcut } from '../window-shortcuts';
import { certAccepted, navigationAllowed, requestAllowed } from './guards';
import type { DeviceWebView } from './host';

// Tanpa awalan `persist:` = partisi di memori; cookie, cache, dan sandi tersimpan hilang dengan sesinya. Nama baru tiap
// tampilan (partisi tak dapat dihapus dari proses, tetapi tak pernah dipakai ulang).
const PARTITION_PREFIX = 'device-web-';
let partitionCounter = 0;

export function createElectronDeviceView(win: BrowserWindow, host: string): DeviceWebView {
  partitionCounter += 1;
  const ses = session.fromPartition(`${PARTITION_PREFIX}${partitionCounter}`);

  // Tanpa proksi sistem: perangkat ada di jaringan lokal dan lalu lintasnya tak boleh lewat proksi. Pemuatan menunggu
  // pengaturan ini selesai (lihat `load`), jadi tak ada permintaan pertama yang lolos lewat proksi.
  const ready = ses.setProxy({ mode: 'direct' });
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
      // Penampil terbuka sendiri saat ping hijau: ketikan operator (sandi, serial) tak boleh pindah ke halaman perangkat.
      focusOnNavigation: false,
    },
  });
  const contents = view.webContents;
  contents.setAudioMuted(true);
  // Alamat lokal komputer tak bocor lewat kandidat ICE WebRTC (UDP di luar proksi dimatikan).
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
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
  // Zoom dan F11 tetap bekerja saat fokus di penampil (menu bawaan sudah dibuang): diterapkan ke jendela utama. Esc dan
  // tombol lain sampai ke halaman perangkat.
  contents.on('before-input-event', (event, input) => {
    const handled = handleWindowShortcut(input, {
      getZoomLevel: () => win.webContents.getZoomLevel(),
      setZoomLevel: (level) => win.webContents.setZoomLevel(level),
      isFullScreen: () => win.isFullScreen(),
      setFullScreen: (flag) => win.setFullScreen(flag),
    });
    if (handled) event.preventDefault();
  });

  win.contentView.addChildView(view);
  view.setVisible(false);

  return {
    load: async (url) => {
      await ready;
      await contents.loadURL(url);
    },
    // Dijaga `contents.isDestroyed()`: jendela utama dapat hancur (menutup aplikasi) sebelum `destroyView` (host.ts)
    // selesai memanggil urutan setVisible->destroy-nya; memanggil method native pada tampilan yang sudah hancur
    // melempar "Object has been destroyed" (bug nyata dilaporkan pemilik produk 2026-12-10, muncul lagi karena
    // penjaga semula hanya menutupi `focusMain`, bukan panggilan ke `view` sendiri).
    reload: () => {
      if (!contents.isDestroyed()) contents.reload();
    },
    setBounds: (rect) => {
      if (!contents.isDestroyed()) view.setBounds(rect);
    },
    setVisible: (visible) => {
      if (!contents.isDestroyed()) view.setVisible(visible);
    },
    destroy: async () => {
      try {
        win.contentView.removeChildView(view);
      } catch {
        // jendela sudah ditutup
      }
      if (!contents.isDestroyed()) contents.close();
      // Semua keadaan sesi dibuang dan ditunggu tuntas: tampilan berikutnya (juga di IP yang sama) mulai bersih.
      await Promise.allSettled([
        ses.clearStorageData(),
        ses.clearCache(),
        ses.clearAuthCache(),
        ses.closeAllConnections(),
      ]);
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
