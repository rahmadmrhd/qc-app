import { describe, expect, test } from 'bun:test';
import {
  CANDIDATE_IDLE_MS,
  CANDIDATES_SHOWN,
  createCandidateTracker,
  READINGS_NEEDED,
  SEEN_MAX,
} from './candidates';

describe('createCandidateTracker', () => {
  test('konstanta sesuai spek', () => {
    expect(READINGS_NEEDED).toBe(5);
    expect(CANDIDATE_IDLE_MS).toBe(5000);
    expect(CANDIDATES_SHOWN).toBe(3);
  });

  test('bacaan ke-1 sampai ke-4 null, ke-5 mengembalikan Accepted dan mengosongkan daftar', () => {
    const tracker = createCandidateTracker();
    const pair = { username: 'admin', password: 'PW1' };

    for (let i = 1; i <= 4; i++) {
      expect(tracker.read(pair, 1000 + i * 100)).toBeNull();
      expect(tracker.list()).toEqual([{ username: 'admin', password: 'PW1', count: i }]);
    }

    expect(tracker.read(pair, 1500)).toEqual({
      username: 'admin',
      password: 'PW1',
      seen: [],
    });
    expect(tracker.list()).toEqual([]);
    expect(tracker.msLeft(1500)).toBe(0);
  });

  test('seen memuat password lain username sama urut count', () => {
    const tracker = createCandidateTracker();
    tracker.read({ username: 'admin', password: 'LOW' }, 1000);
    tracker.read({ username: 'other', password: 'IGNORE' }, 1050);
    tracker.read({ username: 'admin', password: 'HIGH' }, 1100);
    tracker.read({ username: 'admin', password: 'HIGH' }, 1200);
    tracker.read({ username: 'admin', password: 'HIGH' }, 1300);
    tracker.read({ username: 'admin', password: 'MAIN' }, 1400);
    tracker.read({ username: 'admin', password: 'MAIN' }, 1500);
    tracker.read({ username: 'admin', password: 'MAIN' }, 1600);
    tracker.read({ username: 'admin', password: 'MAIN' }, 1700);

    const accepted = tracker.read({ username: 'admin', password: 'MAIN' }, 1800);
    expect(accepted).toEqual({
      username: 'admin',
      password: 'MAIN',
      seen: ['HIGH', 'LOW'],
    });
  });

  test('list diurutkan count menurun dan maksimal CANDIDATES_SHOWN', () => {
    const tracker = createCandidateTracker();
    tracker.read({ username: 'u', password: 'A' }, 100);
    tracker.read({ username: 'u', password: 'B' }, 200);
    tracker.read({ username: 'u', password: 'B' }, 300);
    tracker.read({ username: 'u', password: 'C' }, 400);
    tracker.read({ username: 'u', password: 'C' }, 500);
    tracker.read({ username: 'u', password: 'C' }, 600);
    tracker.read({ username: 'u', password: 'D' }, 700);

    expect(tracker.list()).toEqual([
      { username: 'u', password: 'C', count: 3 },
      { username: 'u', password: 'B', count: 2 },
      { username: 'u', password: 'A', count: 1 },
    ]);
  });

  test('pick mengembalikan Accepted dengan seen dan mengosongkan daftar', () => {
    const tracker = createCandidateTracker();
    tracker.read({ username: 'u', password: 'ALT' }, 100);
    tracker.read({ username: 'u', password: 'ALT' }, 200);
    tracker.read({ username: 'u', password: 'MAIN' }, 300);

    expect(tracker.pick({ username: 'u', password: 'MAIN' })).toEqual({
      username: 'u',
      password: 'MAIN',
      seen: ['ALT'],
    });
    expect(tracker.list()).toEqual([]);
  });

  test('expire mengosongkan tepat di now + 5000, tidak di now + 4999', () => {
    const tracker = createCandidateTracker();
    expect(tracker.msLeft(1000)).toBe(0);
    expect(tracker.expire(1000)).toBe(false);

    tracker.read({ username: 'u', password: 'P1' }, 1000);
    expect(tracker.msLeft(5999)).toBe(1);
    expect(tracker.expire(5999)).toBe(false);
    expect(tracker.list()).toHaveLength(1);

    expect(tracker.msLeft(6000)).toBe(0);
    expect(tracker.expire(6000)).toBe(true);
    expect(tracker.list()).toEqual([]);
  });

  test('reset mengosongkan daftar dan timer', () => {
    const tracker = createCandidateTracker();
    tracker.read({ username: 'u', password: 'P1' }, 1000);
    tracker.reset();
    expect(tracker.list()).toEqual([]);
    expect(tracker.msLeft(1000)).toBe(0);
  });
});

test('seen dipotong ke SEEN_MAX, paling sering lebih dulu', () => {
  const tracker = createCandidateTracker();
  for (let i = 0; i < SEEN_MAX + 2; i += 1) tracker.read({ username: 'u', password: `P${i}` }, i);
  tracker.read({ username: 'u', password: `P${SEEN_MAX + 1}` }, 50);
  const { seen } = tracker.pick({ username: 'u', password: 'MAIN' });
  expect(seen).toHaveLength(SEEN_MAX);
  expect(seen[0]).toBe(`P${SEEN_MAX + 1}`);
});
