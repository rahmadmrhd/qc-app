import { describe, expect, test } from 'bun:test';
import { WIDGET_IDS } from '@shared/dashboard';
import { validateDashboardQuery } from './validate';

const RANGE = { from: '2026-11-01', to: '2026-11-09' };

// Penolakan dini daftar widget terlalu panjang (review PR 217-221): satu pesan, bukan satu galat per entri.
describe('validateDashboardQuery: daftar widget terlalu panjang', () => {
  test('lebih dari semua WIDGET_IDS = SATU galat pada field widgets', () => {
    const widgets = Array.from({ length: WIDGET_IDS.length * 1000 }, () => ({ id: 'hs.created' }));
    let fields: Record<string, string> | undefined;
    try {
      validateDashboardQuery({ filter: RANGE, widgets });
    } catch (error) {
      fields = (error as { fields?: Record<string, string> }).fields;
    }
    expect(fields).toBeDefined();
    expect(Object.keys(fields ?? {})).toEqual(['widgets']);
  });

  test('tepat sebanyak WIDGET_IDS tetap sah', () => {
    const widgets = WIDGET_IDS.map((id) => ({ id }));
    expect(() => validateDashboardQuery({ filter: RANGE, widgets })).not.toThrow();
  });
});
