import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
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
});
