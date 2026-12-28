import { describe, expect, test } from 'bun:test';
import type { ClSettings } from '../../../shared/countrylock-bundle';
import {
  fullDeviceModeName,
  planSetup,
  type SetupSnapshot,
  setupDeviceModeOf,
  setupGoalOf,
} from './setup-plan';

const goal = {
  ip: '192.168.88.2',
  address: '192.168.88.2/24',
  bridge: 'BridgeAll',
  password: 'x',
  factoryEligible: true,
};

const settings = (
  over: {
    ip?: string;
    username?: string;
    computerIp?: string;
    prefix?: number;
    bridge?: string;
  } = {},
) =>
  ({
    router: { ip: over.ip ?? goal.ip, username: over.username ?? 'admin', password: 'x' },
    routerDesired: {
      addresses: [
        { address: `192.168.88.2/${over.prefix ?? 24}`, bridge: 'BridgeAll' },
        { address: '192.168.88.1/24', bridge: 'BridgeAll' },
        { address: '10.0.0.2/24', bridge: 'BridgeAll' },
      ],
    },
    network: { computerIp: over.computerIp ?? '192.168.88.100', prefixLength: over.prefix ?? 24 },
    profiles: [
      {
        modes: {
          single: { interfaceBridge: 'UBNTSingle' },
          multi: { interfaceBridge: over.bridge ?? 'BridgeAll' },
        },
      },
    ],
  }) as unknown as ClSettings;

const row = (id: string, fields: Record<string, unknown>) => ({ id, fields });
const factory = (): SetupSnapshot => ({
  bridges: [row('*1', { name: 'bridge', comment: 'defconf' })],
  addresses: [
    row('*2', { address: '192.168.88.1/24', interface: 'bridge', comment: 'defconf' }),
    row('*3', { address: '10.1.1.1/24', interface: 'ether2', comment: 'defconf' }),
  ],
  filters: [
    row('*4', { action: 'accept', comment: 'defconf: accept established' }),
    row('*5', { action: 'drop', comment: 'defconf: drop all not coming from LAN' }),
    row('*6', { action: 'drop', comment: 'milik operator' }),
    row('*7', { action: 'drop', comment: 'defconfig lain' }),
  ],
  nats: [row('*8', { comment: 'defconf: masquerade' }), row('*9', {})],
  dhcpClients: [row('*A', { comment: 'defconf' })],
  dhcpNetworks: [row('*B', { comment: 'defconf' })],
  dhcpServers: [row('*C', { name: 'defconf' }), row('*D', { name: 'All' })],
  pools: [row('*E', { name: 'default-dhcp' }), row('*F', { name: 'lain' })],
});

describe('setup router dari pabrik', () => {
  test('sasaran: bridge pemilik alamat router; beda subnet, akun lain, atau bridge luar profil ditolak', () => {
    expect(setupGoalOf(settings())).toEqual(goal);
    expect(setupGoalOf(settings({ ip: '10.0.0.2' }))).toBeNull();
    // Di luar segmen pabrik atau di alamat pabrik: hanya jalur router kosong.
    expect(setupGoalOf(settings({ ip: '10.0.0.2', computerIp: '10.0.0.1' }))).toEqual({
      ...goal,
      ip: '10.0.0.2',
      address: '10.0.0.2/24',
      factoryEligible: false,
    });
    expect(setupGoalOf(settings({ ip: '192.168.88.1' }))?.factoryEligible).toBe(false);
    expect(setupGoalOf(settings({ computerIp: '192.168.88.1' }))?.factoryEligible).toBe(false);
    // Oktet terakhir sama blok, jaringan berbeda.
    expect(setupGoalOf(settings({ ip: '10.0.0.2', computerIp: '10.0.1.1' }))).toBeNull();
    expect(setupGoalOf(settings({ ip: '192.168.88.7' }))).toBeNull();
    expect(setupGoalOf(settings({ username: 'qc' }))).toBeNull();
    expect(setupGoalOf(settings({ computerIp: '10.0.0.5' }))).toBeNull();
    // Komputer di luar subnet router akan terputus begitu alamat pabrik dibuang.
    expect(setupGoalOf(settings({ prefix: 30 }))).toBeNull();
    expect(setupGoalOf(settings({ prefix: 25 }))?.address).toBe('192.168.88.2/25');
    expect(setupGoalOf(settings({ prefix: 25, computerIp: '192.168.88.200' }))).toBeNull();
    // Sesubnet dengan router, tetapi tidak dengan alamat pabrik.
    const far = settings({ ip: '192.168.88.130', prefix: 25, computerIp: '192.168.88.200' });
    far.routerDesired.addresses = [{ address: '192.168.88.130/25', bridge: 'BridgeAll' }];
    expect(setupGoalOf(far)?.factoryEligible).toBe(false);
    // Bridge di luar profil: portnya tak dapat dirapikan dialog mode.
    expect(setupGoalOf(settings({ bridge: 'Lain' }))).toBeNull();
  });

  test('hanya objek pabrik yang dibuang; drop lebih dulu; alamat pabrik terakhir', () => {
    expect(planSetup(goal, factory())).toEqual([
      { op: 'rename-bridge', id: '*1' },
      { op: 'add-address' },
      { op: 'remove', from: 'filters', id: '*5' },
      { op: 'remove', from: 'filters', id: '*4' },
      { op: 'remove', from: 'nats', id: '*8' },
      { op: 'remove', from: 'dhcpClients', id: '*A' },
      { op: 'remove', from: 'dhcpNetworks', id: '*B' },
      { op: 'remove', from: 'dhcpServers', id: '*C' },
      { op: 'remove', from: 'pools', id: '*E' },
      { op: 'remove', from: 'addresses', id: '*2' },
    ]);
  });

  test('setup yang terputus dilanjutkan; tinggal sandi = tanpa langkah', () => {
    const half = factory();
    half.bridges = [row('*1', { name: 'BridgeAll', comment: 'defconf' })];
    half.addresses = [
      row('*2', { address: '192.168.88.1/24', interface: 'BridgeAll' }),
      row('*G', { address: '192.168.88.2/24', interface: 'BridgeAll' }),
    ];
    half.filters = [];
    expect(planSetup(goal, half)?.[0]).toEqual({ op: 'remove', from: 'nats', id: '*8' });
    const empty = { filters: [], nats: [], dhcpClients: [], dhcpNetworks: [], dhcpServers: [] };
    expect(
      planSetup(goal, { ...half, ...empty, pools: [], addresses: half.addresses.slice(1) }),
    ).toEqual([]);
  });

  test('router yang bukan pabrik ditolak', () => {
    const extra = factory();
    extra.bridges.push(row('*Z', { name: 'BridgeKantor' }));
    expect(planSetup(goal, extra)).toBeNull();
    const own = factory();
    own.bridges = [row('*1', { name: 'bridge' })];
    expect(planSetup(goal, own)).toBeNull();
    const moved = factory();
    moved.addresses = [row('*2', { address: '192.168.1.1/24', interface: 'bridge' })];
    expect(planSetup(goal, moved)).toBeNull();
    expect(planSetup(goal, { ...factory(), bridges: [] })).toBeNull();
  });

  test('bundel di luar syarat pabrik tak pernah menyentuh alamat pabrik', () => {
    const ineligible = { ...goal, factoryEligible: false };
    const outside = { ...ineligible, ip: '10.0.0.2', address: '10.0.0.2/24' };
    expect(planSetup(outside, factory())).toBeNull();
    const atFactory = { ...ineligible, ip: '192.168.88.1', address: '192.168.88.1/24' };
    for (const target of [outside, atFactory]) {
      const done: SetupSnapshot = {
        bridges: [row('*1', { name: 'BridgeAll' })],
        addresses: [row('*2', { address: target.address, interface: 'BridgeAll' })],
        filters: [],
        nats: [],
        dhcpClients: [],
        dhcpNetworks: [],
        dhcpServers: [],
        pools: [],
      };
      expect(planSetup(target, done)).toEqual([]);
    }
  });

  test('device-mode: advanced atau nama lamanya', () => {
    expect(setupDeviceModeOf({ mode: 'advanced' })).toBe('ready');
    expect(setupDeviceModeOf({ mode: 'enterprise' })).toBe('ready');
    expect(setupDeviceModeOf({ mode: 'home' })).toBe('needs-advanced');
    expect(setupDeviceModeOf({})).toBe('unknown');
    expect(setupDeviceModeOf(null)).toBe('unknown');
    expect(fullDeviceModeName('7.16.2 (stable)')).toBe('enterprise');
    expect(fullDeviceModeName('7.17 (stable)')).toBe('advanced');
    expect(fullDeviceModeName('7.22.2 (stable)')).toBe('advanced');
  });
});
