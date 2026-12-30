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
