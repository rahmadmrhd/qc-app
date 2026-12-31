import type { Env } from '@server/core/env';
import { nowOf } from '@server/core/env';

/** Jam PC desktop boleh mendahului server sejauh ini sebelum waktunya dijepit. */
const AT_SKEW_MS = 5 * 60_000;

/** Waktu hasil inject yang disimpan: jam PC yang terlalu maju diganti jam server, selain itu apa adanya. */
export function clampInjectAt(env: Env, at: string): string {
  const serverNow = nowOf(env);
  return Date.parse(at) > serverNow + AT_SKEW_MS ? new Date(serverNow).toISOString() : at;
}
