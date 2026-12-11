import { afterEach, expect, test } from 'vitest';
import { type FakeRouterRest, startFakeRouterRest } from '../../../test-support/fake-router-rest';
import { readRouterInventory } from './inventory-client';

let servers: FakeRouterRest[] = [];

afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
});

test('membaca 6 jenis objek dan memetakannya ke RouterInventory', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    bridges: [{ name: 'bridge1' }],
    addresses: [{ address: '192.168.88.2/24', interface: 'bridge1' }],
    pools: [{ name: 'pool-all', ranges: '192.168.88.10-192.168.88.254' }],
    dhcpServers: [
      { name: 'dhcp1', interface: 'bridge1', 'address-pool': 'pool-all', 'lease-time': '1m' },
    ],
    dhcpNetworks: [{ address: '192.168.88.0/24', gateway: '192.168.88.2' }],
    nat: [
      { chain: 'dstnat', 'dst-address': '192.168.88.50', 'to-addresses': '192.168.1.20' },
      { chain: 'forward', 'dst-address': '0.0.0.0/0', 'to-addresses': '' },
    ],
  });
  servers.push(server);

  const result = await readRouterInventory({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
  });

  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.inventory).toEqual({
    bridges: [{ name: 'bridge1' }],
    addresses: [{ address: '192.168.88.2/24', bridge: 'bridge1' }],
    pools: [{ name: 'pool-all', ranges: '192.168.88.10-192.168.88.254' }],
    dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-all', leaseTime: '1m' }],
    dhcpNetworks: [{ network: '192.168.88.0/24', gateway: '192.168.88.2' }],
    // chain 'forward' DIBUANG (bukan srcnat/dstnat): hanya 1 entri, bukan 2. `disabled` absen di fixture -> false.
    nat: [
      {
        kind: 'dst-nat',
        dstAddress: '192.168.88.50',
        toAddresses: '192.168.1.20',
        disabled: false,
      },
    ],
  });
});

test('satu dari 6 jalur gagal (dhcp-server 500) -> seluruh hasil ok:false', async () => {
  const server = await startFakeRouterRest((path) =>
    path === '/rest/ip/dhcp-server' ? 'error' : undefined,
  );
  servers.push(server);
  const result = await readRouterInventory({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
  });
  expect(result.ok).toBe(false);
});

test('dst-nat dengan out-interface terisi di respons -> outInterface TIDAK dibawa sama sekali (chain-conditioned, bukan field-presence)', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    nat: [
      {
        chain: 'dstnat',
        'dst-address': '192.168.88.50',
        'to-addresses': '192.168.1.20',
        'out-interface': 'bridge1',
      },
    ],
  });
  servers.push(server);
  const result = await readRouterInventory({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const entry = result.inventory.nat[0];
  expect(entry).toEqual({
    kind: 'dst-nat',
    dstAddress: '192.168.88.50',
    toAddresses: '192.168.1.20',
    disabled: false,
  });
  // `toEqual` menganggap key absen setara `undefined`: pastikan key-nya memang TIDAK ADA, bukan ada dengan nilai
  // `undefined` (beda arti untuk destructuring/spread di `diffRouter`, Task 1, K6).
  expect(Object.hasOwn(entry ?? {}, 'outInterface')).toBe(false);
});

// K7(b) (2026-12-11, review akhir whole-branch): status `disabled` RouterOS tak pernah dibaca sebelumnya, jadi
// rule NAT yang DIMATIKAN terlapor seolah aktif. Dibaca sebagai string literal "true"/"false" apa adanya (pola
// sama dengan `facts.deviceMode?.flagged === 'true'` di `service.ts`); field absen atau bukan string -> `false`.
test('K7(b): disabled dibaca "true"/"false" apa adanya; absen atau bukan string -> false', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    nat: [
      {
        chain: 'srcnat',
        'dst-address': '192.168.88.50',
        'to-addresses': '10.0.0.5',
        disabled: 'true',
      },
      {
        chain: 'srcnat',
        'dst-address': '192.168.88.51',
        'to-addresses': '10.0.0.6',
        disabled: 'false',
      },
      { chain: 'srcnat', 'dst-address': '192.168.88.52', 'to-addresses': '10.0.0.7' },
      {
        chain: 'srcnat',
        'dst-address': '192.168.88.53',
        'to-addresses': '10.0.0.8',
        disabled: true,
      },
    ],
  });
  servers.push(server);
  const result = await readRouterInventory({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.inventory.nat.map((entry) => entry.disabled)).toEqual([true, false, false, false]);
});

test('address-pool static-only dibaca apa adanya (bukan nama pool)', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    dhcpServers: [
      {
        name: 'dhcp-mikrotik-only',
        interface: 'bridge1',
        'address-pool': 'static-only',
        'lease-time': '1m',
      },
    ],
  });
  servers.push(server);
  const result = await readRouterInventory({
    host: '127.0.0.1',
    port: server.port,
    username: 'admin',
    password: 'x',
    timeoutMs: 2000,
  });
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.inventory.dhcpServers[0]?.pool).toBe('static-only');
});
