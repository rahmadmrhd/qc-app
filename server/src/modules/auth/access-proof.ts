import { type Env, nowOf } from '@server/core/env';
import { signValue, verifyValue } from '@server/core/session';

/**
 * Bukti bahwa sebuah email baru saja terbukti milik pemohon lewat Google, dipakai mengirim permintaan akses. Ber-`typ`,
 * jadi tidak pernah diterima sebagai token sesi atau Bearer (`core/session.ts`).
 */
export const ACCESS_PROOF_TTL_MS = 15 * 60 * 1000;
export const ACCESS_PROOF_MAX_LENGTH = 1024;
/** Cookie web (HttpOnly, path `/auth`). Desktop menerima buktinya lewat parameter callback. */
export const ACCESS_COOKIE = 'qc_access';

export function signAccessProof(env: Env, email: string): Promise<string> {
  return signValue(env, { typ: 'accessproof', email, exp: nowOf(env) + ACCESS_PROOF_TTL_MS });
}

export async function readAccessProof(env: Env, proof: unknown): Promise<string | null> {
  if (typeof proof !== 'string' || proof.length > ACCESS_PROOF_MAX_LENGTH) return null;
  const payload = (await verifyValue(env, proof)) as Record<string, unknown> | null;
  if (payload?.typ !== 'accessproof') return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowOf(env)) return null;
  return typeof payload.email === 'string' && payload.email !== '' ? payload.email : null;
}
