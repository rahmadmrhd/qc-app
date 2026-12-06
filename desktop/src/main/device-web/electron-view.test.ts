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
    expect(code).toContain("const PARTITION = 'device-web'");
    expect(code).toContain('session.fromPartition(PARTITION)');
    expect(code).not.toContain('persist:');
    expect(code).toContain('sandbox: true');
    expect(code).toContain('contextIsolation: true');
    expect(code).toContain('nodeIntegration: false');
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
