// Penjaga pemasangan penampil web perangkat di index.ts (berkas itu sendiri tak dites), pola `router/wiring.test.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../../preload/index.ts', import.meta.url), 'utf8');

describe('index.ts: penampil web perangkat', () => {
  test('host dibuat dengan tampilan Electron di jendela utama dan resolve lewat resolveDeviceTarget', () => {
    expect(source).toContain('createDeviceWebHost({');
    expect(source).toContain('createElectronDeviceView(mainWindow, host)');
    expect(source).toContain('resolveDeviceTarget({');
    expect(source).toContain('clBundles.peek()?.settings.profiles');
    expect(source).toContain('multiHost.webTarget(mac)');
  });

  test('zoom, ukuran konten, dan fokus dibaca dari jendela utama', () => {
    expect(source).toContain('mainWindow?.webContents.getZoomFactor()');
    expect(source).toContain('mainWindow?.getContentSize()');
    expect(source).toContain('mainWindow.webContents.focus()');
  });

  test('diblokir bila inject tunggal berjalan atau baris Multi itu sedang inject', () => {
    expect(source).toContain('ipcHandle?.isSingleInjecting()');
    expect(source).toContain('multiHost.isDeviceInjecting(target.mac)');
  });

  test('status dikirim ke renderer lewat DEVICE_WEB_CHANGE_EVENT', () => {
    expect(source).toContain('webContents.send(DEVICE_WEB_CHANGE_EVENT, status)');
  });

  test('closeFor dipanggil di kelima titik: bundle, mode (mulai dan berhenti Multi), navigasi, crash, keluar', () => {
    expect(source).toContain("deviceWeb?.closeFor('bundle')");
    expect(source.match(/deviceWeb\?\.closeFor\('mode'\)/g)).toHaveLength(2);
    expect(source).toContain("'did-start-navigation'");
    expect(source).toContain('details.isMainFrame && !details.isSameDocument');
    expect(source).toContain("deviceWeb?.closeFor('navigation')");
    expect(source).toContain("'render-process-gone'");
    expect(source).toContain("deviceWeb?.closeFor('crash')");
    const willQuit = source.indexOf("app.on('will-quit'");
    expect(source.slice(willQuit, willQuit + 200)).toContain("deviceWeb?.closeFor('quit')");
  });

  test('pergantian bundel menutup penampil bersama layanan jaringan dan router', () => {
    const block = source.slice(source.indexOf('network?.bundleChanged();'));
    expect(block.slice(0, 160)).toContain("deviceWeb?.closeFor('bundle')");
  });

  test('registerIpc menerima host penampil', () => {
    expect(source).toContain('      deviceWeb,\n');
  });
});

describe('preload: deviceWeb', () => {
  test('hanya meneruskan kanal tetap dan status; tanpa URL atau objek event', () => {
    expect(preload).toContain('BRIDGE_CHANNELS.deviceWebOpen');
    expect(preload).toContain('DEVICE_WEB_CHANGE_EVENT');
    expect(preload).toContain('Hanya `DeviceWebStatus`');
  });
});
