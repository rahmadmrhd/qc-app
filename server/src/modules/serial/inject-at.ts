import type { Env } from '@server/core/env';
import { nowOf } from '@server/core/env';
import type { SerialInject } from '@shared/serials';

/** Jam PC desktop boleh mendahului server sejauh ini sebelum waktunya dijepit. */
const AT_SKEW_MS = 5 * 60_000;

/**
 * Bagian `data` kejadian untuk satu hasil inject. Waktunya selalu ISO UTC; jam PC yang terlalu maju diganti jam server, dan
 * waktu kiriman aslinya ikut disimpan agar hasil yang sama dikenali bila dikirim lagi.
 */
export function injectEventData(
  env: Env,
  inject: SerialInject,
): { inject: SerialInject; injectSentAt?: string } {
  const serverNow = nowOf(env);
  const sent = Date.parse(inject.at);
  const sentAt = new Date(sent).toISOString();
  return sent > serverNow + AT_SKEW_MS
    ? { inject: { ...inject, at: new Date(serverNow).toISOString() }, injectSentAt: sentAt }
    : { inject: { ...inject, at: sentAt } };
}
