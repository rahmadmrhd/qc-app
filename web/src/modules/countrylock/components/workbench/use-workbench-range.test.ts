import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { rangeOf, useWorkbenchRange } from './use-workbench-range';

test('rangeOf: >=1100 wide, 900-1099 mid, selain itu small', () => {
  expect(rangeOf(1100)).toBe('wide');
  expect(rangeOf(1099)).toBe('mid');
  expect(rangeOf(900)).toBe('mid');
  expect(rangeOf(899)).toBe('small');
});

let notify: () => void = () => undefined;
const original = globalThis.ResizeObserver;

beforeEach(() => {
  class FakeObserver {
    constructor(cb: () => void) {
      notify = cb;
    }
    observe() {
      return undefined;
    }
    unobserve() {
      return undefined;
    }
    disconnect() {
      return undefined;
    }
  }
  globalThis.ResizeObserver = FakeObserver as unknown as typeof ResizeObserver;
});

afterEach(() => {
  globalThis.ResizeObserver = original;
});

function elementOfWidth(initial: number) {
  const element = document.createElement('div');
  const state = { width: initial };
  vi.spyOn(element, 'getBoundingClientRect').mockImplementation(
    () => ({ width: state.width }) as DOMRect,
  );
  return { element, state };
}

test('useWorkbenchRange mengikuti lebar elemen saat ukuran berubah', () => {
  const { element, state } = elementOfWidth(1300);
  const { result } = renderHook(() => useWorkbenchRange({ current: element }));
  expect(result.current).toBe('wide');
  state.width = 1000;
  act(() => notify());
  expect(result.current).toBe('mid');
  state.width = 800;
  act(() => notify());
  expect(result.current).toBe('small');
});

test('lebar 0 (belum ditata) tidak mengubah rentang awal wide', () => {
  const { element } = elementOfWidth(0);
  const { result } = renderHook(() => useWorkbenchRange({ current: element }));
  expect(result.current).toBe('wide');
});

test('mengukur lebar awal saat dipasang', () => {
  const { element } = elementOfWidth(850);
  const { result } = renderHook(() => useWorkbenchRange({ current: element }));
  expect(result.current).toBe('small');
});
