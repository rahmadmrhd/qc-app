// Sasaran terminal -> alamat dan kredensial (spek 2026-12-30). Renderer tak pernah mengirim keduanya.
// Perangkat: yang diingat (MAC/alamat), antrean tambahan, lalu bawaan profil Merk.

import type { TerminalTarget } from '@countrylock/bridge-contract';
import type { ClProfile } from '@shared/countrylock-bundle';
import type { CredentialAttempt } from '../credentials/pool';
import type { RememberedCredentials } from '../device/remembered-credentials';

export interface ResolvedTerminalTarget {
  host: string;
  /** Hanya untuk tes; bawaan 22. */
  port?: number;
  keepalive: boolean;
  attempts: CredentialAttempt[];
  accepted(attempt: CredentialAttempt): void;
}

export interface TerminalTargetDeps {
  /** Router jump dengan sandi yang terbukti, atau sandi bundel; `null` = tak ada bundel. */
  router(): { host: string; username: string; password: string } | null;
  profiles(): readonly ClProfile[];
  multiDevice(mac: string): { ip: string; brandId: string } | null;
  candidates(base: { username: string; password: string }): CredentialAttempt[];
  touch(id: number): void;
  remembered: Pick<RememberedCredentials, 'forHost'>;
  mac(host: string): Promise<string | undefined>;
}

export async function resolveTerminalTarget(
  target: TerminalTarget,
  deps: TerminalTargetDeps,
): Promise<ResolvedTerminalTarget | null> {
  if (target.kind === 'router') {
    const router = deps.router();
    if (!router?.host) return null;
    const { host, username, password } = router;
    return {
      host,
      keepalive: false,
      attempts: [{ id: 0, username, password }],
      accepted: () => {},
    };
  }
  const device = target.kind === 'multi' ? deps.multiDevice(target.mac) : null;
  const brandId = target.kind === 'single' ? target.brandId : device?.brandId;
  const profile = deps.profiles().find((entry) => entry.brandId === brandId);
  const host = target.kind === 'single' ? profile?.modes.single.ip : device?.ip;
  if (!profile || !host) return null;

  const pool = deps.candidates({ username: profile.username, password: profile.password });
  const remembered = deps.remembered
    .forHost(host, undefined, await deps.mac(host))
    .map(({ username, password }) => ({ id: -1, username, password }));
  const attempts: CredentialAttempt[] = [];
  // `candidates` menaruh bawaan profil (id 0) paling depan; di sini ia paling akhir.
  for (const next of [
    ...remembered,
    ...pool.filter((c) => c.id !== 0),
    ...pool.filter((c) => c.id === 0),
  ]) {
    if (!attempts.some((a) => a.username === next.username && a.password === next.password)) {
      attempts.push(next);
    }
  }
  return {
    host,
    keepalive: profile.driver === 'ubiquiti',
    attempts,
    accepted: (attempt) => {
      if (attempt.id > 0) deps.touch(attempt.id);
    },
  };
}
