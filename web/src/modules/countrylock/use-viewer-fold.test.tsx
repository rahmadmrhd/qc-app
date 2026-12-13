import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';
import { WORKBENCH_PREFS_KEY } from './lib/workbench-prefs';
import { useViewerFold } from './use-viewer-fold';

beforeEach(() => localStorage.clear());

test('bawaan terbuka; setOpen menyimpan pilihan dan dibaca lagi saat dipasang ulang', () => {
  const first = renderHook(() => useViewerFold());
  expect(first.result.current.open).toBe(true);
  act(() => first.result.current.setOpen(false));
  expect(first.result.current.open).toBe(false);
  expect(JSON.parse(localStorage.getItem(WORKBENCH_PREFS_KEY) ?? 'null')).toEqual({
    viewerOpen: false,
  });
  first.unmount();
  expect(renderHook(() => useViewerFold()).result.current.open).toBe(false);
});

test('data rusak di penyimpanan memakai bawaan', () => {
  localStorage.setItem(WORKBENCH_PREFS_KEY, '{rusak');
  expect(renderHook(() => useViewerFold()).result.current.open).toBe(true);
});
