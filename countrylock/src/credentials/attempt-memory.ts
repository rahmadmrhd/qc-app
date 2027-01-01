// Memori percobaan kredensial per sesi perangkat. Murni: tanpa node:* atau DOM.

export const ALTERNATIVE_ATTEMPTS_MAX = 6;

export interface AttemptMemory {
  rejected: Set<string>;
  alternatives: number;
}

export function createAttemptMemory(): AttemptMemory {
  return { rejected: new Set(), alternatives: 0 };
}

export function pairKey(c: { username: string; password: string }): string {
  return `${c.username}\u0000${c.password}`;
}
