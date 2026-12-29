import type { SetupGoal } from '@countrylock/router';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type FakeMode,
  type FakeRouterData,
  type FakeRouterRest,
  startFakeRouterRest,
} from '../../../test-support/fake-router-rest';
import { createSetupService } from './setup-service';

const LABEL = 'SANDI-LABEL';
const goal: SetupGoal = {
  ip: '192.168.88.2',
  address: '192.168.88.2/24',
  bridge: 'BridgeAll',
  password: 'sandi-bundel',
  factoryEligible: true,
};
const SERIAL = 'AB1234567890';

const factory = (): FakeRouterData => ({
  deviceMode: { mode: 'advanced' },
  bridges: [{ '.id': '*A1', name: 'bridge', comment: 'defconf' }],
  addresses: [{ '.id': '*A2', address: '192.168.88.1/24', interface: 'bridge' }],
  filters: [
    { '.id': '*A3', action: 'accept', comment: 'defconf: accept established' },
    { '.id': '*A4', action: 'drop', comment: 'defconf: drop all not coming from LAN' },
    { '.id': '*A5', action: 'drop', comment: 'operator' },
  ],
  nat: [{ '.id': '*A6', comment: 'defconf: masquerade' }],
  dhcpClients: [{ '.id': '*A7', interface: 'ether1', comment: 'defconf' }],
  dhcpNetworks: [{ '.id': '*A8', comment: 'defconf' }],
  dhcpServers: [{ '.id': '*A9', name: 'defconf', interface: 'bridge' }],
  pools: [{ '.id': '*AA', name: 'default-dhcp' }],
  users: [{ '.id': '*1', name: 'admin' }],
});

const servers: FakeRouterRest[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

/**
 * Satu router palsu di dua alamat: `fetch` hanya meneruskan alamat yang memang dimiliki router saat itu dan menolak sandi
 * yang salah, seperti router nyata. `cut` = permintaan tulis ke-n yang diputus sebelum sampai.
 */
async function setup(
  options: {
    data?: FakeRouterData;
    modes?: (path: string) => FakeMode | undefined;
    password?: string;
    cut?: number;
    /** Permintaan tulis ke-n yang SAMPAI ke router, tetapi jawabannya hilang. */
    lost?: number;
    /** Jumlah permintaan sesudah `lost` yang ikut tak terjawab. */
    silent?: number;
    acquired?: boolean;
    /** Perangkat lain di alamat pabrik yang menolak sandi. */
    stranger?: boolean;
  } = {},
) {
  const rest = await startFakeRouterRest(options.modes, options.data ?? factory());
  servers.push(rest);
  const state = {
    password: options.password ?? LABEL,
    cut: options.cut ?? 0,
    writes: 0,
    silent: 0,
    now: 0,
  };
  const hosts: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (state.silent > 0) {
      state.silent -= 1;
      throw new Error('tak terjangkau');
    }
    if (options.stranger && url.hostname === '192.168.88.1') {
      return new Response('{}', { status: 401 });
    }
    const owned = rest
      .records('/rest/ip/address')
      .some((entry) => String(entry.address).split('/')[0] === url.hostname);
    if (!owned) throw new Error('tak terjangkau');
    const sent = new Headers(init?.headers).get('authorization');
    if (sent !== `Basic ${Buffer.from(`admin:${state.password}`).toString('base64')}`) {
      return new Response('{}', { status: 401 });
    }
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      state.writes += 1;
      hosts.push(url.hostname);
      if (state.writes === state.cut) throw new Error('putus');
    }
    const answer = await fetch(`http://127.0.0.1:${rest.port}${url.pathname}${url.search}`, init);
    if (method === 'PATCH' && url.pathname.startsWith('/rest/user/')) {
      state.password = (JSON.parse(String(init?.body)) as { password: string }).password;
    }
    // RouterOS menyimpan rujukan ke bridge, jadi alamatnya ikut bernama baru.
    if (method === 'PATCH' && url.pathname.startsWith('/rest/interface/bridge/')) {
      const { name } = JSON.parse(String(init?.body)) as { name: string };
      for (const entry of rest.records('/rest/ip/address')) entry.interface = name;
    }
    if (method !== 'GET' && state.writes === options.lost) {
      state.silent = options.silent ?? 0;
      throw new Error('jawaban hilang');
    }
    return answer;
  };
  const release = vi.fn();
  const service = createSetupService({
    tryAcquire: () => options.acquired ?? true,
    release,
    connection: { fetchImpl },
    wait: async () => undefined,
    now: () => state.now,
  });
  const ids = (path: string) => rest.records(path).map((entry) => entry['.id']);
  return { rest, service, state, hosts, release, ids };
}

const inspected = (over = {}) => ({
  ok: true,
  board: 'RB850Gx2',
  version: '7.22.2 (stable)',
  serial: SERIAL,
  deviceMode: 'ready',
  kind: 'factory',
  ...over,
});

describe('setup router dari pabrik', () => {
  test('pabrik sampai siap: objek pabrik dibuang lewat alamat baru, sandi terakhir', async () => {
    const { rest, service, state, hosts, release, ids } = await setup();
    expect(await service.inspect(goal, LABEL)).toEqual(inspected());
    expect(state.writes).toBe(0);
    expect(await service.run(goal, LABEL, SERIAL)).toEqual({ ok: true });

    expect(rest.records('/rest/interface/bridge')[0]?.name).toBe('BridgeAll');
    expect(rest.records('/rest/ip/address').map((entry) => entry.address)).toEqual([
      '192.168.88.2/24',
    ]);
    expect(ids('/rest/ip/firewall/filter')).toEqual(['*A5']);
    for (const path of [
      'firewall/nat',
      'dhcp-client',
      'dhcp-server/network',
      'dhcp-server',
      'pool',
    ])
      expect(ids(`/rest/ip/${path}`)).toEqual([]);
    expect(state.password).toBe(goal.password);
    // Hanya ganti nama dan tambah alamat yang lewat alamat pabrik.
    expect(hosts.filter((host) => host === '192.168.88.1')).toHaveLength(2);
    expect(rest.requests.filter((r) => r.method !== 'GET').at(-1)?.path).toBe('/rest/user/*1');
    expect(release).toHaveBeenCalledTimes(1);
  });

  test('putus sebelum sampai ke router di langkah mana pun: dijalankan ulang sampai selesai', async () => {
    // 2 langkah alamat pabrik + 8 penghapusan + 1 sandi.
    for (let cut = 1; cut <= 11; cut += 1) {
      const { service, state, release, ids } = await setup({ cut });
      expect(await service.run(goal, LABEL, SERIAL), `putus ke-${cut}`).toEqual({
        ok: false,
        reason: cut === 11 ? 'password-unverified' : 'write-failed',
      });
      expect(release).toHaveBeenCalledTimes(1);
      expect(state.password).toBe(LABEL);
      expect(await service.inspect(goal, LABEL)).toEqual(inspected());
      expect(await service.run(goal, LABEL, SERIAL), `ulang ke-${cut}`).toEqual({ ok: true });
      expect(ids('/rest/ip/firewall/filter')).toEqual(['*A5']);
      expect(state.password).toBe(goal.password);
    }
  });

  test('jawaban hilang padahal router sudah berubah: ulangan tetap selesai', async () => {
    for (let lost = 1; lost <= 11; lost += 1) {
      const { service, state, ids } = await setup({ lost, silent: lost === 11 ? 3 : 0 });
      expect(await service.run(goal, LABEL, SERIAL), `hilang ke-${lost}`).toEqual({
        ok: false,
        reason: lost === 11 ? 'password-unverified' : 'write-failed',
      });
      // Sandi ke-11 sudah berganti, jadi ulangan dengan sandi label harus mengenali setup yang selesai.
      expect(state.password).toBe(lost === 11 ? goal.password : LABEL);
      expect(await service.run(goal, LABEL, SERIAL), `ulang ke-${lost}`).toEqual({ ok: true });
      expect(ids('/rest/ip/firewall/filter')).toEqual(['*A5']);
      expect(state.password).toBe(goal.password);
    }
    // Verifikasi sandi yang sempat tak terjawab dicoba lagi sendiri.
    const { service } = await setup({ lost: 11, silent: 1 });
    expect(await service.run(goal, LABEL, SERIAL)).toEqual({ ok: true });
  });

  test('dibuka lagi sesudah selesai: dikenali dari sandi bundel, bukan disebut sandi salah', async () => {
    const { service } = await setup();
    expect(await service.run(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(await service.inspect(goal, LABEL)).toEqual({ ok: false, reason: 'already-done' });
  });

  test('perangkat lain di alamat pabrik: ditolak tanpa menulis', async () => {
    const data = {
      ...factory(),
      addresses: [{ '.id': '*AB', address: goal.address, interface: 'bridge' }],
    };
    const { service, state } = await setup({ data, stranger: true });
    expect(await service.run(goal, LABEL, SERIAL)).toEqual({ ok: false, reason: 'address-in-use' });
    expect(state.writes).toBe(0);
  });

  test('ditolak sebelum menulis: router lain, bukan pabrik, sandi salah, device-mode, sibuk', async () => {
    const cases: [Parameters<typeof setup>[0], string, string, string][] = [
      [{}, LABEL, 'SN-LAIN', 'other-router'],
      [{}, 'salah', SERIAL, 'auth-failed'],
      [{ acquired: false }, LABEL, SERIAL, 'busy'],
      [{ data: { ...factory(), deviceMode: { mode: 'home' } } }, LABEL, SERIAL, 'device-mode'],
      [
        { data: { ...factory(), routerboard: { 'serial-number': '' } } },
        LABEL,
        SERIAL,
        'not-factory',
      ],
      [
        { data: { ...factory(), bridges: [{ '.id': '*A1', name: 'bridge' }] } },
        LABEL,
        SERIAL,
        'not-factory',
      ],
      [
        { data: { ...factory(), resource: { version: '6.49', 'board-name': 'x' } } },
        LABEL,
        SERIAL,
        'not-v7',
      ],
      // Satu daftar tak terbaca: rencana tak boleh dihitung dari daftar kosong.
      [
        { modes: (path) => (path === '/rest/ip/firewall/filter' ? 'error' : undefined) },
        LABEL,
        SERIAL,
        'unreachable',
      ],
    ];
    for (const [options, password, serial, reason] of cases) {
      const { service, state } = await setup(options);
      expect(await service.run(goal, password, serial)).toEqual({ ok: false, reason });
      expect(state.writes).toBe(0);
    }
  });

  test('device-mode: dikirim sekali sebagai job, tak diulang selama masih menunggu', async () => {
    const onExecute = vi.fn();
    const { service, state } = await setup({
      data: { ...factory(), deviceMode: { mode: 'home' }, onExecute },
    });
    expect(await service.inspect(goal, LABEL)).toEqual(inspected({ deviceMode: 'needs-advanced' }));
    expect(await service.enableAdvanced(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(onExecute.mock.calls).toEqual([
      [{ script: '/system/device-mode/update mode=advanced' }],
    ]);
    expect(await service.enableAdvanced(goal, LABEL, SERIAL)).toEqual({
      ok: false,
      reason: 'device-mode-pending',
    });
    state.now = 5 * 60_000;
    expect(await service.enableAdvanced(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(onExecute).toHaveBeenCalledTimes(2);
  });

  test('device-mode: jawaban hilang dihitung terkirim; tiga percobaan = berhenti; sudah siap = tanpa kirim', async () => {
    const lost = await setup({ data: { ...factory(), deviceMode: { mode: 'home' } }, cut: 1 });
    expect(await lost.service.enableAdvanced(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(await lost.service.enableAdvanced(goal, LABEL, SERIAL)).toMatchObject({
      reason: 'device-mode-pending',
    });
    const spent = await setup({
      data: { ...factory(), deviceMode: { mode: 'home', 'attempt-count': '3' } },
    });
    expect(await spent.service.enableAdvanced(goal, LABEL, SERIAL)).toMatchObject({
      reason: 'device-mode-attempts',
    });
    const ready = await setup();
    expect(await ready.service.enableAdvanced(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(spent.state.writes + ready.state.writes).toBe(0);
  });

  test('device-mode router terpakai: dibaca, diminta sekali, dan sandi salah tak mengirim', async () => {
    const onExecute = vi.fn();
    const rest = await startFakeRouterRest(undefined, { deviceMode: { mode: 'home' }, onExecute });
    servers.push(rest);
    let free = false;
    const service = createSetupService({ tryAcquire: () => free, release: () => {} });
    const options = { host: '127.0.0.1', port: rest.port, username: 'admin', password: 'x' };
    expect(await service.deviceMode(options)).toBe('needs-advanced');
    expect(await service.requestAdvanced(options)).toEqual({ ok: false, reason: 'busy' });
    free = true;
    expect(await service.requestAdvanced(options)).toEqual({ ok: true });
    expect(await service.requestAdvanced(options)).toMatchObject({ reason: 'device-mode-pending' });
    expect(onExecute.mock.calls).toEqual([
      [{ script: '/system/device-mode/update mode=advanced' }],
    ]);
    // Sudah advanced (fetch dimatikan tersendiri): tidak ada yang dikirim, jadi bukan "berhasil diminta".
    const ready = await startFakeRouterRest(undefined, {
      deviceMode: { mode: 'advanced', fetch: 'false' },
      onExecute,
    });
    servers.push(ready);
    expect(await service.requestAdvanced({ ...options, port: ready.port })).toEqual({
      ok: false,
      reason: 'device-mode-ready',
    });
    expect(onExecute).toHaveBeenCalledOnce();
  });

  test('sandi label tak pernah muncul di hasil atau badan permintaan', async () => {
    const { rest, service } = await setup();
    const results = [
      await service.inspect(goal, LABEL),
      await service.run(goal, LABEL, 'lain'),
      await service.run(goal, LABEL, SERIAL),
    ];
    expect(JSON.stringify(results)).not.toMatch(/SANDI-LABEL|sandi-bundel/);
    expect(JSON.stringify(rest.requests.map((r) => [r.path, r.body]))).not.toContain(LABEL);
  });
});
