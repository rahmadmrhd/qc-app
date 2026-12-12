// Komposer `readAndDiff` (langkah 2, baca-selisih): menjalankan `readRouterInventory` dan `probeRouter` paralel atas
// server HTTP palsu yang sama, lalu menggabungkan hasilnya. Tes di sini mencakup kasus sukses, masing-masing gagal
// sendiri, dan tie-break saat KEDUANYA gagal dengan `outcome` yang BERBEDA (inventaris menang, Global Constraints).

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
    bridges: [{ '.id': '*1', name: 'bridge1' }],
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
    routerDesired: {
      bridges: [{ name: 'bridge1' }],
      addresses: [],
      dhcpServers: [],
      dhcpNetworks: [],
    },
    nat: [],
    network: { computerIp: '10.0.0.5', prefixLength: 24 },
  });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.marker).toBe('in-sync');
    expect(result.diff.bridges).toEqual([
      {
        kind: 'matches',
        key: 'bridge1',
        desired: { name: 'bridge1', disabled: false },
        actual: { name: 'bridge1', disabled: false },
        actualId: '*1',
      },
    ]);
    // Langkah 3 (K6/K7): `inventory` yang sudah dihitung `readRouterInventory` kini ikut dikembalikan, bukan
    // dibuang -- dibutuhkan task berikutnya (pengawatan bridge) bersama `diff`.
    expect(result.inventory).toEqual({
      bridges: [{ id: '*1', name: 'bridge1', disabled: false }],
      addresses: [],
      pools: [],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [],
    });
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
  expect(result).toEqual({ ok: false, outcome: 'unavailable' });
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
  expect(result).toEqual({ ok: false, outcome: 'unavailable' });
});

// Global Constraints: bila KEDUANYA gagal, outcome INVENTARIS yang menang (tie-break; inventaris adalah kebutuhan
// utama operasi ini). `outcome`-nya dibuat BERBEDA antar sisi (`not-v7` vs `unavailable`) agar tes ini benar-benar
// membedakan mana yang menang, bukan sekadar kebetulan sama.
test('inventaris DAN probe keduanya gagal -> outcome inventaris yang menang', async () => {
  const server = await startFakeRouterRest((path) => {
    if (path === '/rest/ip/dhcp-server') return 'not-found'; // inventaris -> 'not-v7'
    if (path === '/rest/system/resource') return 'error'; // probe -> 'unavailable'
    return undefined;
  });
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
  expect(result).toEqual({ ok: false, outcome: 'not-v7' });
});
