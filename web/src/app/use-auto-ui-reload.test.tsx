import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { holdAutoInject, resetBusyForTests } from './pwa/busy';
import { useAutoUiReload } from './use-auto-ui-reload';

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  resetBusyForTests();
});
afterEach(() => vi.useRealTimers());

test('muat ulang otomatis ditahan selama Auto Inject menyala, lalu jalan sesudah dimatikan', async () => {
  const reload = vi.fn(async () => true);
  const release = holdAutoInject();
  renderHook(() => useAutoUiReload('v2', reload));
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(reload).not.toHaveBeenCalled();
  release();
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(reload).toHaveBeenCalledTimes(1);
});

test('versi ditandai sudah dicoba hanya bila hook ini sendiri yang memuat ulang', async () => {
  const reload = vi.fn(async () => true);
  renderHook(() => useAutoUiReload('v2', reload));
  // Muat ulang lain (klik notifikasi, login) sebelum hook bertindak.
  window.dispatchEvent(new Event('pagehide'));
  expect(sessionStorage.getItem('qc.ui.autoReload')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  expect(reload).toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(sessionStorage.getItem('qc.ui.autoReload')).toBe('v2');
});

test('muat ulang yang ditunda proses utama tidak menandai versi dan dicoba lagi', async () => {
  const reload = vi.fn(async () => 'deferred' as const);
  renderHook(() => useAutoUiReload('v2', reload));
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  expect(reload.mock.calls.length).toBeGreaterThan(1);
  // Muat ulang lain (klik notifikasi, login) sesudah penundaan.
  window.dispatchEvent(new Event('pagehide'));
  expect(sessionStorage.getItem('qc.ui.autoReload')).toBeNull();
});

test('muat ulang yang gagal tidak menandai versi dan tidak diulang', async () => {
  const reload = vi.fn(async () => false);
  renderHook(() => useAutoUiReload('v2', reload));
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  window.dispatchEvent(new Event('pagehide'));
  expect(sessionStorage.getItem('qc.ui.autoReload')).toBeNull();
  expect(reload).toHaveBeenCalledTimes(1);
});
