import { describe, expect, test } from 'bun:test';
import type { ClMode, ClProfile, ClSettings } from '../../../shared/countrylock-bundle';
import {
  type DhcpServerEntry,
  type ModeGoal,
  type ModeSnapshot,
  modeGoalOf,
  modeMismatches,
  planMode,
} from './mode-plan';

const mode = (interfaceBridge: string): ClMode => ({
  ip: '',
  ipServer: '',
  connectVia: 'Target',
  interfaceBridge,
});
const profile = (brandId: string, driver: ClProfile['driver'], single: string): ClProfile =>
  ({
    brandId,
    driver,
    modes: { single: mode(single), multi: mode('BridgeAll') },
  }) as ClProfile;
const settings = {
  profiles: [profile('mik', 'mikrotik', 'BridgeAll'), profile('ubnt', 'ubiquiti', 'UBNTSingle')],
  routerDesired: {
    bridges: [],
    addresses: [],
    dhcpNetworks: [],
    dhcpServers: [
      { name: 'All', bridge: 'BridgeAll', poolLabel: 'all', leaseTime: '1m' },
      {
        name: 'MikrotikOnly',
        bridge: 'BridgeAll',
        poolLabel: 'mikrotik-only',
        leaseTime: '5s',
        lockedAddress: '192.168.88.1',
      },
    ],
  },
} as Pick<ClSettings, 'profiles' | 'routerDesired'>;

const goalOf = (brandId: string, m: 'single' | 'multi') =>
  modeGoalOf(settings, brandId, m) as ModeGoal;
const port = (name: string, bridge: string) => ({ id: `*${name.at(-1)}`, interface: name, bridge });
const dhcp = (all: boolean, only: boolean): DhcpServerEntry[] => [
  { id: '*A', name: 'All', bridge: 'BridgeAll', disabled: !all },
  { id: '*B', name: 'MikrotikOnly', bridge: 'BridgeAll', disabled: !only },
];
const snap = (ports: ModeSnapshot['ports'], servers = dhcp(false, true)): ModeSnapshot => ({
  ports: [port('ether5', 'BridgeAll'), ...ports],
  dhcp: servers,
  computerPort: 'ether5',
});

describe('modeGoalOf', () => {
  test('DHCP yang dituntut mengikuti mode dan driver', () => {
    expect(goalOf('mik', 'single').dhcp).toBe('MikrotikOnly');
    expect(goalOf('mik', 'multi').dhcp).toBe('All');
    expect(goalOf('ubnt', 'multi').dhcp).toBe('All');
    expect(goalOf('ubnt', 'single')).toMatchObject({ bridge: 'UBNTSingle', dhcp: null });
    expect(modeGoalOf(settings, 'tak-ada', 'single')).toBeNull();
  });
});

describe('modeMismatches', () => {
  test('cocok, tanpa port, banyak port, dan DHCP salah', () => {
    const single = goalOf('mik', 'single');
    expect(modeMismatches(single, snap([port('ether1', 'BridgeAll')]))).toEqual([]);
    expect(modeMismatches(single, snap([]))).toEqual(['no-port']);
    expect(
      modeMismatches(
        single,
        snap([port('ether1', 'BridgeAll'), port('ether2', 'BridgeAll')], dhcp(true, false)),
      ),
    ).toEqual(['many-ports', 'dhcp']);
  });

  test('Multi menuntut semua port yang bisa dipakai', () => {
    const multi = goalOf('ubnt', 'multi');
    const usable = ['ether1', 'ether2'];
    const one = snap([port('ether1', 'BridgeAll')], dhcp(true, false));
    expect(modeMismatches(multi, one, usable)).toContain('missing-ports');
    expect(modeMismatches(multi, snap([], []), usable)).toEqual(['no-port']);
    const both = snap([port('ether1', 'BridgeAll'), port('ether2', 'BridgeAll')], []);
    expect(modeMismatches(multi, both, usable)).toEqual([]);
    expect(modeMismatches(goalOf('mik', 'single'), one, usable)).not.toContain('missing-ports');
  });

  test('DHCP Server yang belum ada di router tidak dituntut (urusan sinkron)', () => {
    const state = snap([port('ether1', 'BridgeAll')], []);
    expect(modeMismatches(goalOf('mik', 'single'), state)).toEqual([]);
  });
});

describe('planMode', () => {
  test('Ubiquiti Tunggal ke Multi: tambah port bebas, pindahkan port, ganti DHCP (matikan dulu)', () => {
    expect(
      planMode(goalOf('ubnt', 'multi'), snap([port('ether1', 'UBNTSingle')]), ['ether1', 'ether2']),
    ).toEqual([
      { op: 'move-port', interface: 'ether1', id: '*1', from: 'UBNTSingle', bridge: 'BridgeAll' },
      { op: 'add-port', interface: 'ether2', bridge: 'BridgeAll' },
      { op: 'dhcp', id: '*B', name: 'MikrotikOnly', disabled: true },
      { op: 'dhcp', id: '*A', name: 'All', disabled: false },
      { op: 'clear-arp' },
    ]);
  });

  test('Multi ke Ubiquiti Tunggal: port lain dilepas dari semua bridge bundel, DHCP dibiarkan', () => {
    const state = snap(
      [port('ether1', 'BridgeAll'), port('ether2', 'BridgeAll'), port('ether3', 'Lain')],
      dhcp(true, false),
    );
    expect(planMode(goalOf('ubnt', 'single'), state, ['ether1'])).toEqual([
      { op: 'move-port', interface: 'ether1', id: '*1', from: 'BridgeAll', bridge: 'UBNTSingle' },
      { op: 'remove-port', interface: 'ether2', id: '*2', bridge: 'BridgeAll' },
      { op: 'clear-arp' },
    ]);
  });

  test('sudah sesuai = tanpa langkah', () => {
    expect(
      planMode(goalOf('mik', 'single'), snap([port('ether1', 'BridgeAll')]), ['ether1']),
    ).toEqual([]);
  });

  test('port di bridge lain boleh dipilih dan dipindah', () => {
    const state = snap([port('ether3', 'Lain')]);
    expect(planMode(goalOf('mik', 'single'), state, ['ether3'])).toContainEqual(
      expect.objectContaining({ op: 'move-port', interface: 'ether3', from: 'Lain' }),
    );
  });

  test('pilihan port tidak sah ditolak', () => {
    const goal = goalOf('mik', 'single');
    const state = snap([port('ether3', 'Lain')]);
    for (const ports of [[], ['ether5'], ['ether1', 'ether2']]) {
      expect(planMode(goal, state, ports)).toBeNull();
    }
  });
});
