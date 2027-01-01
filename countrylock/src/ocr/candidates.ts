// Pelacak kandidat bacaan OCR berulang dan batas waktu diam. Murni: tanpa node:* atau DOM.

export const READINGS_NEEDED = 5;
export const CANDIDATE_IDLE_MS = 5000;
export const CANDIDATES_SHOWN = 3;
/** Batas `seen` per scan; dipakai juga skema jembatan `credentials.addScan`. */
export const SEEN_MAX = 10;

export interface Candidate {
  username: string;
  password: string;
  count: number;
}

export interface Accepted {
  username: string;
  password: string;
  seen: string[];
}

interface CandidateEntry {
  username: string;
  password: string;
  count: number;
}

function pairKey(username: string, password: string): string {
  return `${username}\u0000${password}`;
}

export function createCandidateTracker(): {
  read(pair: { username: string; password: string }, now: number): Accepted | null;
  pick(pair: { username: string; password: string }): Accepted;
  list(): Candidate[];
  msLeft(now: number): number;
  expire(now: number): boolean;
  reset(): void;
} {
  const entries = new Map<string, CandidateEntry>();
  let lastValidAt: number | null = null;

  const reset = (): void => {
    entries.clear();
    lastValidAt = null;
  };

  const expire = (now: number): boolean => {
    if (lastValidAt === null) {
      return false;
    }
    if (now - lastValidAt >= CANDIDATE_IDLE_MS) {
      reset();
      return true;
    }
    return false;
  };

  const buildAccepted = (pair: { username: string; password: string }): Accepted => {
    const seen = Array.from(entries.values())
      .filter((entry) => entry.username === pair.username && entry.password !== pair.password)
      .sort((a, b) => b.count - a.count)
      .slice(0, SEEN_MAX)
      .map((entry) => entry.password);

    return {
      username: pair.username,
      password: pair.password,
      seen,
    };
  };

  const read = (pair: { username: string; password: string }, now: number): Accepted | null => {
    expire(now);
    lastValidAt = now;

    const key = pairKey(pair.username, pair.password);
    const existing = entries.get(key);
    const count = existing ? existing.count + 1 : 1;

    if (existing) {
      existing.count = count;
    } else {
      entries.set(key, { username: pair.username, password: pair.password, count });
    }

    if (count >= READINGS_NEEDED) {
      const accepted = buildAccepted(pair);
      reset();
      return accepted;
    }

    return null;
  };

  const pick = (pair: { username: string; password: string }): Accepted => {
    const accepted = buildAccepted(pair);
    reset();
    return accepted;
  };

  const list = (): Candidate[] => {
    return Array.from(entries.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, CANDIDATES_SHOWN)
      .map((entry) => ({
        username: entry.username,
        password: entry.password,
        count: entry.count,
      }));
  };

  const msLeft = (now: number): number => {
    if (lastValidAt === null) {
      return 0;
    }
    return Math.min(CANDIDATE_IDLE_MS, Math.max(0, CANDIDATE_IDLE_MS - (now - lastValidAt)));
  };

  return { read, pick, list, msLeft, expire, reset };
}
