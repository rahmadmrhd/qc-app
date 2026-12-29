import type { ClProfile } from '@shared/countrylock-bundle';
import { describe, expect, test, vi } from 'vitest';
import { resolveTerminalTarget, type TerminalTargetDeps } from './terminal-target';

const profile = {
  brandId: 'b1',
  driver: 'ubiquiti',
  username: 'ubnt',
  password: 'bawaan',
  modes: { single: { ip: '192.168.1.20' } },
} as unknown as ClProfile;

const deps = (patch: Partial<TerminalTargetDeps> = {}): TerminalTargetDeps => ({
  router: () => ({ host: '192.168.88.1', username: 'admin', password: 'r' }),
  profiles: () => [profile],
  multiDevice: () => ({ ip: '192.168.88.50', brandId: 'b1' }),
  candidates: (base) => [
    { id: 0, ...base },
    { id: 3, username: 'ubnt', password: 'antrean' },
  ],
  touch: vi.fn(),
  remembered: { forHost: () => [{ serial: 's', host: 'h', username: 'ubnt', password: 'ingat' }] },
  mac: async () => undefined,
  ...patch,
});

describe('sasaran terminal', () => {
  test('perangkat: diingat, antrean, lalu bawaan profil', async () => {
    const single = await resolveTerminalTarget({ kind: 'single', brandId: 'b1' }, deps());
    expect(single?.host).toBe('192.168.1.20');
    expect(single?.keepalive).toBe(true);
    expect(single?.attempts.map((a) => a.password)).toEqual(['ingat', 'antrean', 'bawaan']);
    const multi = await resolveTerminalTarget({ kind: 'multi', mac: 'AA' }, deps());
    expect(multi?.host).toBe('192.168.88.50');
  });

  test('router: satu kredensial, tanpa keepalive; tanpa bundel atau perangkat = null', async () => {
    const result = await resolveTerminalTarget({ kind: 'router' }, deps());
    expect(result).toMatchObject({ host: '192.168.88.1', keepalive: false });
    expect(result?.attempts).toHaveLength(1);
    expect(
      await resolveTerminalTarget({ kind: 'router' }, deps({ router: () => null })),
    ).toBeNull();
    expect(
      await resolveTerminalTarget({ kind: 'multi', mac: 'AA' }, deps({ multiDevice: () => null })),
    ).toBeNull();
    expect(await resolveTerminalTarget({ kind: 'single', brandId: 'lain' }, deps())).toBeNull();
  });
});
