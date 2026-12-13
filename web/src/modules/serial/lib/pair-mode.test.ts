import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';
import { usePairMode } from './pair-mode';

beforeEach(() => localStorage.clear());

test('mode tersimpan per pengguna dan fase kolom dimulai dari 1', () => {
  const a = renderHook(() => usePairMode('a@x.id'));
  expect(a.result.current.mode).toBe('pairwise');
  expect(a.result.current.columnPhase).toBe(1);
  act(() => a.result.current.setMode('columns'));
  act(() => a.result.current.startColumn2());
  expect(a.result.current.columnPhase).toBe(2);
  const again = renderHook(() => usePairMode('a@x.id'));
  expect(again.result.current.mode).toBe('columns');
  expect(again.result.current.columnPhase).toBe(1);
  const other = renderHook(() => usePairMode('b@x.id'));
  expect(other.result.current.mode).toBe('pairwise');
});

test('berganti mode mengembalikan fase ke 1', () => {
  const hook = renderHook(() => usePairMode('a@x.id'));
  act(() => hook.result.current.setMode('columns'));
  act(() => hook.result.current.startColumn2());
  act(() => hook.result.current.setMode('pairwise'));
  expect(hook.result.current.columnPhase).toBe(1);
});
