// Komposer `readAndDiff` (langkah 2, baca-selisih): menjalankan `readRouterInventory` dan `probeRouter` paralel atas
// server HTTP palsu yang sama, lalu menggabungkan hasilnya. Tie-break inventaris menang diuji di Task 1/2 secara
// tersirat lewat urutan pemeriksaan di implementasi; di sini cukup diuji kasus sukses dan masing-masing gagal.

import { afterEach, expect, test } from 'vitest';
import { type FakeRouterRest, startFakeRouterRest } from '../../../test-support/fake-router-rest';
import { readAndDiff } from './router-sync';

let servers: FakeRouterRest[] = [];

afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
});

test('inventaris + probe sukses -> diff terhitung, marker dari hasil probe', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    bridges: [{ name: 'bridge1' }],
    scripts: [
      {
        name: 'qc-state',
        source: JSON.stringify({
          v: 1,
          bundle: 3,
          routerHash: 'a'.repeat(64),
          mode: 'single',
          at: '2026-12-11T00:00:00.000Z',
        }),
      },
    ],
  });
  servers.push(server);
  const result = await readAndDiff({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
    routerHash: 'a'.repeat(64),
    routerDesired: { bridges: [{ name: 'bridge1' }], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    nat: [],
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.marker).toBe('in-sync');
    expect(result.diff.bridges).toEqual([
      { kind: 'matches', key: 'bridge1', desired: { name: 'bridge1' }, actual: { name: 'bridge1' } },
    ]);
  }
});

test('inventaris gagal (dhcp-server 500), probe sukses -> ok:false dari inventaris', async () => {
  const server = await startFakeRouterRest((path) =>
    path === '/rest/ip/dhcp-server' ? 'error' : undefined,
  );
  servers.push(server);
  const result = await readAndDiff({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
    routerHash: 'a'.repeat(64),
    routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    nat: [],
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  });
  expect(result.ok).toBe(false);
});

test('inventaris sukses, probe gagal (resource 500) -> ok:false dari probe', async () => {
  const server = await startFakeRouterRest((path) =>
    path === '/rest/system/resource' ? 'error' : undefined,
  );
  servers.push(server);
  const result = await readAndDiff({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
    routerHash: 'a'.repeat(64),
    routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    nat: [],
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  });
  expect(result.ok).toBe(false);
});
