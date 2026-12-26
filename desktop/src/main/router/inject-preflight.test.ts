import { expect, test, vi } from 'vitest';
import type { LoadedBundle } from '../bundle/bundle-session';
import { createInjectPreflight } from './inject-preflight';

const mode = (interfaceBridge: string) => ({ interfaceBridge });
const bundle = {
  settings: {
    router: { ip: '192.168.88.2' },
    routerDesired: {
      bridges: [],
      addresses: [{ address: '192.168.88.50/32', bridge: 'BridgeAll' }],
      dhcpServers: [],
      dhcpNetworks: [],
    },
    profiles: [
      {
        brandId: 'mt',
        driver: 'mikrotik',
        modes: { single: mode('BridgeAll'), multi: mode('BridgeAll') },
        nat: { srcNat: null, dstNat: null },
      },
      {
        brandId: 'ub',
        driver: 'ubiquiti',
        modes: { single: mode('UBNTSingle'), multi: mode('BridgeAll') },
        nat: { srcNat: null, dstNat: { dstAddress: '192.168.88.60', toAddresses: '192.168.1.20' } },
      },
    ],
  },
} as unknown as LoadedBundle;

function setup(loaded: LoadedBundle | null = bundle) {
  const preflight = vi.fn(async () => 'ditahan');
  const options = { host: 'h', username: 'u', password: 'p' };
  return {
    preflight,
    check: createInjectPreflight({ bundle: () => loaded, optionsOf: () => options, preflight }),
  };
}

test('hanya alamat milik perangkat sendiri yang diperiksa MAC-nya', async () => {
  const { check, preflight } = setup();
  for (const [ip, direct] of [
    ['192.168.88.1', true],
    ['192.168.88.2', false],
    ['192.168.88.50', false],
    ['192.168.88.60', false],
  ] as const) {
    expect(await check({ mode: 'single', brandId: 'mt', ip })).toBe('ditahan');
    expect(preflight).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ bridge: 'BridgeAll', mode: 'single' }),
      { ip, direct },
    );
  }
});

test('tanpa Merk = profil pertama bercara inject itu; Merk atau bundel tak ada diserahkan ke pelaksana', async () => {
  const { check, preflight } = setup();
  await check({ mode: 'single', brandId: undefined, driver: 'ubiquiti', ip: null });
  expect(preflight).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ bridge: 'UBNTSingle' }),
    null,
  );
  preflight.mockClear();
  expect(await check({ mode: 'single', brandId: 'lain', ip: null })).toBeNull();
  expect(await setup(null).check({ mode: 'single', brandId: 'mt', ip: null })).toBeNull();
  expect(preflight).not.toHaveBeenCalled();
});
