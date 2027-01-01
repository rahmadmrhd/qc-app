import { describe, expect, test } from 'bun:test';
import { ALTERNATIVE_ATTEMPTS_MAX, createAttemptMemory, pairKey } from './attempt-memory';

describe('attempt-memory', () => {
  test('ALTERNATIVE_ATTEMPTS_MAX adalah 6', () => {
    expect(ALTERNATIVE_ATTEMPTS_MAX).toBe(6);
  });

  test('createAttemptMemory membuat memori kosong terpisah per pemanggilan', () => {
    const a = createAttemptMemory();
    const b = createAttemptMemory();
    expect(a.rejected.size).toBe(0);
    expect(a.alternatives).toBe(0);
    a.rejected.add(pairKey({ username: 'admin', password: 'pw1' }));
    a.alternatives = 1;
    expect(b.rejected.size).toBe(0);
    expect(b.alternatives).toBe(0);
  });

  test('pairKey memakai pemisah null agar pasangan berbeda tidak bertabrakan', () => {
    expect(pairKey({ username: 'a', password: 'bc' })).toBe('a\u0000bc');
    expect(pairKey({ username: 'a', password: 'bc' })).not.toBe(
      pairKey({ username: 'ab', password: 'c' }),
    );
  });
});
