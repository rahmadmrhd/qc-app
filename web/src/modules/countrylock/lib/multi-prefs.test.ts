import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  loadMultiPrefs,
  MULTI_CONCURRENCY_DEFAULT,
  MULTI_PREFS_KEY,
  saveMultiPrefs,
} from './multi-prefs';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('multi-prefs', () => {
  test('bawaan hanya Concurrent; tanpa IP dikecualikan', () => {
    expect(loadMultiPrefs()).toEqual({ concurrency: MULTI_CONCURRENCY_DEFAULT });
  });

  test('menyimpan dan memulihkan Concurrent', () => {
    saveMultiPrefs({ concurrency: 12 });
    expect(JSON.parse(localStorage.getItem(MULTI_PREFS_KEY) ?? 'null')).toEqual({
      concurrency: 12,
    });
    expect(loadMultiPrefs()).toEqual({ concurrency: 12 });
  });

  test('simpanan lama yang masih memuat excludeIp dibaca tanpa galat dan field-nya dibuang', () => {
    localStorage.setItem(
      MULTI_PREFS_KEY,
      JSON.stringify({ concurrency: 9, excludeIp: '10.0.0.1' }),
    );
    const prefs = loadMultiPrefs();
    expect(prefs).toEqual({ concurrency: 9 });
    expect('excludeIp' in prefs).toBe(false);
  });

  test('Concurrent di luar 1-32 atau data rusak jatuh ke bawaan', () => {
    localStorage.setItem(MULTI_PREFS_KEY, JSON.stringify({ concurrency: 99 }));
    expect(loadMultiPrefs().concurrency).toBe(MULTI_CONCURRENCY_DEFAULT);
    localStorage.setItem(MULTI_PREFS_KEY, '{rusak');
    expect(loadMultiPrefs().concurrency).toBe(MULTI_CONCURRENCY_DEFAULT);
  });
});
