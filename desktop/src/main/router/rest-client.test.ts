import type { RouterProbe } from '@countrylock/router';
import { afterEach, describe, expect, test } from 'vitest';
import {
  type FakeMode,
  type FakeRouterData,
  type FakeRouterRest,
  startFakeRouterRest,
} from '../../../test-support/fake-router-rest';
import {
  addBridgePort,
  clearArp,
  listBridgeHosts,
  listBridgePorts,
  listInterfaces,
  listPortConflicts,
  PATH_ARP,
  PATH_BRIDGE_PORTS,
  probeRouter,
  removeBridgePort,
} from './rest-client';

const HOST = '127.0.0.1';
/** Sandi acak panjang: tak boleh muncul di hasil apa pun. */
const SENTINEL = `pw-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}-RAHASIA`;

const MARKER_SOURCE = JSON.stringify({
  v: 1,
  bundle: 3,
  routerHash: 'a'.repeat(64),
  mode: 'full',
  at: '2026-12-06T01:02:03Z',
});

let servers: FakeRouterRest[] = [];

afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
});

async function start(
  modes: Record<string, FakeMode> = {},
  data: FakeRouterData = {},
): Promise<FakeRouterRest> {
  const server = await startFakeRouterRest((path) => modes[path], data);
  servers.push(server);
  return server;
}

const RESOURCE = '/rest/system/resource';
const IDENTITY = '/rest/system/identity';
const SCRIPT = '/rest/system/script';

async function probe(
  server: { port: number },
  extra: { password?: string; timeoutMs?: number } = {},
): Promise<RouterProbe> {
  return probeRouter({
    host: HOST,
    port: server.port,
    username: 'admin',
    password: extra.password ?? SENTINEL,
    timeoutMs: extra.timeoutMs ?? 2000,
  });
}

/** Semua hasil di tes ini diperiksa: sandi tak boleh ikut. */
function expectNoSecret(result: unknown, password = SENTINEL): void {
  expect(JSON.stringify(result)).not.toContain(password);
}

describe('probeRouter: sukses', () => {
  test('membaca fakta penuh dengan enam GET dan header Basic yang benar', async () => {
    const server = await start({}, { scripts: [{ name: 'lain', source: 'x' }] });
    const result = await probe(server, { password: 'rahasia' });
    expect(result).toEqual({
      ok: true,
      facts: {
        version: '7.22.2 (stable)',
        board: 'RB850Gx2',
        identity: 'Country Lock - 03',
        serialNumber: 'AB1234567890',
        deviceMode: { mode: 'enterprise', fetch: 'true', flagged: 'false' },
        marker: { readable: true, source: null },
        files: { record: null, listing: [] },
        idleDhcpBridges: [],
      },
    });
    expect(server.requests.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
      'GET /rest/file?.proplist=name,size,type',
      'GET /rest/ip/dhcp-server',
      'GET /rest/system/device-mode',
      'GET /rest/system/identity',
      'GET /rest/system/resource',
      'GET /rest/system/routerboard',
      'GET /rest/system/script',
    ]);
    // `resource` dulu, baru tiga lainnya
    expect(server.requests[0]?.path).toBe(RESOURCE);
    const expected = `Basic ${Buffer.from('admin:rahasia').toString('base64')}`;
    for (const request of server.requests) expect(request.authorization).toBe(expected);
  });

  test('sandi kosong mengirim "admin:"', async () => {
    const server = await start();
    const result = await probe(server, { password: '' });
    expect(result.ok).toBe(true);
    const expected = `Basic ${Buffer.from('admin:').toString('base64')}`;
    expect(server.requests[0]?.authorization).toBe(expected);
  });

  test('objek qc-state ada: marker.source berisi source-nya', async () => {
    const server = await start(
      {},
      {
        scripts: [
          { name: 'x', source: '1' },
          { name: 'qc-state', source: MARKER_SOURCE },
        ],
      },
    );
    const result = await probe(server);
    expect(result.ok && result.facts.marker).toEqual({ readable: true, source: MARKER_SOURCE });
    expectNoSecret(result);
  });

  test('objek qc-state tidak ada: readable true, source null', async () => {
    const server = await start();
    const result = await probe(server);
    expect(result.ok && result.facts.marker).toEqual({ readable: true, source: null });
    expectNoSecret(result);
  });

  test('versi, board, dan identitas dipotong 100 karakter', async () => {
    const server = await start(
      {},
      {
        resource: { version: `7.${'9'.repeat(200)}`, 'board-name': 'B'.repeat(200) },
        identity: { name: 'I'.repeat(200) },
      },
    );
    const result = await probe(server);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.facts.version).toHaveLength(100);
      expect(result.facts.board).toHaveLength(100);
      expect(result.facts.identity).toHaveLength(100);
    }
  });

  test('resource berbentuk larik satu objek juga diterima', async () => {
    const server = await start({}, { resource: [{ version: '7.22.2', 'board-name': 'X' }] });
    expect((await probe(server)).ok).toBe(true);
  });

  test('CHR/non-RouterBoard (serial-number kosong) -> serialNumber null, bukan string kosong', async () => {
    const server = await start({}, { routerboard: { routerboard: false, 'serial-number': '' } });
    const result = await probe(server);
    expect(result.ok && result.facts.serialNumber).toBeNull();
  });

  test('serial-number dipotong 100 karakter, sama seperti identity/board/version', async () => {
    const server = await start({}, { routerboard: { 'serial-number': 'S'.repeat(200) } });
    const result = await probe(server);
    expect(result.ok && result.facts.serialNumber).toHaveLength(100);
  });
});

describe('probeRouter: kegagalan pada resource', () => {
  const cases: Array<[string, FakeMode, string]> = [
    ['401', 'unauthorized', 'auth-failed'],
    ['403', 'forbidden', 'auth-failed'],
    ['404', 'not-found', 'not-v7'],
    ['500', 'error', 'unavailable'],
    ['badan <html>', 'html', 'bad-response'],
    ['badan 300 KiB', 'huge', 'bad-response'],
  ];
  for (const [name, mode, outcome] of cases) {
    test(`${name} = ${outcome}`, async () => {
      const server = await start({ [RESOURCE]: mode });
      const result = await probe(server);
      expect(result).toEqual({ ok: false, outcome });
      // gagal di resource: tiga permintaan lain tak dikirim
      expect(server.requests).toHaveLength(1);
      expectNoSecret(result);
    });
  }

  test('302 tidak diikuti dan = bad-response', async () => {
    const server = await start({ [RESOURCE]: 'redirect' });
    const result = await probe(server);
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
    expect(server.requests.map((r) => r.path)).toEqual([RESOURCE]);
    expectNoSecret(result);
  });

  test('bentuk salah (version/board-name bukan string) = bad-response', async () => {
    const server = await start({}, { resource: { version: 7, 'board-name': 'X' } });
    expect(await probe(server)).toEqual({ ok: false, outcome: 'bad-response' });
  });

  test('port tertutup = unreachable', async () => {
    const closed = await startFakeRouterRest();
    const { port } = closed;
    await closed.close();
    const result = await probe({ port });
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
    expectNoSecret(result);
  });

  test('jawaban lambat melewati timeoutMs = unreachable', async () => {
    const server = await start({ [RESOURCE]: 'slow' });
    const started = Date.now();
    const result = await probe(server, { timeoutMs: 200 });
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
    expect(Date.now() - started).toBeLessThan(3000);
    expectNoSecret(result);
  });

  test('host bukan IPv4 = unavailable tanpa permintaan', async () => {
    const server = await start();
    for (const host of ['abc', '', 'localhost', '1.2.3', '999.1.1.1', 'http://127.0.0.1']) {
      const result = await probeRouter({
        host,
        port: server.port,
        username: 'admin',
        password: SENTINEL,
      });
      expect(result).toEqual({ ok: false, outcome: 'unavailable', detail: 'bad-address' });
      expectNoSecret(result);
    }
    expect(server.requests).toHaveLength(0);
  });

  test('badan gagal dibaca setelah header 200 (menggantung atau soket diputus) = unavailable, bukan unreachable', async () => {
    for (const mode of ['stall-body', 'reset-body'] as const) {
      const server = await start({ [RESOURCE]: mode });
      const result = await probe(server, { timeoutMs: 300 });
      expect(result).toEqual({ ok: false, outcome: 'unavailable' });
      expectNoSecret(result);
    }
  });
});

describe('probeRouter: pembatalan', () => {
  test('signal yang dibatalkan saat resource berjalan menghentikan probe dan tak mengirim permintaan lain', async () => {
    const server = await start({ [RESOURCE]: 'slow' });
    const controller = new AbortController();
    const pending = probeRouter({
      host: HOST,
      port: server.port,
      username: 'admin',
      password: SENTINEL,
      timeoutMs: 30_000,
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const started = Date.now();
    controller.abort();
    const result = await pending;
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result).toEqual({ ok: false, outcome: 'cancelled' });
    expect(server.requests.map((r) => r.path)).toEqual([RESOURCE]);
    expectNoSecret(result);
  });

  test('signal yang sudah dibatalkan = tanpa permintaan sama sekali', async () => {
    const server = await start();
    const controller = new AbortController();
    controller.abort();
    const result = await probeRouter({
      host: HOST,
      port: server.port,
      username: 'admin',
      password: SENTINEL,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, outcome: 'cancelled' });
    expect(server.requests).toHaveLength(0);
  });

  test('dibatalkan setelah resource sukses: tiga permintaan lanjutan tidak dikirim', async () => {
    const server = await start({}, {});
    const controller = new AbortController();
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const response = await fetch(url, init);
      // batalkan segera setelah jawaban resource tiba, sebelum pembacaan lanjutan
      if (url.endsWith('/rest/system/resource')) controller.abort();
      return response;
    }) as unknown as typeof fetch;
    const result = await probeRouter({
      host: HOST,
      port: server.port,
      username: 'admin',
      password: SENTINEL,
      signal: controller.signal,
      fetchImpl,
    });
    expect(result).toEqual({ ok: false, outcome: 'cancelled' });
    expect(server.requests.map((r) => r.path)).toEqual([RESOURCE]);
  });
});

describe('probeRouter: kegagalan parsial', () => {
  test('script 403 = ok dengan marker tak terbaca', async () => {
    const server = await start({ [SCRIPT]: 'forbidden' });
    const result = await probe(server);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.facts.marker).toEqual({ readable: false, source: null });
      expect(result.facts.identity).toBe('Country Lock - 03');
    }
    expectNoSecret(result);
  });

  test('identity 500 = identity null, sisanya tetap ada', async () => {
    const server = await start({ [IDENTITY]: 'error' });
    const result = await probe(server);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.facts.identity).toBeNull();
      expect(result.facts.deviceMode).not.toBeNull();
    }
  });

  test('bridge yang semua DHCP Server-nya nonaktif dilaporkan; satu yang aktif cukup', async () => {
    const dhcp = (name: string, bridge: string, disabled: unknown) => ({
      '.id': `*${name}`,
      name,
      interface: bridge,
      disabled,
    });
    const server = await start(
      {},
      {
        dhcpServers: [
          dhcp('a', 'mati', 'true'),
          dhcp('b', 'mati', true),
          dhcp('c', 'hidup', 'false'),
          dhcp('d', 'hidup', 'true'),
        ],
      },
    );
    const result = await probe(server);
    expect(result.ok && result.facts.idleDhcpBridges).toEqual(['mati']);
  });

  test('daftar DHCP Server gagal dibaca = tanpa peringatan, probe tetap berhasil', async () => {
    const server = await start({ '/rest/ip/dhcp-server': 'html' });
    const result = await probe(server);
    expect(result.ok && result.facts.idleDhcpBridges).toEqual([]);
  });

  test('device-mode gagal = deviceMode null', async () => {
    const server = await start({ '/rest/system/device-mode': 'html' });
    const result = await probe(server);
    expect(result.ok && result.facts.deviceMode).toBeNull();
  });

  test('script berbentuk objek (bukan larik) = marker tak terbaca', async () => {
    const server = await start({}, { scripts: { name: 'qc-state', source: MARKER_SOURCE } });
    const result = await probe(server);
    expect(result.ok && result.facts.marker).toEqual({ readable: false, source: null });
  });
});

describe('probeRouter: fetchImpl dan keamanan', () => {
  test('fetchImpl yang melempar (dengan sandi di pesan galat) = unreachable tanpa membocorkan sandi', async () => {
    const result = await probeRouter({
      host: HOST,
      username: 'admin',
      password: SENTINEL,
      fetchImpl: (async () => {
        throw new Error(`gagal terhubung dengan ${SENTINEL}`);
      }) as unknown as typeof fetch,
    });
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
    expectNoSecret(result);
  });

  test('permintaan memakai redirect manual dan cache no-store', async () => {
    const seen: RequestInit[] = [];
    await probeRouter({
      host: HOST,
      username: 'admin',
      password: '',
      fetchImpl: (async (_url: unknown, init?: RequestInit) => {
        seen.push(init ?? {});
        return new Response('{}', { status: 404 });
      }) as unknown as typeof fetch,
    });
    expect(seen[0]?.redirect).toBe('manual');
    expect(seen[0]?.cache).toBe('no-store');
    expect(seen[0]?.method).toBe('GET');
  });

  test('fetch global Node mengembalikan status 3xx asli pada redirect manual (bukan opaqueredirect)', async () => {
    const server = await start({ [RESOURCE]: 'redirect' });
    const response = await fetch(`http://${HOST}:${server.port}${RESOURCE}`, {
      redirect: 'manual',
    });
    expect(response.status).toBe(302);
    expect(response.type).not.toBe('opaqueredirect');
    await response.body?.cancel();
  });
});

// --- Fase 6 (rotasi interface Mode Tunggal): klien REST TULIS untuk interface dan bridge-port ---

function opts(server: { port: number }, extra: { password?: string } = {}) {
  return {
    host: HOST,
    port: server.port,
    username: 'admin',
    password: extra.password ?? '',
  };
}

describe('listInterfaces', () => {
  test('mengembalikan daftar dari /rest/interface, bridge selalu null (RouterOS tak tahu keanggotaan bridge di koleksi ini)', async () => {
    const server = await start(
      {},
      {
        interfaces: [
          { name: 'ether5', running: true, 'mac-address': '00:11:22:33:44:55', type: 'ether' },
        ],
      },
    );
    const result = await listInterfaces(opts(server));
    expect(result).toEqual({
      ok: true,
      interfaces: [
        { name: 'ether5', running: true, mac: '00:11:22:33:44:55', type: 'ether', bridge: null },
      ],
    });
  });

  test('badan bukan array -> bad-response', async () => {
    const server = await start({ '/rest/interface': 'html' });
    const result = await listInterfaces(opts(server));
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
  });

  test('hanya type "ether" yang disaring masuk -- interface bridge/VLAN/wireless TIDAK ikut ditawarkan sebagai kandidat (I-1, review akhir: spek G1 "daftar interface ethernet", bukan semua interface)', async () => {
    const server = await start(
      {},
      {
        interfaces: [
          { name: 'ether5', running: true, 'mac-address': '00:11:22:33:44:55', type: 'ether' },
          { name: 'BridgeAll', running: true, 'mac-address': '00:00:00:00:00:01', type: 'bridge' },
          { name: 'vlan1', running: true, 'mac-address': '00:00:00:00:00:02', type: 'vlan' },
        ],
      },
    );
    const result = await listInterfaces(opts(server));
    expect(result).toEqual({
      ok: true,
      interfaces: [
        { name: 'ether5', running: true, mac: '00:11:22:33:44:55', type: 'ether', bridge: null },
      ],
    });
  });
});

describe('listBridgePorts', () => {
  test('mengembalikan daftar dari /rest/interface/bridge/port', async () => {
    const server = await start(
      {},
      { bridgePorts: [{ '.id': '*1', bridge: 'BridgeAll', interface: 'ether2' }] },
    );
    const result = await listBridgePorts(opts(server));
    expect(result).toEqual({
      ok: true,
      ports: [{ id: '*1', bridge: 'BridgeAll', interface: 'ether2' }],
    });
  });

  test('entri dengan .id tak sah dilewati (gagal tertutup per-entri)', async () => {
    const server = await start(
      {},
      {
        bridgePorts: [
          { '.id': 'tidak-sah', bridge: 'BridgeAll', interface: 'ether2' },
          { '.id': '*2', bridge: 'BridgeAll', interface: 'ether3' },
        ],
      },
    );
    const result = await listBridgePorts(opts(server));
    expect(result).toEqual({
      ok: true,
      ports: [{ id: '*2', bridge: 'BridgeAll', interface: 'ether3' }],
    });
  });
});

describe('addBridgePort', () => {
  test('PUT ke /rest/interface/bridge/port', async () => {
    const server = await start();
    const result = await addBridgePort(opts(server), { bridge: 'BridgeAll', interface: 'ether3' });
    expect(result).toEqual({ ok: true });
    expect(server.requests.at(-1)).toMatchObject({
      method: 'PUT',
      path: PATH_BRIDGE_PORTS,
      body: { bridge: 'BridgeAll', interface: 'ether3' },
    });
  });

  test('menolak nama interface tak aman tanpa mengirim permintaan', async () => {
    const server = await start();
    const result = await addBridgePort(opts(server), {
      bridge: 'BridgeAll',
      interface: 'ether3; DROP',
    });
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
    expect(server.requests).toEqual([]);
  });

  test('menolak nama bridge tak aman tanpa mengirim permintaan', async () => {
    const server = await start();
    const result = await addBridgePort(opts(server), {
      bridge: 'Bridge All; DROP',
      interface: 'ether3',
    });
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
    expect(server.requests).toEqual([]);
  });
});

describe('removeBridgePort', () => {
  test('DELETE ke /rest/interface/bridge/port/<id>', async () => {
    const server = await start(
      {},
      { bridgePorts: [{ '.id': '*1', bridge: 'BridgeAll', interface: 'ether2' }] },
    );
    const result = await removeBridgePort(opts(server), '*1');
    expect(result).toEqual({ ok: true });
    expect(server.requests.at(-1)).toMatchObject({
      method: 'DELETE',
      path: `${PATH_BRIDGE_PORTS}/*1`,
    });
  });

  test('menolak id tak sah tanpa mengirim permintaan', async () => {
    const server = await start();
    const result = await removeBridgePort(opts(server), 'not-an-id');
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
    expect(server.requests).toEqual([]);
  });
});

describe('clearArp', () => {
  test('tanpa entri = sukses tanpa DELETE', async () => {
    const server = await start({}, { arp: [] });
    const result = await clearArp(opts(server));
    expect(result).toEqual({ ok: true });
    expect(server.requests.filter((r) => r.method === 'DELETE')).toEqual([]);
  });

  test('menghapus setiap entri lewat .id', async () => {
    const server = await start({}, { arp: [{ '.id': '*7' }, { '.id': '*8' }] });
    const result = await clearArp(opts(server));
    expect(result).toEqual({ ok: true });
    const deletes = server.requests.filter((r) => r.method === 'DELETE').map((r) => r.path);
    expect(deletes).toEqual([`${PATH_ARP}/*7`, `${PATH_ARP}/*8`]);
  });

  test('entri statis (dynamic false, boolean atau string) tidak dihapus', async () => {
    const server = await start(
      {},
      {
        arp: [
          { '.id': '*7', dynamic: 'true' },
          { '.id': '*8', dynamic: 'false' },
          { '.id': '*9', dynamic: false },
          { '.id': '*A', dynamic: true },
        ],
      },
    );
    const result = await clearArp(opts(server));
    expect(result).toEqual({ ok: true });
    const deletes = server.requests.filter((r) => r.method === 'DELETE').map((r) => r.path);
    expect(deletes).toEqual([`${PATH_ARP}/*7`, `${PATH_ARP}/*A`]);
  });

  test('berhenti pada kegagalan DELETE pertama', async () => {
    const server = await start(
      { [`${PATH_ARP}/*7`]: 'error' },
      { arp: [{ '.id': '*7' }, { '.id': '*8' }] },
    );
    const result = await clearArp(opts(server));
    expect(result.ok).toBe(false);
    const deletes = server.requests.filter((r) => r.method === 'DELETE').map((r) => r.path);
    expect(deletes).toEqual([`${PATH_ARP}/*7`]); // *8 tak pernah dicoba
  });

  test('badan GET bukan array -> bad-response', async () => {
    const server = await start({ [PATH_ARP]: 'html' });
    const result = await clearArp(opts(server));
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
  });
});

describe('listBridgeHosts', () => {
  test('mengembalikan daftar dari /rest/interface/bridge/host', async () => {
    const server = await start(
      {},
      {
        bridgeHosts: [
          { bridge: 'BridgeAll', 'mac-address': 'AA:BB:CC:DD:EE:FF', 'on-interface': 'ether5' },
        ],
      },
    );
    const result = await listBridgeHosts(opts(server));
    expect(result).toEqual({
      ok: true,
      hosts: [{ bridge: 'BridgeAll', mac: 'AA:BB:CC:DD:EE:FF', interface: 'ether5' }],
    });
  });

  test('badan bukan array -> bad-response', async () => {
    const server = await start({ '/rest/interface/bridge/host': 'html' });
    const result = await listBridgeHosts(opts(server));
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
  });
});

// Sentinel sandi untuk metode TULIS baru (I-8, review akhir; spek §6 "Sentinel sandi: sama dengan fase 5a,
// diperluas ke metode tulis baru" -- sudah ada untuk probeRouter, belum ada untuk keenam fungsi task 2 ini).
// Sandi hanya boleh muncul di header Authorization terkirim, TAK PERNAH di hasil yang dikembalikan ke pemanggil
// (yang pada akhirnya mengalir ke renderer lewat jembatan).
describe('sentinel sandi: metode tulis baru tak pernah membocorkan password ke hasil', () => {
  test('listInterfaces', async () => {
    const server = await start({ '/rest/interface': 'error' });
    expectNoSecret(await listInterfaces(opts(server, { password: SENTINEL })));
  });

  test('listBridgePorts', async () => {
    const server = await start({ [PATH_BRIDGE_PORTS]: 'error' });
    expectNoSecret(await listBridgePorts(opts(server, { password: SENTINEL })));
  });

  test('addBridgePort', async () => {
    const server = await start({ [PATH_BRIDGE_PORTS]: 'error' });
    expectNoSecret(
      await addBridgePort(opts(server, { password: SENTINEL }), {
        bridge: 'BridgeAll',
        interface: 'ether3',
      }),
    );
  });

  test('removeBridgePort', async () => {
    const server = await start({ [`${PATH_BRIDGE_PORTS}/*1`]: 'error' });
    expectNoSecret(await removeBridgePort(opts(server, { password: SENTINEL }), '*1'));
  });

  test('clearArp', async () => {
    const server = await start({ [PATH_ARP]: 'error' });
    expectNoSecret(await clearArp(opts(server, { password: SENTINEL })));
  });

  test('listBridgeHosts', async () => {
    const server = await start({ '/rest/interface/bridge/host': 'error' });
    expectNoSecret(await listBridgeHosts(opts(server, { password: SENTINEL })));
  });
});

describe('listPortConflicts', () => {
  const options = (port: number) => ({ host: HOST, port, username: 'admin', password: SENTINEL });

  test('port berkonfigurasi dikembalikan beserta alasannya', async () => {
    const server = await start({}, { addresses: [{ '.id': '*1', interface: 'ether3' }] });
    const result = await listPortConflicts(options(server.port));
    expect(result.ok && [...result.blocked]).toEqual([['ether3', 'Punya alamat IP']]);
  });

  test('satu menu tak terbaca = gagal, tanpa sandi di hasil', async () => {
    const server = await start({ '/rest/interface/vlan': 'error' });
    const result = await listPortConflicts(options(server.port));
    expect(result.ok).toBe(false);
    expectNoSecret(result);
  });
});
