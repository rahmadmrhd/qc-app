import type { ModeGoal } from '@countrylock/router';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type FakeRouterData,
  type FakeRouterRest,
  startFakeRouterRest,
} from '../../../test-support/fake-router-rest';
import {
  createModeService,
  type ModeServiceDeps,
  PREFLIGHT_DUPLICATE,
  PREFLIGHT_UNREADABLE,
  PREFLIGHT_WRONG_PORT,
} from './mode-service';
import { openRotationStore } from './rotation-store';

const KEY = 'sn:1';
const multi: ModeGoal = {
  mode: 'multi',
  bridge: 'BridgeAll',
  dhcp: 'All',
  managedDhcp: ['All', 'MikrotikOnly'],
  profileBridges: ['BridgeAll', 'UBNTSingle'],
};
const single: ModeGoal = { ...multi, mode: 'single', dhcp: 'MikrotikOnly' };

const DATA: FakeRouterData = {
  interfaces: ['ether1', 'ether2', 'ether3', 'ether5'].map((name, i) => ({
    '.id': `*${i + 1}`,
    name,
    type: 'ether',
    running: name === 'ether1' ? 'true' : 'false',
  })),
  bridgePorts: [
    { '.id': '*5', bridge: 'BridgeAll', interface: 'ether5' },
    { '.id': '*1', bridge: 'UBNTSingle', interface: 'ether1' },
    { '.id': '*3', bridge: 'BridgeKantor', interface: 'ether3' },
  ],
  dhcpServers: [
    { '.id': '*A', name: 'All', interface: 'BridgeAll', disabled: 'true' },
    { '.id': '*B', name: 'MikrotikOnly', interface: 'BridgeAll', disabled: 'false' },
    { '.id': '*C', name: 'Kantor', interface: 'BridgeKantor', disabled: 'false' },
  ],
};

let server: FakeRouterRest | null = null;
const stores: { close(): void }[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await server?.close();
  server = null;
});

async function setup(
  data: FakeRouterData = {},
  deps: Partial<ModeServiceDeps> = {},
  handler?: Parameters<typeof startFakeRouterRest>[0],
) {
  const rest = await startFakeRouterRest(handler, { ...DATA, ...data });
  server = rest;
  const store = openRotationStore(':memory:');
  stores.push(store);
  const release = vi.fn();
  const service = createModeService({
    store,
    tryAcquire: () => true,
    release,
    computerPort: async () => 'ether5',
    computerArp: async () => null,
    ...deps,
  });
  const options = { host: '127.0.0.1', username: 'admin', password: 'x', port: rest.port };
  const members = (bridge: string) =>
    rest
      .records('/rest/interface/bridge/port')
      .filter((entry) => entry.bridge === bridge)
      .map((entry) => entry.interface);
  return { rest, store, release, service, options, members };
}

describe('mode router', () => {
  test('status: port komputer tak ditawarkan; port bridge asing disebut bridge asalnya', async () => {
    const { service, options } = await setup();
    expect(await service.status(options, KEY, multi)).toEqual({
      mode: 'multi',
      bridge: 'BridgeAll',
      mismatches: ['no-port', 'dhcp'],
      ports: [
        { name: 'ether1', running: true, active: false },
        { name: 'ether2', running: false, active: false },
        { name: 'ether3', running: false, active: false, from: 'BridgeKantor' },
      ],
      suggested: ['ether1', 'ether2', 'ether3'],
      dhcp: 'All',
      interrupted: false,
    });
  });

  test('port berkonfigurasi sendiri tak ditawarkan (keputusan pemilik 2026-12-27)', async () => {
    const { service, options } = await setup({ addresses: [{ '.id': '*1', interface: 'ether2' }] });
    const status = await service.status(options, KEY, multi);
    expect(status?.ports.map((port) => port.name)).toEqual(['ether1', 'ether3']);
  });

  test('terapkan Multi: port dipindah dan ditambah, DHCP diganti, objek asing tak disentuh', async () => {
    const { rest, service, options, members, store, release } = await setup();
    store.journal.set(`${KEY}\u001fUBNTSingle`, {
      from: '',
      to: 'ether2',
      bridge: 'UBNTSingle',
      startedAt: '',
    });
    expect(await service.apply(options, KEY, multi, [])).toEqual({ ok: true });
    expect(members('BridgeAll')).toEqual(['ether5', 'ether1', 'ether2']);
    expect(members('BridgeKantor')).toEqual(['ether3']);
    expect(rest.records('/rest/ip/dhcp-server').map((s) => [s.name, s.disabled])).toEqual([
      ['All', 'false'],
      ['MikrotikOnly', 'true'],
      ['Kantor', 'false'],
    ]);
    // Jurnal rotasi basi dibuang, kandidat rotasi Tunggal tak ditimpa, penanda sibuk dilepas.
    expect(store.journal.get(`${KEY}\u001fUBNTSingle`)).toBeNull();
    expect(store.candidates.get(`${KEY}\u001fBridgeAll`)).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
    // Port bridge asing yang ditinggal tak menahan inject.
    expect((await service.status(options, KEY, multi))?.mismatches).toEqual([]);
    // Sesudah disetujui operator, port bridge asing ikut dipindah.
    expect(await service.apply(options, KEY, multi, ['ether3'])).toEqual({ ok: true });
    expect(members('BridgeKantor')).toEqual([]);
    expect((await service.status(options, KEY, multi))?.mismatches).toEqual([]);

    // Kembali ke Tunggal: tinggal satu port perangkat.
    expect(await service.apply(options, KEY, single, ['ether2'])).toEqual({ ok: true });
    expect(members('BridgeAll')).toEqual(['ether5', 'ether2']);
    // Satu port saja belum cukup untuk Multi.
    expect((await service.status(options, KEY, multi))?.mismatches).toEqual([
      'missing-ports',
      'dhcp',
    ]);
  });

  test('gagal masuk bridge baru: port dikembalikan ke bridge lama', async () => {
    const { service, options, members } = await setup();
    let rejected = false;
    const fetchImpl: typeof fetch = (url, init) => {
      if (init?.method === 'PUT' && !rejected) {
        rejected = true;
        return Promise.reject(new Error('putus'));
      }
      return fetch(url, init);
    };
    expect(await service.apply({ ...options, fetchImpl }, KEY, multi, ['ether1'])).toEqual({
      ok: false,
      outcome: 'unreachable',
    });
    expect(members('UBNTSingle')).toEqual(['ether1']);
  });

  test('pindah dari bridge asing gagal: port dikembalikan', async () => {
    const { service, options, members } = await setup();
    let rejected = false;
    const fetchImpl: typeof fetch = (url, init) => {
      if (init?.method === 'PUT' && !rejected) {
        rejected = true;
        return Promise.reject(new Error('putus'));
      }
      return fetch(url, init);
    };
    await service.apply({ ...options, fetchImpl }, KEY, single, ['ether3']);
    expect(members('BridgeKantor')).toEqual(['ether3']);
  });

  test('gagal di tengah: niat diingat sampai diterapkan ulang', async () => {
    let failPatch = true;
    const { service, options } = await setup({}, {}, (path) =>
      failPatch && path.startsWith('/rest/ip/dhcp-server/') ? 'error' : undefined,
    );
    expect(await service.apply(options, KEY, multi, ['ether3'])).toMatchObject({ ok: false });
    expect(await service.status(options, KEY, multi)).toMatchObject({
      mismatches: ['dhcp'],
      interrupted: true,
    });
    failPatch = false;
    expect(await service.apply(options, KEY, multi, ['ether3'])).toEqual({ ok: true });
    expect((await service.status(options, KEY, multi))?.interrupted).toBe(false);
  });

  test('port yang tak ditawarkan ditolak tanpa menulis; router sibuk tak dibaca', async () => {
    const { rest, service, options } = await setup();
    for (const ports of [['ether5'], ['tak-ada'], []]) {
      expect(await service.apply(options, KEY, single, ports)).toEqual({
        ok: false,
        outcome: 'invalid-ports',
      });
    }
    expect(rest.requests.every((request) => request.method === 'GET')).toBe(true);
    const busy = await createModeService({
      store: openRotationStore(':memory:'),
      tryAcquire: () => false,
      release: () => undefined,
      computerPort: async () => 'ether5',
      computerArp: async () => null,
    }).apply(options, KEY, multi, ['ether1']);
    expect(busy).toEqual({ ok: false, outcome: 'busy' });
  });
});

describe('pemeriksaan sebelum inject', () => {
  const ready = {
    bridgePorts: [
      { '.id': '*5', bridge: 'BridgeAll', interface: 'ether5' },
      { '.id': '*1', bridge: 'BridgeAll', interface: 'ether1' },
    ],
    bridgeHosts: [
      {
        '.id': '*1',
        bridge: 'BridgeAll',
        'mac-address': 'AA:00:00:00:00:01',
        'on-interface': 'ether1',
      },
      {
        '.id': '*2',
        bridge: 'BridgeAll',
        'mac-address': 'AA:00:00:00:00:02',
        'on-interface': 'ether5',
      },
    ],
  };
  const target = { ip: '192.168.88.1', direct: true };

  test('mode salah ditahan dengan sebabnya; sesuai = lolos', async () => {
    const first = await setup();
    expect(await first.service.preflight(first.options, single, target)).toContain(
      'belum ada port perangkat',
    );
    await first.rest.close();
    const { service, options } = await setup(ready);
    expect(await service.preflight(options, single, target)).toBeNull();
  });

  test('router tak terbaca ditahan; port komputer tak dikenal tidak menahan', async () => {
    const down = await setup(ready, {}, () => 'error');
    expect(await down.service.preflight(down.options, single, target)).toBe(PREFLIGHT_UNREADABLE);
    await down.rest.close();
    const { service, options } = await setup({}, { computerPort: async () => null });
    expect(await service.preflight(options, single, target)).toBeNull();
  });

  test('alamat target dijawab dari port lain ditahan, kecuali alamat itu milik router (NAT)', async () => {
    const { service, options } = await setup(ready, {
      computerArp: async () => 'aa-00-00-00-00-02',
    });
    expect(await service.preflight(options, single, target)).toBe(PREFLIGHT_WRONG_PORT);
    expect(await service.preflight(options, single, { ...target, direct: false })).toBeNull();
  });

  test('Multi: dua MAC beralamat sama di port berbeda ditahan; satu perangkat yang terdengar dua kali tidak', async () => {
    const neighbor = (id: string, mac: string, iface: string) => ({
      '.id': id,
      address: '192.168.88.9',
      'mac-address': mac,
      interface: iface,
    });
    const dhcpServers = [{ '.id': '*A', name: 'All', interface: 'BridgeAll', disabled: 'false' }];
    const once = await setup({
      ...ready,
      dhcpServers,
      neighbors: [
        neighbor('*1', 'AA:00:00:00:00:01', 'ether1,BridgeAll'),
        neighbor('*2', 'AA:00:00:00:00:01', 'BridgeAll'),
      ],
    });
    const at = { ip: '192.168.88.9', direct: true };
    expect(await once.service.preflight(once.options, multi, at)).toBeNull();
    await once.rest.close();
    const twice = await setup({
      ...ready,
      dhcpServers,
      neighbors: [
        neighbor('*1', 'AA:00:00:00:00:01', 'ether1,BridgeAll'),
        neighbor('*2', 'AA:00:00:00:00:03', 'ether2,BridgeAll'),
      ],
    });
    expect(await twice.service.preflight(twice.options, multi, at)).toBe(PREFLIGHT_DUPLICATE);
  });
});
