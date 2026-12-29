// Data perangkat diingat per MAC: kembali sesudah barisnya dibuang, juga lewat engine baru (aplikasi dibuka lagi).

import { expect, test } from 'bun:test';
import { createMultiEngine, type MultiStartConfig, type RememberedDevice } from './engine';
import { createFakePorts, serialOfIp } from './fakes';

const MAC = 'AA:AA:AA:AA:AA:01';
const IP = '10.0.0.2';

const cfg: MultiStartConfig = {
  parallel: true,
  firmwareCode: 'XW',
  concurrency: 4,
  excludeIp: '',
  autoInject: false,
  target: {
    itemId: 'item-1',
    itemLabel: 'NanoStation',
    buId: 'bu-1',
    buLabel: 'BU',
    locationId: 'loc-1',
    locationLabel: 'Lokasi',
  },
  base: { username: 'ubnt', password: 'SENTINEL-BASE-PASSWORD' },
};

test('data kembali sesudah baris dibuang, tanpa menunggu pembacaan berhasil', async () => {
  const f = createFakePorts();
  const saved = new Map<string, RememberedDevice>();
  const ports = {
    ...f.ports,
    deviceMemory: {
      get: (mac: string) => saved.get(mac),
      save: (devices: readonly RememberedDevice[]) => {
        for (const d of devices) saved.set(d.mac, d);
      },
    },
  };
  const first = createMultiEngine(ports);
  f.state.leases = [{ ip: IP, mac: MAC }];
  first.start(cfg);
  await f.advance(5000);
  f.state.leases = [];
  await f.advance(70_000);
  expect(first.snapshot().devices).toHaveLength(0);
  await first.stop();
  first.dispose();

  f.state.info = () => ({ ok: false, error: 'UNAVAILABLE' });
  f.state.leases = [{ ip: IP, mac: MAC }];
  const second = createMultiEngine(ports);
  second.start(cfg);
  await f.advance(5000);
  const [device] = second.snapshot().devices;
  expect(device).toMatchObject({ model: 'NanoStation', serial: serialOfIp(IP), country: 'ID' });
  expect(device?.status).toBe('waiting');
  expect(device?.log.some((line) => line.includes('Siap inject'))).toBe(true);
  await second.stop();
  second.dispose();
});
