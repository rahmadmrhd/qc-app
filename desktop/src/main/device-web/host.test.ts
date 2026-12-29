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
  let destroyResult: Promise<void> = Promise.resolve();
  const view: DeviceWebView = {
    load: (url) => {
      calls.push(`load:${url}`);
      return loadResult;
    },
    reload: () => void calls.push('reload'),
    setBounds: (rect) => void bounds.push(rect),
    setVisible: (value) => void visible.push(value),
    destroy: () => {
      calls.push('destroy');
      return destroyResult;
    },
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
    /** `destroy()` baru selesai setelah fungsi yang dikembalikan dipanggil. */
    holdDestroy: () => {
      let release!: () => void;
      destroyResult = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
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
  const flags = { blocked: options.blocked ?? false };
  const views: ReturnType<typeof fakeView>[] = [];
  const emitted: DeviceWebStatus[] = [];
  const focusMain = vi.fn();
  const openExternal = vi.fn(async (_url: string) => {});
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
    blocked: () => flags.blocked,
    openExternal,
  });
  return { openExternal, host, views, emitted, focusMain, createView, resolve, flags };
}

describe('openExternal', () => {
  test('membuka alamat hasil resolve hanya selama ada tampilan', async () => {
    const { host, openExternal } = setup();
    await host.openExternal();
    expect(openExternal).not.toHaveBeenCalled();
    await host.open(SINGLE);
    await host.openExternal();
    expect(openExternal).toHaveBeenCalledWith('https://192.168.88.5/');
    host.close();
    await host.openExternal();
    expect(openExternal).toHaveBeenCalledTimes(1);
  });
});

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

  // Kotak CSS {100,50,800,500} pada area konten 1000x700; hasil dihitung tangan (bulatkan lalu jepit).
  test.each([
    [-3, { x: 58, y: 29, width: 463, height: 289 }],
    [-2, { x: 69, y: 35, width: 556, height: 347 }],
    [-1, { x: 83, y: 42, width: 667, height: 417 }],
    [0, { x: 100, y: 50, width: 800, height: 500 }],
    [1, { x: 120, y: 60, width: 880, height: 600 }],
    [2, { x: 144, y: 72, width: 856, height: 628 }],
    [3, { x: 173, y: 86, width: 827, height: 614 }],
  ] as const)('zoom 1.2^%i: DIP benar dan terjepit', async (n, expected) => {
    const { host, views } = setup({ zoom: 1.2 ** n, content: { width: 1000, height: 700 } });
    await host.open(SINGLE);
    host.setBounds(RECT);
    expect(views[0]?.bounds).toEqual([expected]);
    expect(views[0]?.visible.at(-1)).toBe(true);
  });

  test('zoom besar pada area sempit: hasil jepit di bawah minimum disembunyikan tanpa setBounds', async () => {
    const { host, views } = setup({ zoom: 1.2 ** 3, content: { width: 400, height: 700 } });
    await host.open(SINGLE);
    host.setBounds(RECT);
    expect(views[0]?.bounds).toEqual([]);
    expect(views[0]?.visible.at(-1)).toBe(false);
    expect(host.status().visible).toBe(false);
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

  test('focusMain hanya saat berpindah dari terlihat ke tersembunyi, bukan tiap panggilan sembunyi', async () => {
    const { host, focusMain } = setup();
    await host.open(SINGLE);
    host.setVisible(false);
    host.setVisible(false);
    expect(focusMain).not.toHaveBeenCalled();
    host.setVisible(true);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    host.setVisible(false);
    host.setVisible(false);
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
  test.each(['navigation', 'crash', 'mode', 'bundle'] as const)(
    'alasan %s menghancurkan tampilan, idempoten, dan mengembalikan fokus',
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

  // Alasan 'quit' dipanggil dari `mainWindow.webContents.on('destroyed', ...)`: jendela utama itu sendiri SUDAH
  // hancur saat ini berjalan, jadi `focusMain()` (`mainWindow.webContents.focus()`) melempar "Object has been
  // destroyed" bila tetap dipanggil (bug nyata, laporan pemilik produk 2026-12-10). Hanya alasan ini yang
  // mengecualikan panggilan fokus; tampilan tetap dihancurkan seperti biasa.
  test("alasan 'quit' menghancurkan tampilan TANPA memanggil focusMain", async () => {
    const { host, views, focusMain } = setup();
    await host.open(SINGLE);
    host.closeFor('quit');
    expect(views[0]?.calls.filter((call) => call === 'destroy')).toHaveLength(1);
    expect(host.status().state).toBe('idle');
    expect(focusMain).not.toHaveBeenCalled();
  });

  test("alasan 'quit' tidak mengirim status: penerimanya sudah hancur", async () => {
    const { host, emitted } = setup();
    await host.open(SINGLE);
    emitted.length = 0;
    host.closeFor('quit');
    expect(emitted).toEqual([]);
  });
});

describe('sesi tak dipakai bersama (S1)', () => {
  test('open(B) tidak membuat tampilan sebelum destroy(A) tuntas', async () => {
    const { host, views, createView } = setup();
    await host.open(SINGLE);
    const release = views[0]?.holdDestroy() as () => void;
    // `holdDestroy` berlaku untuk destroy berikutnya: pasang sebelum menutup.
    const opening = host.open(MULTI);
    await Promise.resolve();
    await Promise.resolve();
    expect(createView).toHaveBeenCalledTimes(1);
    release();
    await opening;
    expect(createView).toHaveBeenCalledTimes(2);
  });

  test('open yang tertinggal (ada open atau close lebih baru) tidak membuat tampilan', async () => {
    const { host, views, createView } = setup();
    await host.open(SINGLE);
    const release = views[0]?.holdDestroy() as () => void;
    const first = host.open(MULTI);
    const second = host.open(SINGLE);
    release();
    await Promise.all([first, second]);
    // Hanya open terakhir yang membuat tampilan baru.
    expect(createView).toHaveBeenCalledTimes(2);
    const third = host.open(MULTI);
    host.close();
    await third;
    expect(host.status().state).toBe('idle');
    expect(createView).toHaveBeenCalledTimes(2);
  });

  test('destroy yang menolak tidak menahan open berikutnya', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    const first = views[0];
    if (first) first.view.destroy = () => Promise.reject(new Error('gagal'));
    expect((await host.open(MULTI)).state).toBe('loading');
  });
});

describe('halaman gagal (C2)', () => {
  test('failed menyembunyikan tampilan; loading atau reload menampilkannya lagi', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    views[0]?.fire({ type: 'loaded' });
    expect(host.status().visible).toBe(true);
    views[0]?.fire({ type: 'failed' });
    expect(host.status()).toMatchObject({ state: 'failed', visible: false });
    expect(views[0]?.visible.at(-1)).toBe(false);
    expect(host.reload().state).toBe('loading');
    expect(host.status().visible).toBe(true);
    views[0]?.fire({ type: 'failed' });
    views[0]?.fire({ type: 'loading' });
    expect(host.status().visible).toBe(true);
  });

  test('load yang ditolak juga menyembunyikan tampilan', async () => {
    const { host, createView, views } = setup();
    createView.mockImplementationOnce(() => {
      const made = fakeView();
      made.failLoad();
      views.push(made);
      return made.view;
    });
    await host.open(SINGLE);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    await Promise.resolve();
    await Promise.resolve();
    expect(host.status()).toMatchObject({ state: 'failed', visible: false });
  });
});

describe('inject pada perangkat yang dilihat (S5)', () => {
  test('refreshBlocked menyembunyikan selama diblokir dan menampilkan lagi sesudahnya', async () => {
    const { host, views, flags, focusMain } = setup();
    await host.open(SINGLE);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    expect(host.status().visible).toBe(true);
    flags.blocked = true;
    focusMain.mockClear();
    host.refreshBlocked();
    expect(host.status().visible).toBe(false);
    expect(views[0]?.visible.at(-1)).toBe(false);
    expect(focusMain).toHaveBeenCalledOnce();
    // Selama diblokir, keinginan renderer tak menampilkannya.
    host.setVisible(true);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    expect(host.status().visible).toBe(false);
    flags.blocked = false;
    host.refreshBlocked();
    expect(host.status().visible).toBe(true);
  });

  test('refreshBlocked tanpa tampilan tidak melakukan apa pun', () => {
    const { host, focusMain } = setup();
    host.refreshBlocked();
    expect(focusMain).not.toHaveBeenCalled();
  });
});

describe('IP perangkat Multi berubah (S5)', () => {
  test('IP berbeda menutup; IP sama atau perangkat hilang membiarkan terbuka', async () => {
    const { host } = setup();
    await host.open(MULTI);
    host.checkIp(() => '192.168.88.5');
    expect(host.status().state).toBe('loading');
    host.checkIp(() => null);
    expect(host.status().state).toBe('loading');
    host.checkIp(() => '192.168.88.99');
    expect(host.status().state).toBe('idle');
  });

  test('tampilan mode tunggal tak terpengaruh snapshot Multi', async () => {
    const { host } = setup();
    await host.open(SINGLE);
    host.checkIp(() => '10.0.0.1');
    expect(host.status().state).toBe('loading');
  });
});

describe('target', () => {
  test('mengembalikan sasaran yang dibuka dan null setelah ditutup', async () => {
    const { host } = setup();
    expect(host.target()).toBeNull();
    await host.open(MULTI);
    expect(host.target()).toEqual(MULTI);
    host.close();
    expect(host.target()).toBeNull();
  });
});

describe('pergantian perangkat (N1)', () => {
  test('kotak yang dikirim selama pembuangan tampilan lama diterapkan ke tampilan baru dan tampil', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    host.setBounds({ x: 100, y: 50, width: 800, height: 500 });
    const release = views[0]?.holdDestroy() as () => void;
    const opening = host.open(MULTI);
    await Promise.resolve();
    // Renderer mengirim kotak selagi tampilan lama dibuang dan yang baru belum ada.
    host.setBounds({ x: 120, y: 60, width: 700, height: 400 });
    host.setVisible(true);
    release();
    await opening;
    expect(views).toHaveLength(2);
    expect(views[1]?.bounds).toEqual([{ x: 120, y: 60, width: 700, height: 400 }]);
    expect(views[1]?.visible.at(-1)).toBe(true);
    expect(host.status().visible).toBe(true);
  });

  test('keinginan sembunyi selama pembuangan tetap berlaku untuk tampilan baru', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    const release = views[0]?.holdDestroy() as () => void;
    const opening = host.open(MULTI);
    await Promise.resolve();
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    host.setVisible(false);
    release();
    await opening;
    expect(views[1]?.visible.at(-1)).toBe(false);
    expect(host.status().visible).toBe(false);
  });

  test('kotak lama tak terbawa lewat close: open sesudah close menunggu kotak baru', async () => {
    const { host, views } = setup();
    await host.open(SINGLE);
    host.setBounds({ x: 0, y: 0, width: 800, height: 500 });
    host.close();
    await host.open(MULTI);
    expect(views[1]?.bounds).toEqual([]);
    expect(host.status().visible).toBe(false);
  });
});

describe('batas waktu pembuangan (N4)', () => {
  test('destroy yang tak pernah selesai tidak menahan open selamanya', async () => {
    vi.useFakeTimers();
    try {
      const { host, views, createView } = setup();
      await host.open(SINGLE);
      views[0]?.holdDestroy();
      const opening = host.open(MULTI);
      await vi.advanceTimersByTimeAsync(1999);
      expect(createView).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2);
      await opening;
      expect(createView).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('destroy yang selesai cepat tidak menunggu batas waktu', async () => {
    vi.useFakeTimers();
    try {
      const { host, createView } = setup();
      await host.open(SINGLE);
      await host.open(MULTI);
      expect(createView).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('open selagi inject mulai (P5)', () => {
  test('diblokir (inject berjalan, juga fase awal) ditolak tanpa membuat tampilan', async () => {
    const { host, createView, flags } = setup();
    flags.blocked = true;
    const status = await host.open(SINGLE);
    expect(status).toMatchObject({ state: 'failed', error: DEVICE_WEB_ERRORS.refused });
    expect(createView).not.toHaveBeenCalled();
  });
});
