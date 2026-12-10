import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';
import { DEFAULT_LAYOUT, layoutKey, loadLayout } from './lib/layout-prefs';
import { useWorkbenchLayout } from './use-workbench-layout';

beforeEach(() => localStorage.clear());

test('tanpa data tersimpan memakai susunan bawaan', () => {
  const { result } = renderHook(() => useWorkbenchLayout('a@x.com'));
  expect(result.current.prefs).toEqual(DEFAULT_LAYOUT);
});

test('applyPreset menulis ke localStorage akun itu', () => {
  const { result } = renderHook(() => useWorkbenchLayout('A@x.com'));
  act(() => result.current.applyPreset('Ringkas'));
  expect(result.current.prefs.preset).toBe('Ringkas');
  expect(result.current.prefs.showBottom).toBe(false);
  expect(JSON.parse(localStorage.getItem(layoutKey('a@x.com')) as string).preset).toBe('Ringkas');
});

test('mengubah bendera atau ukuran dari preset menamai susunan Kustom', () => {
  const { result } = renderHook(() => useWorkbenchLayout('a@x.com'));
  act(() => result.current.applyPreset('Standar'));
  act(() => result.current.setFlag('showStatus', false));
  expect(result.current.prefs.preset).toBe('Kustom');
  expect(loadLayout('a@x.com').showStatus).toBe(false);
  act(() => result.current.applyPreset('Standar'));
  act(() => result.current.setSizes({ panel: 400 }));
  expect(result.current.prefs.preset).toBe('Kustom');
  expect(result.current.prefs.sizes.panel).toBe(400);
});

test('setFlag showWeb menulis localStorage dan tidak ditimpa saat preset diterapkan ulang', () => {
  const { result } = renderHook(() => useWorkbenchLayout('a@x.com'));
  act(() => result.current.setFlag('showWeb', false));
  expect(result.current.prefs.showWeb).toBe(false);
  expect(result.current.prefs.preset).toBe('Kustom');
  expect(loadLayout('a@x.com').showWeb).toBe(false);
  act(() => result.current.applyPreset('Ringkas'));
  expect(result.current.prefs.showWeb).toBe(false);
});

test('setBottomTab menyimpan tab tanpa mengubah nama preset', () => {
  const { result } = renderHook(() => useWorkbenchLayout('a@x.com'));
  act(() => result.current.setBottomTab('log'));
  expect(result.current.prefs.bottomTab).toBe('log');
  expect(result.current.prefs.preset).toBe('Standar');
  expect(loadLayout('a@x.com').bottomTab).toBe('log');
});

test('beberapa mutasi beruntun dalam satu tik semuanya tersimpan', () => {
  const { result } = renderHook(() => useWorkbenchLayout('a@x.com'));
  act(() => {
    result.current.setFlag('showPanel', false);
    result.current.setSizes({ bottom: 150 });
  });
  expect(result.current.prefs.showPanel).toBe(false);
  expect(result.current.prefs.sizes.bottom).toBe(150);
  expect(loadLayout('a@x.com')).toMatchObject({ showPanel: false, sizes: { bottom: 150 } });
});

test('reset mengembalikan bawaan dan menyimpannya', () => {
  const { result } = renderHook(() => useWorkbenchLayout('a@x.com'));
  act(() => result.current.applyPreset('Fokus penampil'));
  act(() => result.current.reset());
  expect(result.current.prefs).toEqual(DEFAULT_LAYOUT);
  expect(loadLayout('a@x.com')).toEqual(DEFAULT_LAYOUT);
});

test('render ulang dengan email berbeda memuat susunan akun itu dan tidak menulis ke akun lama', () => {
  const { result, rerender } = renderHook(({ email }) => useWorkbenchLayout(email), {
    initialProps: { email: 'a@x.com' as string | null },
  });
  act(() => result.current.applyPreset('Ringkas'));
  rerender({ email: 'b@x.com' });
  expect(result.current.prefs).toEqual(DEFAULT_LAYOUT);
  act(() => result.current.applyPreset('Fokus penampil'));
  expect(loadLayout('a@x.com').preset).toBe('Ringkas');
  expect(loadLayout('b@x.com').preset).toBe('Fokus penampil');
  rerender({ email: 'a@x.com' });
  expect(result.current.prefs.preset).toBe('Ringkas');
  rerender({ email: null });
  expect(result.current.prefs).toEqual(DEFAULT_LAYOUT);
});
