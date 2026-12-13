import { renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useWorkbenchHeight } from './use-workbench-height';

afterEach(() => {
  document.body.innerHTML = '';
});

test('tanpa spanduk: calc(100dvh - 3.5rem - 0px)', () => {
  const { result } = renderHook(() => useWorkbenchHeight());
  expect(result.current).toBe('calc(100dvh - 3.5rem - 0px)');
});

test('spanduk [data-app-banner] tampil: tingginya ikut dikurangi', () => {
  const banner = document.createElement('div');
  banner.setAttribute('data-app-banner', '');
  banner.getBoundingClientRect = () =>
    ({
      height: 40,
      width: 0,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      },
    }) as DOMRect;
  document.body.appendChild(banner);
  const { result } = renderHook(() => useWorkbenchHeight());
  expect(result.current).toBe('calc(100dvh - 3.5rem - 40px)');
});
