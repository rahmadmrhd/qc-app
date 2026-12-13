import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { useOverlayOpen } from './use-overlay-open';

afterEach(() => {
  document.body.innerHTML = '';
  document.body.removeAttribute('data-scroll-locked');
});

function addLayer(attributes: Record<string, string>): HTMLElement {
  const element = document.createElement('div');
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  act(() => {
    document.body.appendChild(element);
  });
  return element;
}

describe('useOverlayOpen', () => {
  test('false saat tak ada lapisan', () => {
    const { result } = renderHook(() => useOverlayOpen());
    expect(result.current).toBe(false);
  });

  test.each([
    ['dialog', { role: 'dialog' }],
    ['alertdialog', { role: 'alertdialog' }],
    ['listbox', { role: 'listbox' }],
    ['menu', { role: 'menu' }],
    ['wrapper popper', { 'data-radix-popper-content-wrapper': '' }],
  ])('%s: true saat muncul, false saat dihapus', async (_name, attributes) => {
    const { result } = renderHook(() => useOverlayOpen());
    const layer = addLayer(attributes);
    await waitFor(() => expect(result.current).toBe(true));
    act(() => {
      layer.remove();
    });
    await waitFor(() => expect(result.current).toBe(false));
  });

  test('data-scroll-locked pada body: true saat dipasang, false saat dilepas', async () => {
    const { result } = renderHook(() => useOverlayOpen());
    act(() => {
      document.body.setAttribute('data-scroll-locked', '1');
    });
    await waitFor(() => expect(result.current).toBe(true));
    act(() => {
      document.body.removeAttribute('data-scroll-locked');
    });
    await waitFor(() => expect(result.current).toBe(false));
  });

  test('lapisan yang disembunyikan tidak dihitung, dan dihitung lagi saat ditampilkan', async () => {
    const { result } = renderHook(() => useOverlayOpen());
    const layer = addLayer({ role: 'dialog', style: 'display: none' });
    await waitFor(() => expect(result.current).toBe(false));
    act(() => {
      layer.style.display = 'block';
    });
    await waitFor(() => expect(result.current).toBe(true));
  });

  test('dua lapisan: tetap true sampai yang terakhir hilang', async () => {
    const { result } = renderHook(() => useOverlayOpen());
    const first = addLayer({ role: 'menu' });
    const second = addLayer({ role: 'dialog' });
    await waitFor(() => expect(result.current).toBe(true));
    act(() => {
      first.remove();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(true);
    act(() => {
      second.remove();
    });
    await waitFor(() => expect(result.current).toBe(false));
  });

  test('lapisan yang sudah ada saat dipasang terdeteksi; pengamat dilepas saat unmount', async () => {
    addLayer({ role: 'dialog' });
    const { result, unmount } = renderHook(() => useOverlayOpen());
    expect(result.current).toBe(true);
    unmount();
    addLayer({ role: 'menu' });
    expect(result.current).toBe(true);
  });

  test('tooltip (popper berisi role="tooltip") bukan lapisan', async () => {
    const { result } = renderHook(() => useOverlayOpen());
    const wrapper = addLayer({ 'data-radix-popper-content-wrapper': '' });
    const tip = document.createElement('span');
    tip.setAttribute('role', 'tooltip');
    act(() => {
      wrapper.appendChild(tip);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(false);
  });

  test('penanda struktural Radix: saudara portal ber-data-aria-hidden atau inert pada body = lapisan', async () => {
    const { result } = renderHook(() => useOverlayOpen());
    const root = addLayer({});
    act(() => {
      root.setAttribute('data-aria-hidden', 'true');
    });
    await waitFor(() => expect(result.current).toBe(true));
    act(() => {
      root.removeAttribute('data-aria-hidden');
    });
    await waitFor(() => expect(result.current).toBe(false));
    act(() => {
      root.setAttribute('inert', '');
    });
    await waitFor(() => expect(result.current).toBe(true));
  });

  test('inert di dalam halaman (bukan anak langsung body, mis. bar headroom) bukan lapisan', async () => {
    const { result } = renderHook(() => useOverlayOpen());
    const root = addLayer({});
    const inner = document.createElement('div');
    act(() => {
      root.appendChild(inner);
      inner.setAttribute('inert', '');
      inner.setAttribute('aria-hidden', 'true');
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(false);
  });

  test('sidebar terbuka: lapisan hanya di rentang overlay (768-959 px), mengikuti ukuran jendela', async () => {
    window.innerWidth = 900;
    const { result } = renderHook(() => useOverlayOpen());
    addLayer({ 'data-slot': 'sidebar', 'data-state': 'expanded' });
    await waitFor(() => expect(result.current).toBe(true));
    act(() => {
      window.innerWidth = 1200;
      window.dispatchEvent(new Event('resize'));
    });
    await waitFor(() => expect(result.current).toBe(false));
    act(() => {
      window.innerWidth = 900;
      window.dispatchEvent(new Event('resize'));
    });
    await waitFor(() => expect(result.current).toBe(true));
    window.innerWidth = 1024;
  });

  test('sidebar tertutup bukan lapisan', async () => {
    window.innerWidth = 900;
    const { result } = renderHook(() => useOverlayOpen());
    addLayer({ 'data-slot': 'sidebar', 'data-state': 'collapsed' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(false);
    window.innerWidth = 1024;
  });
});

describe('useOverlayOpen: penggabungan mutasi per bingkai (N9)', () => {
  test('rentetan mutasi dinilai sekali per bingkai, bukan sekali per mutasi', async () => {
    const queued: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      queued.push(callback);
      return queued.length;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const query = vi.spyOn(document, 'querySelectorAll');
    try {
      const { result } = renderHook(() => useOverlayOpen());
      const baseline = query.mock.calls.length;
      act(() => {
        for (let i = 0; i < 25; i += 1) {
          const element = document.createElement('div');
          element.setAttribute(i === 24 ? 'role' : 'data-x', i === 24 ? 'dialog' : String(i));
          document.body.appendChild(element);
        }
      });
      await act(async () => {
        await Promise.resolve();
      });
      // Belum ada bingkai: tak ada penilaian tambahan, dan hanya satu bingkai diminta untuk 25 mutasi.
      expect(raf).toHaveBeenCalledTimes(1);
      expect(query.mock.calls.length).toBe(baseline);
      expect(result.current).toBe(false);
      await act(async () => {
        for (const callback of queued.splice(0)) callback(0);
      });
      expect(query.mock.calls.length).toBe(baseline + 1);
      expect(result.current).toBe(true);
    } finally {
      raf.mockRestore();
      cancel.mockRestore();
      query.mockRestore();
    }
  });

  test('dilepas sebelum bingkai tiba: bingkai dibatalkan', async () => {
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    const { unmount } = renderHook(() => useOverlayOpen());
    addLayer({ role: 'menu' });
    await act(async () => {
      await Promise.resolve();
    });
    unmount();
    expect(cancel).toHaveBeenCalled();
    cancel.mockRestore();
  });
});
