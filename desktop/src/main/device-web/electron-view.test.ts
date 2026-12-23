// Penampil memuat halaman yang tidak dipercaya: tanpa Electron nyata, penguncian dijaga lewat pembacaan sumber
// (pola `network/wiring.test.ts`). Perbandingan host sendiri dites di guards.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const source = readFileSync(new URL('./electron-view.ts', import.meta.url), 'utf8');
/** Sumber tanpa komentar: asersi "tidak memuat" tak tertipu penjelasan. */
const code = source
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');

describe('electron-view.ts: isolasi', () => {
  test('partisi device-web tanpa persist:, sandbox dan isolasi konteks, tanpa Node', () => {
    expect(code).toContain("const PARTITION_PREFIX = 'device-web-'");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: yang dicari adalah teks sumbernya
    expect(code).toContain('session.fromPartition(`${PARTITION_PREFIX}${partitionCounter}`)');
    expect(code).not.toContain('persist:');
    expect(code).toContain('sandbox: true');
    expect(code).toContain('contextIsolation: true');
    expect(code).toContain('nodeIntegration: false');
    expect(code).toContain('focusOnNavigation: false');
    expect(code).toContain('session: ses');
  });

  test('tanpa preload, tanpa webview, tanpa sesi bawaan aplikasi', () => {
    expect(code).not.toMatch(/preload/i);
    expect(code).not.toContain('webviewTag');
    expect(code).not.toContain('defaultSession');
    expect(code).not.toContain('@countrylock/bridge');
  });
});

describe('electron-view.ts: penguncian', () => {
  test('proksi langsung', () => {
    expect(code).toContain('setProxy');
    expect(code).toContain("mode: 'direct'");
  });

  test('sertifikat lewat certAccepted: 0 hanya untuk host yang dilihat, selain itu -3', () => {
    expect(code).toContain('setCertificateVerifyProc');
    expect(code).toContain('certAccepted(request.hostname, host) ? 0 : -3');
  });

  test('izin ditolak, unduhan dan login dibatalkan, jendela baru ditolak', () => {
    expect(code).toContain('setPermissionRequestHandler');
    expect(code).toContain('callback(false)');
    expect(code).toContain('setPermissionCheckHandler(() => false)');
    expect(code).toContain('setDevicePermissionHandler(() => false)');
    expect(code).toContain("'will-download'");
    expect(code).toContain('event.preventDefault()');
    expect(code).toContain("'login'");
    expect(code).toContain('setWindowOpenHandler(() => ({ action:');
    expect(code).toContain("action: 'deny'");
  });

  test('permintaan dan navigasi memakai guards.ts (tanpa perbandingan host sendiri)', () => {
    expect(code).toContain('onBeforeRequest');
    expect(code).toContain('requestAllowed(details.url, host)');
    expect(code).toContain("'will-navigate'");
    expect(code).toContain("'will-redirect'");
    expect(code.match(/navigationAllowed\(event\.url, host\)/g)).toHaveLength(2);
    expect(code).not.toMatch(/hostname\s*(===|!==|==|!=)/);
    expect(code).not.toContain('new URL(');
  });

  test('tampilan dipasang dan dilepas di contentView; penyimpanan dibersihkan saat dihancurkan', () => {
    expect(code).toContain('win.contentView.addChildView(view)');
    expect(code).toContain('win.contentView.removeChildView(view)');
    expect(code).toContain('contents.close()');
    expect(code).toContain('clearStorageData()');
  });

  test('peristiwa dilaporkan tanpa isi galat dan render-process-gone dikenali', () => {
    expect(code).toContain("cb({ type: 'failed' })");
    expect(code).toContain("'render-process-gone'");
    expect(code).not.toMatch(/cb\(\{ type: 'failed', error/);
  });
});

describe('electron-view.ts: sesi bersih per tampilan (S1-S4)', () => {
  test('partisi baru tiap tampilan: penghitung naik sebelum fromPartition dan tak ada nama tetap', () => {
    const bump = code.indexOf('partitionCounter += 1');
    expect(bump).toBeGreaterThan(0);
    expect(bump).toBeLessThan(code.indexOf('session.fromPartition('));
    expect(code).not.toMatch(/fromPartition\('/);
    expect(code.match(/fromPartition\(/g)).toHaveLength(1);
  });

  test('pendengar sesi dipasang sekali per sesi (di dalam fungsi pembuat) dan tak ada di sesi bawaan', () => {
    expect(code.match(/ses\.on\('will-download'/g)).toHaveLength(1);
    expect(code.match(/ses\.setCertificateVerifyProc\(/g)).toHaveLength(1);
    expect(code.match(/ses\.webRequest\.onBeforeRequest\(/g)).toHaveLength(1);
    expect(code).not.toContain('defaultSession');
    // Semua pendengar sesi ada setelah fungsi pembuat dibuka (bukan di tingkat modul).
    const fn = code.indexOf('export function createElectronDeviceView');
    expect(code.indexOf("ses.on('will-download'")).toBeGreaterThan(fn);
  });

  test('proksi langsung ditunggu sebelum memuat: load menunggu ready lalu loadURL', () => {
    expect(code).toContain("const ready = ses.setProxy({ mode: 'direct' })");
    const load = code.slice(code.indexOf('load: async (url)'));
    expect(load.indexOf('await ready')).toBeGreaterThan(0);
    expect(load.indexOf('await ready')).toBeLessThan(load.indexOf('loadURL'));
    expect(code).not.toMatch(/void ses\.setProxy/);
  });

  test('destroy menunggu clearStorageData, clearCache, clearAuthCache, dan closeAllConnections', () => {
    const destroy = code.slice(code.indexOf('destroy: async'));
    expect(destroy).toContain('await Promise.allSettled([');
    for (const call of [
      'ses.clearStorageData()',
      'ses.clearCache()',
      'ses.clearAuthCache()',
      'ses.closeAllConnections()',
    ]) {
      expect(destroy).toContain(call);
    }
    expect(destroy).not.toMatch(/void ses\./);
  });

  test('WebRTC tanpa UDP di luar proksi', () => {
    expect(code).toContain("setWebRTCIPHandlingPolicy('disable_non_proxied_udp')");
  });

  test('pintasan zoom dan F11 diteruskan lewat handleWindowShortcut ke jendela utama; Esc tak disentuh', () => {
    expect(code).toContain("'before-input-event'");
    expect(code).toContain('handleWindowShortcut(input, {');
    expect(code).toContain('win.webContents.getZoomLevel()');
    expect(code).toContain('win.setFullScreen(flag)');
    expect(code).not.toMatch(/Escape/);
  });
});
