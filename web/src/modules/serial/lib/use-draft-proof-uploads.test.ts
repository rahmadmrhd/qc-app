import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDraftProofUploads } from './use-draft-proof-uploads';

describe('useDraftProofUploads', () => {
  it('kunci simpan menolak percobaan kedua, juga dari tampilan yang sama', () => {
    const token = {};
    const { result } = renderHook(() => useDraftProofUploads(vi.fn()));
    act(() => {
      expect(result.current.lockSave(token)).toBe(true);
      expect(result.current.lockSave(token)).toBe(false);
      result.current.unlockSave(token);
      expect(result.current.lockSave({})).toBe(true);
    });
  });
});
