import type { DeviceWebStatus, DeviceWebTarget, Rect } from '@countrylock/device-web';
import { describe, expect, test, vi } from 'vitest';
import { createDeviceWebHost, DEVICE_WEB_ERRORS, type DeviceWebView } from './host';

type ViewEvent = { type: 'loading' | 'loaded' | 'failed' | 'gone'; error?: string };

function fakeView() {
  const calls: string[] = [];
  const bounds: Rect[] = [];
  const visible: boolean[] = [];
  let listener: ((event: ViewEvent) => void) | null = null;
  let loadResult: Promise<void> = Promise.resolve();
  const view: DeviceWebView = {
    load: (url) => {
      calls.push(`load:${url}`);
      return loadResult;
    },
    reload: () => void calls.push('reload'),
    setBounds: (rect) => void bounds.push(rect),
    setVisible: (value) => void visible.push(value),
    destroy: () => void calls.push('destroy'),
    onEvent: (cb) => {
      listener = cb;
    },
  };
  return {
    view,
    calls,
    bounds,
    visible,
    fire: (event: ViewEvent) => listener?.(event),
    failLoad: () => {
      loadResult = Promise.reject(new Error('ERR_CONNECTION_REFUSED http://10.0.0.1/secret'));
    },
  };
}

const SINGLE: DeviceWebTarget = { kind: 'single', brandId: 'b1' };
const MULTI: DeviceWebTarget = { kind: 'multi', mac: 'AA:BB:CC:DD:EE:01' };

function setup(
  options: {
    zoom?: number;
    content?: { width: number; height: number };
    resolved?: { url: string; host: string } | null;
    blocked?: boolean;
  } = {},
) {
  const views: ReturnType<typeof fakeView>[] = [];
  const emitted: DeviceWebStatus[] = [];
  const focusMain = vi.fn();
  const createView = vi.fn((_host: string) => {
    const made = fakeView();
    views.push(made);
    return made.view;
  });
  const resolve = vi.fn(() =>
    options.resolved === undefined
      ? { url: 'https://192.168.88.5/', host: '192.168.88.5' }
      : options.resolved,
  );
  const host = createDeviceWebHost({
    createView,
    resolve,
    zoomFactor: () => options.zoom ?? 1,
    contentSize: () => options.content ?? { width: 1920, height: 1080 },
    focusMain,
    emit: (status) => emitted.push(status),
    blocked: () => options.blocked ?? false,
  });
  return { host, views, emitted, focusMain, createView, resolve };
}

describe('open', () => {
  test('memuat URL hasil resolve, status loading dengan host saja', async () => {
    const { host, views, createView } = setup();
    const status = await host.open(SINGLE);
    expect(createView).toHaveBeenCalledWith('192.168.88.5');
    expect(views[0]?.calls).toContain('load:https://192.168.88.5/');
    expect(status).toEqual({
      state: 'loading',
      host: '192.168.88.5',
      visible: false,
      error: null,
    });
  });

  test('satu tampilan sekaligus: open kedua menghancurkan yang pertama', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    await host.open(MULTI);
    expect(views).toHaveLength(2);
    expect(views[0]?.calls).toContain('destroy');
    expect(views[1]?.calls).not.toContain('destroy');
  });

  test('resolve null ditolak tanpa membuat tampilan, galat generik', async () => {
    const { host, createView } = setup({ resolved: null });
    const status = await host.open(SINGLE);
    expect(createView).not.toHaveBeenCalled();
    expect(status).toEqual({
      state: 'failed',
      host: null,
      visible: false,
      error: DEVICE_WEB_ERRORS.refused,
    });
  });

  test('blocked ditolak tanpa resolve maupun tampilan', async () => {
    const { host, createView, resolve } = setup({ blocked: true });
    const status = await host.open(MULTI);
    expect(createView).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(status.state).toBe('failed');
    expect(status.error).toBe(DEVICE_WEB_ERRORS.refused);
  });

  test('open yang ditolak tetap menutup tampilan lama', async () => {
    const { host, views, resolve } = setup();
    await host.open(SINGLE);
    resolve.mockReturnValueOnce(null);
    expect((await host.open(MULTI)).state).toBe('failed');
    expect(views[0]?.calls).toContain('destroy');
    expect(views).toHaveLength(1);
  });

  test('createView yang melempar ditolak dengan galat generik dan tanpa tampilan tersisa', async () => {
    const { host, createView } = setup();
    createView.mockImplementationOnce(() => {
      throw new Error('Jendela belum siap C:\rahasia');
    });
    const status = await host.open(SINGLE);
    expect(status).toEqual({
      state: 'failed',
      host: null,
      visible: false,
      error: DEVICE_WEB_ERRORS.refused,
    });
    expect(host.close().state).toBe('idle');
  });

  test('load yang ditolak menjadi failed tanpa isi galat asli', async () => {
    const { host, createView, views } = setup();
    createView.mockImplementationOnce(() => {
      const made = fakeView();
      made.failLoad();
      views.push(made);
      return made.view;
    });
    await host.open(SINGLE);
    await Promise.resolve();
    await Promise.resolve();
    expect(host.status()).toEqual({
      state: 'failed',
      host: '192.168.88.5',
      visible: false,
      error: DEVICE_WEB_ERRORS.failed,
    });
    expect(JSON.stringify(host.status())).not.toMatch(/secret|ERR_/);
  });
});

describe('peristiwa tampilan', () => {
  test('loading, loaded, failed memperbarui status dan emit hanya saat berubah', async () => {
    const { host, views, emitted } = setup();
    await host.open(SINGLE);
    const before = emitted.length;
    views[0]?.fire({ type: 'loading' });
    expect(emitted).toHaveLength(before);
    views[0]?.fire({ type: 'loaded' });
    expect(host.status().state).toBe('loaded');
    expect(emitted).toHaveLength(before + 1);
    views[0]?.fire({ type: 'loaded' });
    expect(emitted).toHaveLength(before + 1);
    views[0]?.fire({ type: 'failed', error: 'ERR_CONNECTION_REFUSED https://x/secret' });
    expect(host.status()).toMatchObject({ state: 'failed', error: DEVICE_WEB_ERRORS.failed });
    expect(JSON.stringify(emitted)).not.toMatch(/secret|ERR_/);
  });

  test('gone menutup tampilan dan kembali idle', async () => {
    const { host, views, focusMain } = setup();
    await host.open(SINGLE);
    views[0]?.fire({ type: 'gone' });
    expect(views[0]?.calls).toContain('destroy');
    expect(host.status()).toEqual({ state: 'idle', host: null, visible: false, error: null });
    expect(focusMain).toHaveBeenCalled();
  });

  test('peristiwa dari tampilan yang sudah diganti diabaikan', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    await host.open(MULTI);
    views[0]?.fire({ type: 'failed' });
    expect(host.status().state).toBe('loading');
  });
});

describe('setBounds', () => {
  const RECT: Rect = { x: 100, y: 50, width: 800, height: 500 };

  test('tanpa tampilan tidak melakukan apa pun', () => {
    const { host } = setup();
    expect(() => host.setBounds(RECT)).not.toThrow();
  });

  test.each([-3, -2, -1, 0, 1, 2, 3])('zoom 1.2^%i: DIP benar dan terjepit', async (n) => {
    const zoom = 1.2 ** n;
    const content = { width: 1000, height: 700 };
    const { host, views } = setup({ zoom, content });
    await host.open(SINGLE);
    host.setBounds(RECT);
    const x = Math.round(RECT.x * zoom);
    const y = Math.round(RECT.y * zoom);
    const right = Math.min(
      Math.round(RECT.x * zoom) + Math.round(RECT.width * zoom),
      content.width,
    );
    const bottom = Math.min(
      Math.round(RECT.y * zoom) + Math.round(RECT.height * zoom),
      content.height,
    );
    const last = views[0]?.bounds.at(-1);
    if (last === undefined) {
      // Hanya boleh terjadi bila hasil jepit di bawah minimum.
      expect(right - x < 320 || bottom - y < 200).toBe(true);
      return;
    }
    expect(last).toEqual({ x, y, width: right - x, height: bottom - y });
    expect(last.x + last.width).toBeLessThanOrEqual(content.width);
    expect(last.y + last.height).toBeLessThanOrEqual(content.height);
  });

  test('kotak layak: dikirim ke tampilan dan penampil terlihat', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    host.setBounds(RECT);
    expect(views[0]?.bounds.at(-1)).toEqual(RECT);
    expect(views[0]?.visible.at(-1)).toBe(true);
    expect(host.status().visible).toBe(true);
  });

  test('ukuran di bawah minimum menyembunyikan dan mengembalikan fokus', async () => {
    const { host, views, focusMain } = setup();
    await host.open(SINGLE);
    host.setBounds(RECT);
    focusMain.mockClear();
    host.setBounds({ x: 0, y: 0, width: 319, height: 500 });
    expect(views[0]?.visible.at(-1)).toBe(false);
    expect(host.status().visible).toBe(false);
    expect(focusMain).toHaveBeenCalledTimes(1);
    host.setBounds({ x: 0, y: 0, width: 800, height: 199 });
    expect(views[0]?.visible.at(-1)).toBe(false);
  });

  test('kotak di luar area konten (null) menyembunyikan', async () => {
    const { host, views } = setup({ content: { width: 500, height: 500 } });
    await host.open(SINGLE);
    host.setBounds({ x: 600, y: 600, width: 400, height: 400 });
    expect(views[0]?.visible.at(-1)).toBe(false);
  });
});

describe('setVisible dan fokus', () => {
  test('setVisible(false) menyembunyikan dan memanggil focusMain', async () => {
    const { host, views, focusMain } = setup();
    await host.open(SINGLE);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    focusMain.mockClear();
    host.setVisible(false);
    expect(views[0]?.visible.at(-1)).toBe(false);
    expect(host.status().visible).toBe(false);
    expect(focusMain).toHaveBeenCalledTimes(1);
  });

  test('setVisible(true) menampilkan lagi hanya bila ada kotak layak', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    host.setVisible(true);
    expect(views[0]?.visible.at(-1) ?? false).toBe(false);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    host.setVisible(false);
    host.setVisible(true);
    expect(views[0]?.visible.at(-1)).toBe(true);
    expect(host.status().visible).toBe(true);
  });

  test('keinginan sembunyi bertahan lewat open baru: tampilan baru tak muncul sendiri', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    host.setVisible(false);
    await host.open(SINGLE);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    expect(views[1]?.visible.at(-1)).toBe(false);
    expect(host.status().visible).toBe(false);
  });

  test('close menghancurkan, idle, dan memanggil focusMain', async () => {
    const { host, views, focusMain } = setup();
    await host.open(SINGLE);
    const status = host.close();
    expect(views[0]?.calls).toContain('destroy');
    expect(status).toEqual({ state: 'idle', host: null, visible: false, error: null });
    expect(focusMain).toHaveBeenCalled();
  });

  test('reload memuat ulang tampilan yang ada dan tidak melakukan apa pun tanpa tampilan', async () => {
    const { host, views } = setup();
    expect(host.reload().state).toBe('idle');
    await host.open(SINGLE);
    views[0]?.fire({ type: 'loaded' });
    expect(host.reload().state).toBe('loading');
    expect(views[0]?.calls).toContain('reload');
  });
});

describe('closeFor', () => {
  test.each(['navigation', 'crash', 'mode', 'bundle', 'quit'] as const)(
    'alasan %s menghancurkan tampilan, idempoten',
    async (reason) => {
      const { host, views, focusMain } = setup();
      await host.open(SINGLE);
      host.closeFor(reason);
      expect(views[0]?.calls.filter((call) => call === 'destroy')).toHaveLength(1);
      expect(host.status().state).toBe('idle');
      expect(focusMain).toHaveBeenCalled();
      const focusCalls = focusMain.mock.calls.length;
      host.closeFor(reason);
      expect(views[0]?.calls.filter((call) => call === 'destroy')).toHaveLength(1);
      expect(focusMain.mock.calls.length).toBe(focusCalls);
    },
  );
});
