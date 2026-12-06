import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createFakeBridge, type FakeBridge } from '../fake-bridge';
import { WORKBENCH_PREFS_KEY } from '../lib/workbench-prefs';
import { useDeviceWeb } from '../use-device-web';
import { DeviceWebPanel } from './device-web-panel';

let rect = { x: 100, y: 200, width: 800, height: 500 };
let spy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  rect = { x: 100, y: 200, width: 800, height: 500 };
  spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    ...rect,
    top: rect.y,
    left: rect.x,
    right: 0,
    bottom: 0,
    toJSON() {},
  }));
});

afterEach(() => {
  spy.mockRestore();
  document.body.innerHTML = '';
  document.body.removeAttribute('data-scroll-locked');
});

function Harness({
  bridge,
  blocked = false,
  activeMac = null,
  onOpenInBrowser,
  onRetry,
}: {
  bridge: FakeBridge;
  blocked?: boolean;
  activeMac?: string | null;
  onOpenInBrowser?: (mac: string) => void;
  onRetry?: () => void;
}) {
  const device = useDeviceWeb(bridge);
  return (
    <DeviceWebPanel
      device={device}
      blocked={blocked}
      activeMac={activeMac}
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

  test('Buka di peramban hanya ada bila ada MAC aktif dan memanggil jalur dengan MAC itu', async () => {
    const bridge = createFakeBridge();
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
      return (
        <>
          <button type="button" onClick={() => void device.open({ kind: 'single', brandId: 'b' })}>
            buka
          </button>
          <DeviceWebPanel device={device} blocked={false} />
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
    rect = { ...rect, x: 321 };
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
      rect: { x: 321, y: 200, width: 800, height: 500 },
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
    rect = { ...rect, x: 777 };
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
    rect = { x: 10, y: 10, width: 300, height: 500 };
    const bridge = createFakeBridge();
    render(<Harness bridge={bridge} />);
    await openLoaded(bridge);
    await waitFor(() =>
      expect(lastVisible(bridge)).toEqual({ name: 'setVisible', visible: false }),
    );
    expect(await screen.findByText('Ruang terlalu kecil untuk penampil')).toBeInTheDocument();
    expect(boundsCalls(bridge)).toHaveLength(0);
    rect = { x: 10, y: 10, width: 800, height: 150 };
    await act(async () => {
      await sleep(60);
    });
    expect(boundsCalls(bridge)).toHaveLength(0);
    rect = { x: 10, y: 10, width: 800, height: 400 };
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
