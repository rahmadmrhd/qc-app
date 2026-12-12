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
    bridges: [{ '.id': '*1', name: 'bridge1' }],
    addresses: [{ '.id': '*2', address: '192.168.88.2/24', interface: 'bridge1' }],
    pools: [{ '.id': '*3', name: 'pool-all', ranges: '192.168.88.10-192.168.88.254' }],
    dhcpServers: [
      {
        '.id': '*4',
        name: 'dhcp1',
        interface: 'bridge1',
        'address-pool': 'pool-all',
        'lease-time': '1m',
      },
    ],
    dhcpNetworks: [{ '.id': '*5', address: '192.168.88.0/24', gateway: '192.168.88.2' }],
    nat: [
      {
        '.id': '*6',
        chain: 'dstnat',
        'dst-address': '192.168.88.50',
        'to-addresses': '192.168.1.20',
      },
      { '.id': '*7', chain: 'forward', 'dst-address': '0.0.0.0/0', 'to-addresses': '' },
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
    bridges: [{ id: '*1', name: 'bridge1', disabled: false }],
    addresses: [
      { id: '*2', address: '192.168.88.2/24', bridge: 'bridge1', disabled: false, dynamic: false },
    ],
    pools: [{ id: '*3', name: 'pool-all', ranges: '192.168.88.10-192.168.88.254' }],
    dhcpServers: [
      { id: '*4', name: 'dhcp1', bridge: 'bridge1', pool: 'pool-all', leaseTime: '1m' },
    ],
    dhcpNetworks: [{ id: '*5', network: '192.168.88.0/24', gateway: '192.168.88.2' }],
    // chain 'forward' DIBUANG (bukan srcnat/dstnat): hanya 1 entri, bukan 2. `disabled` absen di fixture -> false.
    nat: [
      {
        id: '*6',
        kind: 'dst-nat',
        dstAddress: '192.168.88.50',
        toAddresses: '192.168.1.20',
        disabled: false,
      },
    ],
  });
});

// Langkah 3 (K6/K7, 2026-12-11): `.id`, `disabled` (bridge), dan `dynamic` (address) dibaca dari REST sebagai
// string literal RouterOS ("true"/"false" untuk boolean), bukan sekadar tersedia di tipe tanpa pernah terisi.
test('bridge dan address membaca .id, disabled, dan dynamic dari REST', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    bridges: [{ '.id': '*10', name: 'bridge-x', disabled: 'true' }],
    addresses: [
      {
        '.id': '*11',
        address: '192.168.90.2/24',
        interface: 'bridge-x',
        disabled: 'true',
        dynamic: 'true',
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
  expect(result.inventory.bridges).toEqual([{ id: '*10', name: 'bridge-x', disabled: true }]);
  expect(result.inventory.addresses).toEqual([
    { id: '*11', address: '192.168.90.2/24', bridge: 'bridge-x', disabled: true, dynamic: true },
  ]);
});

// `id` wajib seperti field lain yang sudah divalidasi longgar di berkas ini: entri tanpa `.id` dilewati, bukan
// mengisi field itu dengan string kosong atau menggagalkan seluruh pembacaan.
test('entri tanpa .id dilewati (loose validation, sama seperti field lain)', async () => {
  const server = await startFakeRouterRest(() => undefined, {
    bridges: [{ name: 'bridge-tanpa-id' }],
    pools: [{ name: 'pool-tanpa-id', ranges: '10.0.0.1-10.0.0.10' }],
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
  expect(result.inventory.bridges).toEqual([]);
  expect(result.inventory.pools).toEqual([]);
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
        '.id': '*8',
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
    id: '*8',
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
        '.id': '*20',
        chain: 'srcnat',
        'dst-address': '192.168.88.50',
        'to-addresses': '10.0.0.5',
        disabled: 'true',
      },
      {
        '.id': '*21',
        chain: 'srcnat',
        'dst-address': '192.168.88.51',
        'to-addresses': '10.0.0.6',
        disabled: 'false',
      },
      {
        '.id': '*22',
        chain: 'srcnat',
        'dst-address': '192.168.88.52',
        'to-addresses': '10.0.0.7',
      },
      {
        '.id': '*23',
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
        '.id': '*30',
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
