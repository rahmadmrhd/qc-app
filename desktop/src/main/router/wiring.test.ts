// Penjaga pemasangan layanan router di index.ts (berkas itu sendiri tak dites), pola `network/wiring.test.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');

describe('index.ts: layanan router', () => {
  test('createRouterService dibuat dengan probe, listen, dan bundel aktif', () => {
    expect(source).toContain('createRouterService({');
    expect(source).toContain('probe: probeRouter');
    expect(source).toContain('return listenMndp({');
    expect(source).toContain('clBundles.peek()');
  });

  test('pergantian bundel diteruskan bersama layanan jaringan', () => {
    const block = source.slice(source.indexOf('network?.bundleChanged();'));
    expect(block.slice(0, 120)).toContain('router?.bundleChanged();');
  });

  test('perubahan verdict jaringan memanggil routerService.networkChanged()', () => {
    expect(source.match(/routerService\.networkChanged\(\)/g)).toHaveLength(1);
    const at = source.indexOf('routerService.networkChanged()');
    const onChange = source.lastIndexOf('networkService.onChange(', at);
    expect(onChange).toBeGreaterThan(0);
  });

  test('jaringan siap = ok atau pintasan; inject tunggal/Multi dan jendela terlihat dibaca', () => {
    expect(source).toContain("s.verdict.kind === 'ok' || s.bypassed");
    expect(source).toContain('multiHost.isRunning() || (ipcHandle?.isSingleInjecting() ?? false)');
    expect(source).not.toContain('multiHost.isInjecting() ||');
    expect(source).toContain('ipcHandle?.isSingleInjecting()');
    expect(source).toContain('mainWindow.isVisible()');
    expect(source).toContain('!mainWindow.isMinimized()');
  });

  test('status router diteruskan ke renderer lewat ROUTER_CHANGE_EVENT', () => {
    expect(source).toContain('webContents.send(ROUTER_CHANGE_EVENT, status)');
  });

  test('start() sekali sesudah networkService.start(); stop() di will-quit', () => {
    expect(source.match(/routerService\.start\(\)/g)).toHaveLength(1);
    expect(source.indexOf('routerService.start()')).toBeGreaterThan(
      source.indexOf('networkService.start()'),
    );
    const willQuit = source.indexOf("app.on('will-quit'");
    const quitBlock = source.slice(willQuit, source.indexOf('});', willQuit));
    expect(quitBlock).toContain('routerService.stop()');
  });

  test('registerIpc menerima layanan router', () => {
    expect(source).toContain('router: routerService,');
  });
});

describe('index.ts: status "ditunda" router', () => {
  test('mulai/selesai inject dan Multi memanggil router?.injectionChanged()', () => {
    expect(source.match(/router\?\.injectionChanged\(\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  test('perubahan verdict jaringan disaring lewat networkInputKey', () => {
    expect(source).toContain('networkInputKey(status)');
  });
});
