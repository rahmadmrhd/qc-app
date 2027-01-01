// Pencocokan dan pembuatan alternatif untuk huruf mirip hasil OCR. Murni: tanpa node:* atau DOM.

import type { Charset } from './label-format';

export const ALTERNATIVES_MAX = 3;

const SIMILAR_GROUPS: Record<Charset, readonly string[]> = {
  upper: ['0O', '1I', '8B', '5S', '2Z'],
  mixed: ['0oO', '1Il', '8B', '5Ss', '2Zz', '9g'],
};

function buildCharGroupMap(groups: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const group of groups) {
    for (const ch of group) {
      map.set(ch, group);
    }
  }
  return map;
}

const CHAR_GROUP_MAP: Record<Charset, Map<string, string>> = {
  upper: buildCharGroupMap(SIMILAR_GROUPS.upper),
  mixed: buildCharGroupMap(SIMILAR_GROUPS.mixed),
};

export function isSimilarChar(c: string, charset: Charset): boolean {
  if (c.length !== 1) {
    return false;
  }
  return CHAR_GROUP_MAP[charset].has(c);
}

export function sameUpToSimilar(a: string, b: string, charset: Charset): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const map = CHAR_GROUP_MAP[charset];
  for (let i = 0; i < a.length; i++) {
    const ca = a.charAt(i);
    const cb = b.charAt(i);
    if (ca === cb) {
      continue;
    }
    const groupA = map.get(ca);
    if (!groupA || groupA !== map.get(cb)) {
      return false;
    }
  }
  return true;
}

export function buildAlternatives(
  password: string,
  charset: Charset,
  seen: readonly string[],
  rejected: ReadonlySet<string>,
): string[] {
  const result: string[] = [];
  const added = new Set<string>([password]);

  const tryAdd = (candidate: string): boolean => {
    if (added.has(candidate) || rejected.has(candidate)) {
      return false;
    }
    added.add(candidate);
    result.push(candidate);
    return result.length >= ALTERNATIVES_MAX;
  };

  for (const item of seen) {
    if (sameUpToSimilar(password, item, charset) && tryAdd(item)) {
      return result;
    }
  }

  const groups = SIMILAR_GROUPS[charset];
  for (const group of groups) {
    for (let i = 0; i < password.length; i++) {
      const ch = password.charAt(i);
      if (!group.includes(ch)) {
        continue;
      }
      for (const replacement of group) {
        if (replacement === ch) {
          continue;
        }
        const candidate = password.slice(0, i) + replacement + password.slice(i + 1);
        if (tryAdd(candidate)) {
          return result;
        }
      }
    }
  }

  return result;
}
