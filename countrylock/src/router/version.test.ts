// Tes pembacaan versi mayor RouterOS (murni).
import { describe, expect, test } from 'bun:test';
import { routerMajor } from './version';

describe('routerMajor', () => {
  test('mengambil bilangan sebelum titik pertama', () => {
    expect(routerMajor('7.22.2 (stable)')).toBe(7);
    expect(routerMajor('6.48.6 (long-term)')).toBe(6);
    expect(routerMajor('7.13')).toBe(7);
  });

  test('tak terbaca = null', () => {
    expect(routerMajor('')).toBeNull();
    expect(routerMajor('abc')).toBeNull();
    expect(routerMajor('x.1')).toBeNull();
  });
});
