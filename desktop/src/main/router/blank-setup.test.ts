import type { BlankCandidate, SetupGoal } from '@countrylock/router';
import { blankSetupScript, terminalExecute } from '@countrylock/router/blank';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type FakeRouterData,
  type FakeRouterRest,
  startFakeRouterRest,
} from '../../../test-support/fake-router-rest';
import { restExecute } from './blank-setup';
import { parseIpv6Url } from './link-local-fetch';
import type { MacTelnetRequest, MacTelnetResult } from './mactelnet-client';
import { createSetupService } from './setup-service';

const LABEL = 'SANDI-LABEL';
const goal: SetupGoal = {
  ip: '10.3.1.1',
  address: '10.3.1.1/24',
  bridge: 'BridgeAll',
  password: 'sandi-bundel',
  factoryEligible: false,
};
const SERIAL = 'AB1234567890';
const ADAPTER = { mac: 'AA-BB-CC-00-00-01', index: 12, ip: '169.254.1.2' };
const candidate = (over: Partial<BlankCandidate> = {}): BlankCandidate => ({
  key: 'ID-1',
  mac: '02:00:00:00:00:01',
  board: 'RB850Gx2',
  version: '7.22.2',
  port: 'ether2',
  ipv6: 'fe80::1',
  ...over,
});
const blankData = (): FakeRouterData => ({
  deviceMode: { mode: 'advanced' },
  users: [{ '.id': '*1', name: 'admin' }],
});

const servers: FakeRouterRest[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

interface Options {
  data?: FakeRouterData;
  candidates?: BlankCandidate[];
  adapter?: typeof ADAPTER | null;
  /** REST link-local tak menjawab. */
  noRest?: boolean;
  /** Akibat script di router: seluruhnya, atau terputus sesudah bridge/alamat dibuat. */
  effect?: 'full' | 'bridge' | 'address' | 'nothing';
  /** Jawaban kiriman script hilang. */
  lost?: boolean;
  /** Perangkat di 192.168.88.1: menolak sandi, atau menerima apa pun. */
  atFactory?: number;
  /** Status jawaban untuk semua permintaan IPv4 ke alamat bundel (perangkat lain). */
  atOwn?: number;
}

/**
 * Router kosong palsu: REST di `fe80::1%12`, MAC-Telnet, dan IPv4 hanya sesudah script memasukkan port komputer ke bridge.
 */
async function setup(options: Options = {}) {
  const state = {
    password: LABEL,
    joined: false,
    now: 0,
    effect: options.effect ?? 'full',
    noRest: options.noRest ?? false,
  };
  const scripts: string[] = [];
  const apply = (script: string) => {
    scripts.push(script);
    if (script.includes('device-mode') || state.effect === 'nothing') return;
    if (rest.records('/rest/interface/bridge').length === 0) {
      rest.add('/rest/interface/bridge', { name: goal.bridge });
    }
    if (state.effect === 'bridge') return;
    if (rest.records('/rest/ip/address').length === 0) {
      rest.add('/rest/ip/address', { address: goal.address, interface: goal.bridge });
    }
    state.joined = state.effect === 'full';
  };
  const rest = await startFakeRouterRest(undefined, {
    ...(options.data ?? blankData()),
    onExecute: (body) => apply((body as { script: string }).script),
  });
  servers.push(rest);

  /** `host`, metode, dan sandi tiap permintaan yang sampai ke jaringan. */
  const sent: { host: string; method: string; password: string }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const link = parseIpv6Url(String(input));
    const url = link ? new URL(`http://router${link.path}`) : new URL(String(input));
    const host = link?.host ?? url.hostname;
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const password = Buffer.from(auth.slice(6), 'base64').toString().slice('admin:'.length);
    const method = init?.method ?? 'GET';
    sent.push({ host, method, password });
    if (!link && host === '192.168.88.1' && options.atFactory) {
      return new Response('{}', { status: options.atFactory });
    }
    if (!link && host === goal.ip && options.atOwn) {
      return new Response('{}', { status: options.atOwn });
    }
    const reachable = link
      ? !state.noRest && host === 'fe80::1%12'
      : state.joined && host === goal.ip;
    if (!reachable) throw new Error('tak terjangkau');
    if (password !== state.password) return new Response('{}', { status: 401 });
    const answer = await fetch(`http://127.0.0.1:${rest.port}${url.pathname}${url.search}`, init);
    if (method === 'PATCH' && url.pathname.startsWith('/rest/user/')) {
      state.password = (JSON.parse(String(init?.body)) as { password: string }).password;
    }
    if (link && url.pathname === '/rest/execute' && options.lost) throw new Error('jawaban hilang');
    return answer;
  };

  const facts = () => {
    const count = (path: string) => rest.records(path).length;
    const [bridge] = rest.records('/rest/interface/bridge');
    const [address] = rest.records('/rest/ip/address');
    const counts = [
      '/rest/interface/bridge',
      '/rest/interface/vlan',
      '/rest/ip/address',
      '/rest/ip/route',
      '/rest/ip/dhcp-server',
      '/rest/ip/dhcp-client',
      '/rest/ip/dhcp-server/network',
      '/rest/ip/pool',
      '/rest/ip/firewall/filter',
      '/rest/ip/firewall/nat',
      '/rest/ppp/secret',
      '/rest/system/script',
      '/rest/system/scheduler',
      '/rest/user',
    ].map(count);
    const fields = [
      '7.22.2 (stable)',
      'RB850Gx2',
      SERIAL,
      (options.data ?? blankData()).deviceMode
        ? ((options.data ?? blankData()).deviceMode as { mode: string }).mode
        : '',
      '0',
      ...counts,
      bridge?.name ?? '',
      address?.address ?? '',
      address?.interface ?? '',
      'admin',
    ];
    return `QC|${fields.join('|')}|END`;
  };
  const macTelnet = vi.fn(async (request: MacTelnetRequest): Promise<MacTelnetResult> => {
    if (request.password !== state.password) return { ok: false, outcome: 'auth-failed' };
    if (request.command.startsWith('/execute')) {
      apply(request.command);
      return options.lost
        ? { ok: false, outcome: 'unreachable', sent: true }
        : { ok: true, output: '' };
    }
    const output = facts();
    return request.expect?.(output) ? { ok: true, output } : { ok: false, outcome: 'bad-response' };
  });
  const discover = vi.fn(async () => options.candidates ?? [candidate()]);
  const service = createSetupService({
    tryAcquire: () => true,
    release: () => undefined,
    connection: { fetchImpl },
    wait: async () => undefined,
    now: () => state.now,
    blank: {
      adapter: () => (options.adapter === undefined ? ADAPTER : options.adapter),
      discover,
      macTelnet,
    },
  });
  const writes = () =>
    sent.filter((r) => r.method !== 'GET').length +
    macTelnet.mock.calls.filter(([r]) => r.command.startsWith('/execute')).length;
  return { rest, service, state, sent, scripts, discover, macTelnet, writes };
}

const inspected = (over = {}) => ({
  ok: true,
  board: 'RB850Gx2',
  version: '7.22.2 (stable)',
  serial: SERIAL,
  deviceMode: 'ready',
  kind: 'blank',
  via: 'ipv6',
  port: 'ether2',
  ...over,
});
const failed = (reason: string) => ({ ok: false, reason });

describe('setup router kosong: kapan dicoba', () => {
  test('hanya bila alamat bundel dan alamat pabrik sama-sama diam', async () => {
    const h = await setup();
    expect(await h.service.inspect(goal, LABEL)).toEqual(inspected());
    expect(h.discover).toHaveBeenCalledWith(ADAPTER.ip, goal.ip);
    expect(h.writes()).toBe(0);

    for (const [options, reason, eligible] of [
      [{ atOwn: 401 }, 'auth-failed', false],
      [{ atOwn: 401 }, 'auth-failed', true],
      // Alamat bundel diam, tetapi alamat pabrik dipegang perangkat yang menolak sandi.
      [{ atFactory: 401 }, 'auth-failed', true],
      [{ atOwn: 500 }, 'unreachable', false],
    ] as const) {
      const other = await setup(options);
      const target = { ...goal, factoryEligible: eligible };
      expect(await other.service.inspect(target, LABEL)).toEqual(failed(reason));
      expect(other.discover).not.toHaveBeenCalled();
    }
  });

  test('alamat bundel dan pabrik dipegang dua perangkat = address-in-use tanpa mencari', async () => {
    const h = await setup({
      data: {
        ...blankData(),
        bridges: [{ '.id': '*B', name: goal.bridge }],
        addresses: [{ '.id': '*C', address: goal.address, interface: goal.bridge }],
      },
      atFactory: 401,
    });
    h.state.joined = true;
    const eligible = { ...goal, factoryEligible: true };
    expect(await h.service.run(eligible, LABEL, SERIAL)).toEqual(failed('address-in-use'));
    expect(h.discover).not.toHaveBeenCalled();
    expect(h.writes()).toBe(0);
  });

  test('bundel di luar segmen pabrik: router pabrik menjawab = ditolak tanpa sandi label ke sana', async () => {
    for (const status of [401, 200, 500]) {
      const h = await setup({ atFactory: status });
      for (const result of [
        await h.service.inspect(goal, LABEL),
        await h.service.run(goal, LABEL, SERIAL),
        await h.service.enableAdvanced(goal, LABEL, SERIAL),
      ])
        expect(result).toEqual(failed('unsupported-bundle'));
      const toFactory = h.sent.filter((r) => r.host === '192.168.88.1');
      expect(toFactory.length).toBeGreaterThan(0);
      expect(toFactory.every((r) => r.password === '' && r.method === 'GET')).toBe(true);
      expect(h.discover).not.toHaveBeenCalled();
      expect(h.writes()).toBe(0);
    }
  });

  test('tanpa adapter, tanpa atau dua kandidat, port tak diketahui: berhenti sebelum mengirim sandi', async () => {
    for (const [options, reason] of [
      [{ adapter: null }, 'no-adapter'],
      [{ candidates: [] }, 'unreachable'],
      [{ candidates: [candidate(), candidate({ key: 'ID-2' })] }, 'many-blank'],
      [{ candidates: [candidate({ port: null })] }, 'not-blank'],
      [{ candidates: [candidate({ port: 'ether1"; /user add' })] }, 'not-blank'],
    ] as const) {
      const h = await setup(options as Options);
      expect(await h.service.run(goal, LABEL, SERIAL)).toEqual(failed(reason));
      expect(h.sent.some((r) => r.host.startsWith('fe80'))).toBe(false);
      expect(h.macTelnet).not.toHaveBeenCalled();
      expect(h.writes()).toBe(0);
    }
  });
});

describe('setup router kosong: kiriman tak sampai', () => {
  test('MAC-Telnet macet sebelum perintah terkirim = gagal, device-mode tak dicatat', async () => {
    const data = { ...blankData(), deviceMode: { mode: 'home' } };
    const h = await setup({ noRest: true, data });
    const read = h.macTelnet.getMockImplementation();
    h.macTelnet.mockImplementation(async (request) =>
      request.command.startsWith('/execute') || !read
        ? { ok: false, outcome: 'unreachable' }
        : read(request),
    );
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(await h.service.enableAdvanced(goal, LABEL, SERIAL)).toEqual(
        failed('mactelnet-failed'),
      );
    }
    const ready = await setup({ noRest: true });
    const facts = ready.macTelnet.getMockImplementation();
    ready.macTelnet.mockImplementation(async (request) =>
      request.command.startsWith('/execute') || !facts
        ? { ok: false, outcome: 'bad-response' }
        : facts(request),
    );
    expect(await ready.service.run(goal, LABEL, SERIAL)).toEqual(failed('mactelnet-failed'));
  });

  test('REST 401 saat mengirim perintah = pasti ditolak', async () => {
    const fetchImpl = async () => new Response('{}', { status: 401 });
    expect(
      await restExecute({ host: goal.ip, username: 'admin', password: LABEL, fetchImpl }, ':put 1'),
    ).toBe(false);
  });

  test('satu bidang berkarakter tersembunyi dari MAC-Telnet = not-blank, tanpa tulisan', async () => {
    for (const [seri, board] of [
      [`${SERIAL}\u200b`, 'RB850Gx2'],
      [SERIAL, 'RB850\u202eGx2'],
    ]) {
      const h = await setup({ noRest: true });
      h.macTelnet.mockResolvedValue({
        ok: true,
        output: `QC|7.22|${board}|${seri}|advanced|0|0|0|0|0|0|0|0|0|0|0|0|0|0|1||||admin|END`,
      });
      expect(await h.service.inspect(goal, LABEL)).toEqual(failed('not-blank'));
      expect(h.writes()).toBe(0);
    }
  });

  test('soket penemuan tak dapat dibuka = no-adapter, bukan router diam', async () => {
    const h = await setup();
    h.discover.mockResolvedValue(null as never);
    expect(await h.service.inspect(goal, LABEL)).toEqual(failed('no-adapter'));
  });
});

describe('setup router kosong: membaca', () => {
  test('REST bila menjawab; tanpa IPv6 atau REST diam = MAC-Telnet', async () => {
    const ipv6 = await setup();
    expect(await ipv6.service.inspect(goal, LABEL)).toEqual(inspected());
    expect(ipv6.macTelnet).not.toHaveBeenCalled();

    for (const options of [{ candidates: [candidate({ ipv6: null })] }, { noRest: true }]) {
      const h = await setup(options);
      expect(await h.service.inspect(goal, LABEL)).toEqual(inspected({ via: 'mactelnet' }));
      expect(h.macTelnet.mock.calls[0]?.[0]).toMatchObject({
        bindAddress: ADAPTER.ip,
        srcMac: ADAPTER.mac,
        dstMac: '02:00:00:00:00:01',
        user: 'admin',
        password: LABEL,
      });
    }
  });

  test('sandi ditolak REST = tanpa MAC-Telnet; MAC-Telnet ditolak atau diam', async () => {
    const h = await setup();
    expect(await h.service.inspect(goal, 'salah')).toEqual(failed('auth-failed'));
    expect(h.macTelnet).not.toHaveBeenCalled();
    const mac = await setup({ noRest: true });
    expect(await mac.service.inspect(goal, 'salah')).toEqual(failed('auth-failed'));
    mac.macTelnet.mockResolvedValue({ ok: false, outcome: 'unreachable' });
    expect(await mac.service.inspect(goal, LABEL)).toEqual(failed('mactelnet-failed'));
  });

  test('daftar tak terbaca = unreachable; .id tak sah tetap dihitung; entri dinamis tidak', async () => {
    const broken = await setup({ data: { ...blankData(), schedulers: {} } });
    expect(await broken.service.run(goal, LABEL, SERIAL)).toEqual(failed('unreachable'));
    const invalid = await setup({ data: { ...blankData(), pppSecrets: [{ name: 'x' }] } });
    expect(await invalid.service.run(goal, LABEL, SERIAL)).toEqual(failed('not-blank'));
    const dynamic = await setup({
      data: {
        ...blankData(),
        addresses: [{ address: '10.9.0.1/24', dynamic: 'true' }],
        routes: [{ 'dst-address': '10.9.0.0/24', dynamic: true }],
      },
    });
    expect(await dynamic.service.inspect(goal, LABEL)).toEqual(inspected());
    expect(broken.writes() + invalid.writes()).toBe(0);
  });

  test('nomor seri berkarakter tersembunyi ditolak sebelum menulis', async () => {
    const h = await setup({
      data: { ...blankData(), routerboard: { 'serial-number': 'AB\u202e12' } },
    });
    expect(await h.service.inspect(goal, LABEL)).toEqual(failed('not-blank'));
    expect(h.writes()).toBe(0);
  });

  test('konfigurasi asing atau bukan RouterOS 7: ditolak tanpa tulisan di kedua jalur', async () => {
    for (const noRest of [false, true]) {
      const h = await setup({
        noRest,
        data: { ...blankData(), nat: [{ '.id': '*9', action: 'masquerade' }] },
      });
      for (const result of [
        await h.service.inspect(goal, LABEL),
        await h.service.run(goal, LABEL, SERIAL),
        await h.service.enableAdvanced(goal, LABEL, SERIAL),
      ])
        expect(result).toEqual(failed('not-blank'));
      expect(h.writes()).toBe(0);
    }
    const old = await setup({
      data: { ...blankData(), resource: { version: '6.49', 'board-name': 'x' } },
    });
    expect(await old.service.run(goal, LABEL, SERIAL)).toEqual(failed('not-v7'));
  });
});

describe('setup router kosong: menulis', () => {
  const script = blankSetupScript(goal, 'ether2') ?? '';

  test('script sekali, lalu sandi diganti terakhir lewat alamat bundel (dua jalur)', async () => {
    for (const noRest of [false, true]) {
      const h = await setup({ noRest });
      expect(await h.service.run(goal, LABEL, SERIAL)).toEqual({ ok: true });
      expect(h.scripts).toEqual([noRest ? terminalExecute(script) : script]);
      expect(h.state.password).toBe(goal.password);
      expect(h.discover).toHaveBeenCalledOnce();
      expect(h.sent.filter((r) => r.method !== 'GET').at(-1)).toMatchObject({
        method: 'PATCH',
        host: goal.ip,
      });
      // Sandi bundel hanya ke alamat bundel.
      expect(h.sent.filter((r) => r.password === goal.password && r.host !== goal.ip)).toEqual([]);
    }
  });

  test('jawaban kiriman hilang = lanjut; alamat tak pernah menjawab = moved-unreachable', async () => {
    for (const noRest of [false, true]) {
      const lost = await setup({ noRest, lost: true });
      expect(await lost.service.run(goal, LABEL, SERIAL)).toEqual({ ok: true });
      const silent = await setup({ noRest, effect: 'nothing' });
      expect(await silent.service.run(goal, LABEL, SERIAL)).toEqual(failed('moved-unreachable'));
      expect(silent.state.password).toBe(LABEL);
    }
  });

  test('ditolak sebelum menulis: router lain, device-mode', async () => {
    for (const noRest of [false, true]) {
      const other = await setup({ noRest });
      expect(await other.service.run(goal, LABEL, 'SN-LAIN')).toEqual(failed('other-router'));
      const home = await setup({ noRest, data: { ...blankData(), deviceMode: { mode: 'home' } } });
      expect(await home.service.run(goal, LABEL, SERIAL)).toEqual(failed('device-mode'));
      expect(other.writes() + home.writes()).toBe(0);
    }
  });

  test('terputus sesudah bridge atau alamat dibuat: dijalankan ulang sampai selesai', async () => {
    for (const effect of ['bridge', 'address'] as const) {
      for (const noRest of [false, true]) {
        const h = await setup({ effect, noRest });
        expect(await h.service.run(goal, LABEL, SERIAL)).toEqual(failed('moved-unreachable'));
        h.state.effect = 'full';
        expect(await h.service.run(goal, LABEL, SERIAL)).toEqual({ ok: true });
        expect(h.rest.records('/rest/ip/address')).toHaveLength(1);
        expect(h.state.password).toBe(goal.password);
      }
    }
    // Port komputer sudah masuk bridge: jalur IPv4 yang melanjutkan.
    const h = await setup({ effect: 'address' });
    await h.service.run(goal, LABEL, SERIAL);
    h.state.joined = true;
    expect(await h.service.run(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(h.scripts).toHaveLength(1);
    expect(h.state.password).toBe(goal.password);
  });

  test('device-mode: penjaga yang sama untuk kedua pengantar', async () => {
    const data = { ...blankData(), deviceMode: { mode: 'home' } };
    const h = await setup({ data });
    expect(await h.service.enableAdvanced(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(h.scripts).toEqual(['/system/device-mode/update mode=advanced']);
    h.state.noRest = true;
    expect(await h.service.enableAdvanced(goal, LABEL, SERIAL)).toEqual(
      failed('device-mode-pending'),
    );
    h.state.now = 5 * 60_000;
    expect(await h.service.enableAdvanced(goal, LABEL, SERIAL)).toEqual({ ok: true });
    expect(h.scripts.at(-1)).toBe(terminalExecute('/system/device-mode/update mode=advanced'));

    const spent = await setup({
      noRest: true,
      data: { ...blankData(), deviceMode: { mode: 'home' } },
    });
    spent.macTelnet.mockResolvedValueOnce({
      ok: true,
      output: `QC|7.22|x|${SERIAL}|home|3|0|0|0|0|0|0|0|0|0|0|0|0|0|1||||admin|END`,
    });
    expect(await spent.service.enableAdvanced(goal, LABEL, SERIAL)).toEqual(
      failed('device-mode-attempts'),
    );
    expect(spent.writes()).toBe(0);
  });

  test('sandi label tak pernah muncul di hasil, script, atau badan permintaan', async () => {
    for (const noRest of [false, true]) {
      const h = await setup({ noRest });
      const results = [
        await h.service.inspect(goal, LABEL),
        await h.service.run(goal, LABEL, 'lain'),
        await h.service.run(goal, LABEL, SERIAL),
      ];
      expect(JSON.stringify(results)).not.toMatch(/SANDI-LABEL|sandi-bundel/);
      expect(JSON.stringify([h.scripts, h.rest.requests.map((r) => r.body)])).not.toContain(LABEL);
    }
  });
});
