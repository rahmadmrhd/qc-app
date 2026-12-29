import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createFakeBridge, type FakeBridge } from '../fake-bridge';
import { WORKBENCH_PREFS_KEY } from '../lib/workbench-prefs';
import { useDeviceWeb } from '../use-device-web';
import { useViewerFold } from '../use-viewer-fold';
import { DeviceWebPanel } from './device-web-panel';

let rect = { x: 100, y: 200, width: 800, height: 500 };
/** Batas atas area terlihat (header + bar yang menempel): `--headroom-offset` pada elemen akar, seperti di aplikasi. */
function setBand(px: number): void {
  document.documentElement.style.setProperty('--headroom-offset', `${px}px`);
}
/** Berapa kali badan penampil diukur. */
let bodyMeasures = 0;
let spy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  rect = { x: 100, y: 200, width: 800, height: 500 };
  setBand(56);
  bodyMeasures = 0;
  spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    bodyMeasures += 1;
    return { ...rect, top: rect.y, left: rect.x, right: 0, bottom: 0, toJSON() {} };
  });
});

afterEach(() => {
  spy.mockRestore();
  document.body.innerHTML = '';
  document.body.removeAttribute('data-scroll-locked');
  document.documentElement.style.removeProperty('--headroom-offset');
  window.innerHeight = 768;
  Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
});

function Harness({
  bridge,
  blocked = false,
  activeMac = null,
  forcedHidden,
  onOpenInBrowser,
  onRetry,
}: {
  bridge: FakeBridge;
  blocked?: boolean;
  activeMac?: string | null;
  forcedHidden?: 'drag' | 'panel-overlay' | 'web-off';
  onOpenInBrowser?: (mac: string) => void;
  onRetry?: () => void;
}) {
  const device = useDeviceWeb(bridge);
  const fold = useViewerFold();
  return (
    <DeviceWebPanel
      device={device}
      fold={fold}
      blocked={blocked}
      activeMac={activeMac}
      forcedHidden={forcedHidden}
      onOpenInBrowser={onOpenInBrowser}
      onRetry={onRetry}
    />
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const boundsCalls = (bridge: FakeBridge) =>
  bridge.deviceWebCalls.filter((c) => c.name === 'setBounds');
const lastVisible = (bridge: FakeBridge) =>
  bridge.deviceWebCalls.filter((c) => c.name === 'setVisible').at(-1);

async function openLoaded(bridge: FakeBridge) {
  await act(async () => {
    bridge.emitDeviceWeb({ state: 'loaded', host: '192.168.88.5' });
  });
}

describe('keterangan keadaan', () => {
  test('idle: pilih perangkat untuk dilihat; bilah menampilkan Muat ulang dan Tutup nonaktif', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    expect(await screen.findByText('Pilih perangkat untuk dilihat')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Muat ulang/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Tutup/ })).toBeDisabled();
  });

  test('alamat tampil sebagai teks dari status.host', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    expect(await screen.findByText('192.168.88.5')).toBeInTheDocument();
  });

  test('gagal: Perangkat tidak menjawab dengan Coba lagi yang memanggil reload', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await act(async () => {
      bridge.emitDeviceWeb({
        state: 'failed',
        host: '192.168.88.5',
        error: 'Perangkat tidak menjawab',
      });
    });
    expect(await screen.findByText('Perangkat tidak menjawab')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(bridge.deviceWebCalls).toContainEqual({ name: 'reload' });
  });

  test('pembukaan ditolak (tanpa host): Coba lagi memanggil onRetry', async () => {
    const bridge = createFakeBridge();
    const onRetry = vi.fn();
    render(<Harness bridge={bridge} onRetry={onRetry} />);
    await act(async () => {
      bridge.emitDeviceWeb({ state: 'failed', host: null, error: 'Perangkat tidak dapat dibuka' });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Coba lagi' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(bridge.deviceWebCalls.some((c) => c.name === 'reload')).toBe(false);
  });

  test('Tutup memanggil close', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await userEvent.click(await screen.findByRole('button', { name: /Tutup/ }));
    expect(bridge.deviceWebCalls).toContainEqual({ name: 'close' });
  });

  test('Buka di peramban membuka alamat penampil, juga tanpa MAC (mode Tunggal)', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    const button = () => screen.getByRole('button', { name: /Buka di peramban/ });
    expect(button()).toBeDisabled();
    await openLoaded(bridge);
    await userEvent.click(button());
    expect(bridge.deviceWebCalls).toContainEqual({ name: 'openExternal' });
  });

  test('jembatan lama (< v28): hanya ada bila ada MAC aktif dan memanggil jalur dengan MAC itu', async () => {
    const bridge = createFakeBridge({ version: 27 });
    const onOpenInBrowser = vi.fn();
    const { rerender } = render(<Harness bridge={bridge} onOpenInBrowser={onOpenInBrowser} />);
    await openLoaded(bridge);
    expect(screen.queryByRole('button', { name: /Buka di peramban/ })).toBeNull();
    rerender(
      <Harness bridge={bridge} activeMac="AA:BB:CC:DD:EE:01" onOpenInBrowser={onOpenInBrowser} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /Buka di peramban/ }));
    expect(onOpenInBrowser).toHaveBeenCalledWith('AA:BB:CC:DD:EE:01');
  });
});

describe('kotak letak', () => {
  test('dikirim sebagai bilangan bulat dan hanya saat berubah', async () => {
    rect = { x: 100.4, y: 200.6, width: 800.2, height: 499.7 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    expect(boundsCalls(bridge)[0]).toEqual({
      name: 'setBounds',
      rect: { x: 100, y: 201, width: 800, height: 500 },
    });
    await act(async () => {
      await sleep(120);
    });
    expect(boundsCalls(bridge)).toHaveLength(1);
    // Kotak bergeser (mis. HeadroomBar bersembunyi): dikirim lagi sekali.
    rect = { ...rect, y: 150 };
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(2));
    await act(async () => {
      await sleep(80);
    });
    expect(boundsCalls(bridge)).toHaveLength(2);
  });

  test('perulangan berhenti setelah dilepas: tak ada setBounds baru', async () => {
    const bridge = createFakeBridge();
    const { unmount } = render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    unmount();
    const before = bridge.deviceWebCalls.length;
    rect = { ...rect, x: 500 };
    await sleep(120);
    expect(bridge.deviceWebCalls.length).toBe(before);
  });

  test('tanpa tampilan (idle) tak ada pengukuran yang dikirim ke proses utama', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await screen.findByText('Pilih perangkat untuk dilihat');
    await sleep(80);
    expect(boundsCalls(bridge).length).toBeLessThanOrEqual(1);
    rect = { ...rect, x: 900 };
    const before = boundsCalls(bridge).length;
    await sleep(80);
    expect(boundsCalls(bridge)).toHaveLength(before);
  });

  test('kotak yang sama dikirim ulang untuk tampilan baru (open lagi)', async () => {
    const bridge = createFakeBridge();
    const Opener = () => {
      const device = useDeviceWeb(bridge);
      const fold = useViewerFold();
      return (
        <>
          <button type="button" onClick={() => void device.open({ kind: 'single', brandId: 'b' })}>
            buka
          </button>
          <DeviceWebPanel device={device} fold={fold} blocked={false} />
        </>
      );
    };
    render(<Opener />);
    await userEvent.click(screen.getByRole('button', { name: 'buka' }));
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'buka' }));
    await waitFor(() => expect(boundsCalls(bridge).length).toBeGreaterThanOrEqual(2));
  });
});

describe('sembunyi dan tampil', () => {
  test('lapisan (dialog) muncul: setVisible(false) dengan keterangan; hilang: true lagi dengan kotak terbaru', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    act(() => {
      document.body.appendChild(dialog);
    });
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    expect(screen.getByText('Penampil disembunyikan selama dialog terbuka')).toBeInTheDocument();
    // Tidak ada kotak yang dikirim selagi tersembunyi.
    const during = boundsCalls(bridge).length;
    rect = { ...rect, x: 150 };
    await act(async () => {
      await sleep(80);
    });
    expect(boundsCalls(bridge)).toHaveLength(during);
    act(() => {
      dialog.remove();
    });
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
    // Kotak terbaru dikirim sebelum tampilan kembali terlihat.
    const calls = bridge.deviceWebCalls;
    const lastBounds = calls.map((c) => c.name).lastIndexOf('setBounds');
    const lastShow = calls.length - 1;
    expect(lastBounds).toBeLessThan(lastShow);
    expect(boundsCalls(bridge).at(-1)).toEqual({
      name: 'setBounds',
      rect: { x: 150, y: 200, width: 800, height: 500 },
    });
  });

  test('blocked: disembunyikan dengan keterangan inject; lepas: tampil lagi', async () => {
    const bridge = createFakeBridge();
    const { rerender } = render(<Harness bridge={bridge} blocked />);
    await openLoaded(bridge);
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    expect(screen.getByText('Penampil ditunda selama inject berjalan')).toBeInTheDocument();
    expect(boundsCalls(bridge)).toHaveLength(0);
    rerender(<Harness bridge={bridge} blocked={false} />);
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
  });

  test('dilipat: disembunyikan, ingat pilihan, tanpa pengukuran; dibuka lagi: tampil', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
    await userEvent.click(screen.getByRole('button', { name: 'Lipat penampil' }));
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    expect(JSON.parse(localStorage.getItem(WORKBENCH_PREFS_KEY) ?? 'null')).toEqual({
      viewerOpen: false,
    });
    const before = boundsCalls(bridge).length;
    rect = { ...rect, x: 120 };
    await act(async () => {
      await sleep(80);
    });
    expect(boundsCalls(bridge)).toHaveLength(before);
    await userEvent.click(screen.getByRole('button', { name: 'Buka penampil' }));
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
  });

  test('pilihan lipat dari penyimpanan dipakai saat dipasang', async () => {
    localStorage.setItem(WORKBENCH_PREFS_KEY, JSON.stringify({ viewerOpen: false }));
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    expect(screen.getByRole('button', { name: 'Buka penampil' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  test('kotak kecil (< 320 x 200): disembunyikan dengan keterangan dan tanpa setBounds', async () => {
    rect = { x: 10, y: 100, width: 300, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    expect(await screen.findByText('Ruang terlalu kecil untuk penampil')).toBeInTheDocument();
    expect(boundsCalls(bridge)).toHaveLength(0);
    rect = { x: 10, y: 100, width: 800, height: 150 };
    await act(async () => {
      await sleep(60);
    });
    expect(boundsCalls(bridge)).toHaveLength(0);
    rect = { x: 10, y: 100, width: 800, height: 400 };
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
  });
});

describe('tanpa kebocoran', () => {
  test('tak ada URL atau IP di argumen yang dikirim; hanya kotak dan boolean', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    const sent = JSON.stringify(bridge.deviceWebCalls);
    expect(sent).not.toMatch(/https?:|192\.168/);
  });
});

const lastVisibleFlag = (bridge: FakeBridge) => lastVisible(bridge)?.visible;

describe('tata letak satu kolom: badan tergulir (C1)', () => {
  test('badan di atas batas area terlihat (y negatif): disembunyikan, tanpa setBounds, keterangan gulir', async () => {
    rect = { x: 100, y: -120, width: 800, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    expect(await screen.findByText('Gulir ke penampil agar terlihat')).toBeInTheDocument();
    await waitFor(() => expect(lastVisibleFlag(bridge)).toBe(false));
    expect(boundsCalls(bridge)).toHaveLength(0);
  });

  test('tertutup header/bar yang menempel (di bawah batas atas) atau melewati dasar jendela: disembunyikan', async () => {
    rect = { x: 100, y: 40, width: 800, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    expect(await screen.findByText('Gulir ke penampil agar terlihat')).toBeInTheDocument();
    // Bagian bawah melewati tinggi jendela (jsdom 768).
    rect = { x: 100, y: 400, width: 800, height: 500 };
    await act(async () => {
      await sleep(60);
    });
    expect(screen.getByText('Gulir ke penampil agar terlihat')).toBeInTheDocument();
    expect(boundsCalls(bridge)).toHaveLength(0);
    expect(lastVisibleFlag(bridge)).toBe(false);
  });

  test('tergulir kembali sepenuhnya terlihat: kotak dikirim lalu ditampilkan lagi', async () => {
    rect = { x: 100, y: -120, width: 800, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await screen.findByText('Gulir ke penampil agar terlihat');
    rect = { x: 100, y: 120, width: 800, height: 500 };
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    await waitFor(() => expect(lastVisibleFlag(bridge)).toBe(true));
    expect(screen.queryByText('Gulir ke penampil agar terlihat')).toBeNull();
  });

  test('batas atas mengikuti --headroom-offset: bar yang bersembunyi membuat badan terlihat penuh', async () => {
    setBand(56 + 80);
    rect = { x: 100, y: 100, width: 800, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await screen.findByText('Gulir ke penampil agar terlihat');
    setBand(56);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    await waitFor(() => expect(lastVisibleFlag(bridge)).toBe(true));
  });
});

describe('kegagalan setBounds tidak ditelan (C1c)', () => {
  test('kotak yang ditolak proses utama tidak dianggap terkirim dan dicoba lagi sesudah jeda', async () => {
    let attempts = 0;
    const bridge = createFakeBridge({
      deviceWeb: {
        setBounds: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('Terjadi galat pada proses utama');
        },
      },
    });
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(attempts).toBe(1));
    // Dicoba lagi (kotak yang sama) setelah jeda, bukan membeku.
    await waitFor(() => expect(attempts).toBe(2), { timeout: 2500 });
    await act(async () => {
      await sleep(150);
    });
    // Sesudah diterima, kotak yang sama tak dikirim lagi.
    expect(attempts).toBe(2);
  });
});

describe('halaman gagal dimuat (C2)', () => {
  test('failed: penampil disembunyikan agar keterangan HTML terlihat; loaded: tampil lagi', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(lastVisibleFlag(bridge)).toBe(true));
    await act(async () => {
      bridge.emitDeviceWeb({
        state: 'failed',
        host: '192.168.88.5',
        error: 'Perangkat tidak menjawab',
      });
    });
    await waitFor(() => expect(lastVisibleFlag(bridge)).toBe(false));
    expect(screen.getByText('Perangkat tidak menjawab')).toBeInTheDocument();
    await act(async () => {
      bridge.emitDeviceWeb({ state: 'loaded', error: null });
    });
    await waitFor(() => expect(lastVisibleFlag(bridge)).toBe(true));
  });
});

describe('mengikuti status.visible dari proses utama (C8)', () => {
  test('proses utama menyembunyikan (mis. DIP terlalu kecil): keterangan tampil walau cek CSS lolos', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await act(async () => {
      bridge.emitDeviceWeb({ state: 'loaded', host: '192.168.88.5', visible: false });
    });
    expect(
      await screen.findByText(
        'Penampil disembunyikan: ruang terlalu kecil atau inject sedang berjalan',
      ),
    ).toBeInTheDocument();
    await act(async () => {
      bridge.emitDeviceWeb({ visible: true });
    });
    await waitFor(() =>
      expect(
        screen.queryByText(
          'Penampil disembunyikan: ruang terlalu kecil atau inject sedang berjalan',
        ),
      ).toBeNull(),
    );
  });
});

describe('perulangan pengukuran berhenti selama disembunyikan (C11)', () => {
  test('lapisan terbuka: tak ada pengukuran; hilang: berlanjut', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    act(() => {
      document.body.appendChild(dialog);
    });
    await waitFor(() => expect(lastVisibleFlag(bridge)).toBe(false));
    await act(async () => {
      await sleep(40);
    });
    const frozen = bodyMeasures;
    await act(async () => {
      await sleep(120);
    });
    expect(bodyMeasures).toBe(frozen);
    act(() => {
      dialog.remove();
    });
    await waitFor(() => expect(bodyMeasures).toBeGreaterThan(frozen + 1));
  });

  test('dilipat dan blocked: tak ada pengukuran', async () => {
    const bridge = createFakeBridge();
    const { rerender } = render(<Harness bridge={bridge} blocked />);
    await openLoaded(bridge);
    await act(async () => {
      await sleep(40);
    });
    const blockedCount = bodyMeasures;
    await act(async () => {
      await sleep(120);
    });
    expect(bodyMeasures).toBe(blockedCount);
    rerender(<Harness bridge={bridge} blocked={false} />);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Lipat penampil' }));
    await act(async () => {
      await sleep(40);
    });
    const foldedCount = bodyMeasures;
    await act(async () => {
      await sleep(120);
    });
    expect(bodyMeasures).toBe(foldedCount);
  });
});

describe('kunci kotak terkirim dibuang saat tampilan baru (N1)', () => {
  test('host berganti atau pemuatan dimulai lagi: kotak yang sama dikirim ulang', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    // Perangkat lain (tampilan baru di proses utama) pada kotak CSS yang sama.
    await act(async () => {
      bridge.emitDeviceWeb({ state: 'loading', host: '192.168.88.9' });
    });
    await waitFor(() => expect(boundsCalls(bridge).length).toBeGreaterThanOrEqual(2));
    const afterSwitch = boundsCalls(bridge).length;
    await act(async () => {
      bridge.emitDeviceWeb({ state: 'loaded' });
    });
    await act(async () => {
      await sleep(60);
    });
    // Pemuatan selesai (host sama) tidak mengirim kotak yang sama berulang terus.
    const settled = boundsCalls(bridge).length;
    await act(async () => {
      await sleep(80);
    });
    expect(boundsCalls(bridge)).toHaveLength(settled);
    expect(settled).toBeGreaterThanOrEqual(afterSwitch);
  });
});

describe('keterangan proses utama menyembunyikan (N7)', () => {
  const MAIN_HIDDEN = 'Penampil disembunyikan: ruang terlalu kecil atau inject sedang berjalan';

  test('tak tampil selama kotak belum diterima; tampil sesudahnya bila status.visible tetap false', async () => {
    let accept: () => void = () => undefined;
    const bridge = createFakeBridge({
      deviceWeb: {
        setBounds: () =>
          new Promise<void>((resolve) => {
            accept = resolve;
          }),
      },
    });
    render(<Harness bridge={bridge} />);
    await act(async () => {
      bridge.emitDeviceWeb({ state: 'loading', host: '192.168.88.5', visible: false });
    });
    await act(async () => {
      await sleep(60);
    });
    expect(screen.queryByText(MAIN_HIDDEN)).toBeNull();
    await act(async () => {
      accept();
      await sleep(20);
    });
    expect(await screen.findByText(MAIN_HIDDEN)).toBeInTheDocument();
  });
});

describe('zoom ikut kunci kotak (N8)', () => {
  test('devicePixelRatio berubah (zoom jendela): kotak CSS yang sama dikirim ulang', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
    Object.defineProperty(window, 'devicePixelRatio', { value: 1.2, configurable: true });
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(2));
    await act(async () => {
      await sleep(80);
    });
    expect(boundsCalls(bridge)).toHaveLength(2);
  });
});

describe('batas atas dari --headroom-offset, jendela pendek (N2, N10)', () => {
  test('batas atas diurai dari calc(rem + px) pada elemen akar, tanpa elemen penanda', async () => {
    document.documentElement.style.setProperty('--headroom-offset', 'calc(3.5rem + 200px)');
    rect = { x: 100, y: 230, width: 800, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    // 3.5rem = 56px (huruf akar 16px) + 200px = 256 > 230: badan tertutup bar yang menempel.
    expect(await screen.findByText('Gulir ke penampil agar terlihat')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="viewer-band"]')).toBeNull();
    expect(boundsCalls(bridge)).toHaveLength(0);
    document.documentElement.style.setProperty('--headroom-offset', '56px');
    await waitFor(() => expect(boundsCalls(bridge)).toHaveLength(1));
  });

  test('jendela lebih pendek daripada badan + header: keterangan "terlalu pendek", bukan gulir', async () => {
    window.innerHeight = 400;
    rect = { x: 100, y: 100, width: 800, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    expect(await screen.findByText('Jendela terlalu pendek untuk penampil')).toBeInTheDocument();
    expect(screen.queryByText('Gulir ke penampil agar terlihat')).toBeNull();
    expect(boundsCalls(bridge)).toHaveLength(0);
  });

  test('cukup tinggi tetapi tergulir: keterangan gulir, bukan "terlalu pendek"', async () => {
    window.innerHeight = 768;
    rect = { x: 100, y: -300, width: 800, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    expect(await screen.findByText('Gulir ke penampil agar terlihat')).toBeInTheDocument();
    expect(screen.queryByText('Jendela terlalu pendek untuk penampil')).toBeNull();
  });
});

describe('forcedHidden: Panel web disembunyikan dari luar (Task 6)', () => {
  test('web-off menyembunyikan tampilan lewat setVisible(false), bukan close', async () => {
    const bridge = createFakeBridge();
    const { rerender } = render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
    rerender(<Harness bridge={bridge} forcedHidden="web-off" />);
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    expect(screen.getByText('Panel web disembunyikan')).toBeInTheDocument();
    expect(bridge.deviceWebCalls.some((c) => c.name === 'close')).toBe(false);
    // Tanpa kotak baru selagi dipaksa sembunyi.
    const before = boundsCalls(bridge).length;
    rect = { ...rect, x: 170 };
    await act(async () => {
      await sleep(80);
    });
    expect(boundsCalls(bridge)).toHaveLength(before);
  });

  test('kembali dari web-off memanggil setVisible(true) TANPA reload', async () => {
    const bridge = createFakeBridge();
    const { rerender } = render(<Harness bridge={bridge} forcedHidden="web-off" />);
    await openLoaded(bridge);
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    rerender(<Harness bridge={bridge} />);
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
    expect(bridge.deviceWebCalls.some((c) => c.name === 'reload')).toBe(false);
  });

  // Fix item 3 (putaran perbaikan review): `WorkbenchFrame` dapat MELEPAS region `wb-editor` seluruhnya (Tunggal,
  // eye button toolbar -> `showWeb=false`) dalam satu commit, jadi `DeviceWebPanel` UNMOUNT langsung tanpa pernah
  // merender ulang dengan `forcedHidden='web-off'` baru (lihat tes lain di atas yang hanya `rerender`, bukan
  // unmount). Tanpa efek unmount khusus, `setVisible(false)` tak pernah terpanggil lewat jalur itu.
  test('dilepas (unmount) selagi tampil: setVisible(false) terpanggil terakhir, apa pun sebabnya (fix item 3)', async () => {
    const bridge = createFakeBridge();
    const { unmount } = render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() => expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: true }));
    unmount();
    expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false });
  });

  test('drag dan panel-overlay juga menyembunyikan dengan keterangannya sendiri', async () => {
    const bridge = createFakeBridge();
    const { rerender } = render(<Harness bridge={bridge} forcedHidden="drag" />);
    await openLoaded(bridge);
    expect(
      await screen.findByText('Penampil disembunyikan selagi ukuran panel diubah'),
    ).toBeInTheDocument();
    rerender(<Harness bridge={bridge} forcedHidden="panel-overlay" />);
    expect(
      await screen.findByText('Penampil disembunyikan selama panel melayang terbuka'),
    ).toBeInTheDocument();
  });
});

describe('tanpa teks sertifikat di UI penampil', () => {
  test('bilah alamat dan keterangan tidak pernah menyebut sertifikat/TLS', async () => {
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} forcedHidden="web-off" />);
    await openLoaded(bridge);
    expect(document.body.textContent).not.toMatch(/sertifikat|certificate|\bTLS\b/i);
  });
});
