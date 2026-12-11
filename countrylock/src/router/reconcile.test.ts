// Tes murni `diffRouter` (langkah 2, baca-selisih): tabel kasus per kategori `DiffItemKind`, per jenis objek.

import { describe, expect, test } from 'bun:test';
import { diffRouter } from './reconcile';
import type { RouterInventory } from './types';

const EMPTY_DESIRED = {
  routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
  nat: [],
  network: { computerIp: '10.0.0.5', prefixLength: 24 },
};
const EMPTY_ACTUAL: RouterInventory = {
  bridges: [],
  addresses: [],
  pools: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
};

describe('diffRouter: bridges', () => {
  test('missing (desired saja)', () => {
    const diff = diffRouter(
      {
        ...EMPTY_DESIRED,
        routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] },
      },
      EMPTY_ACTUAL,
    );
    expect(diff.bridges).toEqual([
      { kind: 'missing', key: 'bridge1', desired: { name: 'bridge1' }, actual: null },
    ]);
    expect(diff.clean).toBe(false);
  });

  test('extra-discard (actual saja, nama di DISCARD_NAMES)', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'BridgeMikrotik' }],
    });
    expect(diff.bridges).toEqual([
      {
        kind: 'extra-discard',
        key: 'BridgeMikrotik',
        desired: null,
        actual: { name: 'BridgeMikrotik' },
      },
    ]);
  });

  test('extra-unknown (actual saja, nama BUKAN di DISCARD_NAMES)', () => {
    const diff = diffRouter(EMPTY_DESIRED, { ...EMPTY_ACTUAL, bridges: [{ name: 'VLAN-lain' }] });
    expect(diff.bridges).toEqual([
      { kind: 'extra-unknown', key: 'VLAN-lain', desired: null, actual: { name: 'VLAN-lain' } },
    ]);
  });

  test('matches (sama di kedua sisi)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] },
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, bridges: [{ name: 'bridge1' }] });
    expect(diff.bridges).toEqual([
      {
        kind: 'matches',
        key: 'bridge1',
        desired: { name: 'bridge1' },
        actual: { name: 'bridge1' },
      },
    ]);
    expect(diff.clean).toBe(true);
  });
});

describe('diffRouter: addresses', () => {
  // `key` = `${address}@${bridge}` keyed langsung oleh gabungan nilai: dua entri dengan key sama otomatis
  // identik isinya, jadi `differs` secara alami TIDAK PERNAH terjadi untuk `addresses` -- tidak dites di sini.

  test('missing (desired saja)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
      },
    };
    const diff = diffRouter(desired, EMPTY_ACTUAL);
    expect(diff.addresses).toEqual([
      {
        kind: 'missing',
        key: '10.0.0.1/24@bridge1',
        desired: { address: '10.0.0.1/24', bridge: 'bridge1' },
        actual: null,
      },
    ]);
  });

  test('extra-unknown (actual saja; addresses tidak memakai daftar dibuang)', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      addresses: [{ address: '192.168.88.2/24', bridge: 'BridgeMikrotik' }],
    });
    expect(diff.addresses).toEqual([
      {
        kind: 'extra-unknown',
        key: '192.168.88.2/24@BridgeMikrotik',
        desired: null,
        actual: { address: '192.168.88.2/24', bridge: 'BridgeMikrotik' },
      },
    ]);
  });

  test('matches (sama di kedua sisi)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
      },
    };
    const diff = diffRouter(desired, {
      ...EMPTY_ACTUAL,
      addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
    });
    expect(diff.addresses).toEqual([
      {
        kind: 'matches',
        key: '10.0.0.1/24@bridge1',
        desired: { address: '10.0.0.1/24', bridge: 'bridge1' },
        actual: { address: '10.0.0.1/24', bridge: 'bridge1' },
      },
    ]);
  });
});

describe('diffRouter: dhcpNetworks', () => {
  test('missing (desired saja)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
      },
    };
    const diff = diffRouter(desired, EMPTY_ACTUAL);
    expect(diff.dhcpNetworks).toEqual([
      {
        kind: 'missing',
        key: '10.0.0.0/24',
        desired: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
        actual: null,
      },
    ]);
  });

  test('extra-unknown (actual saja; dhcpNetworks tidak memakai daftar dibuang)', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      dhcpNetworks: [{ network: '192.168.11.0/24', gateway: '192.168.11.1' }],
    });
    expect(diff.dhcpNetworks).toEqual([
      {
        kind: 'extra-unknown',
        key: '192.168.11.0/24',
        desired: null,
        actual: { network: '192.168.11.0/24', gateway: '192.168.11.1' },
      },
    ]);
  });

  test('matches (sama di kedua sisi)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
      },
    };
    const diff = diffRouter(desired, {
      ...EMPTY_ACTUAL,
      dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
    });
    expect(diff.dhcpNetworks).toEqual([
      {
        kind: 'matches',
        key: '10.0.0.0/24',
        desired: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
        actual: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
      },
    ]);
  });

  test('differs (key = network saja; gateway beda meski network sama)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
      },
    };
    const diff = diffRouter(desired, {
      ...EMPTY_ACTUAL,
      dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.254' }],
    });
    expect(diff.dhcpNetworks).toEqual([
      {
        kind: 'differs',
        key: '10.0.0.0/24',
        desired: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
        actual: { network: '10.0.0.0/24', gateway: '10.0.0.254' },
      },
    ]);
    expect(diff.clean).toBe(false);
  });
});

describe('diffRouter: dhcpServers', () => {
  test('differs karena poolRanges beda (actual pool ditemukan di pools[])', () => {
    const desired = {
      routerDesired: {
        bridges: [{ name: 'bridge1' }],
        addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
        dhcpServers: [
          { name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
        ],
        dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
      },
      nat: [],
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool-lama', ranges: '10.0.0.2-10.0.0.254' }], // beda dari hitungan desired (pengecualian computerIp)
      dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-lama', leaseTime: '1m' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.dhcpServers[0]?.kind).toBe('differs');
    expect(diff.dhcpServers[0]?.actual?.poolName).toBe('pool-lama'); // nama asli TERBAWA, bukan dibuang
  });

  test('pool actual "static-only" -> poolName null (tak ketemu di pools[])', () => {
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      dhcpServers: [
        { name: 'dhcp-mikrotik-only', bridge: 'bridge1', pool: 'static-only', leaseTime: '1m' },
      ],
    };
    const diff = diffRouter(EMPTY_DESIRED, actual);
    expect(diff.dhcpServers[0]?.actual?.poolName).toBeNull();
  });

  // Review Focus: desired.poolRanges null (bridge BELUM punya address yang cocok, draf belum lengkap) SEDANGKAN
  // actual punya rentang pool nyata -- harus tetap 'differs' (null !== string), bukan diam-diam dilewati/matches.
  test('desired poolRanges null (bridge tak punya address) vs actual punya rentang nyata -> differs', () => {
    const desired = {
      routerDesired: {
        bridges: [{ name: 'bridge1' }],
        addresses: [], // kosong -> dhcpServerPoolRanges tak menemukan address untuk bridge1 -> null
        dhcpServers: [
          { name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
        ],
        dhcpNetworks: [],
      },
      nat: [],
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool-nyata', ranges: '10.0.0.2-10.0.0.254' }],
      dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-nyata', leaseTime: '1m' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.dhcpServers[0]?.desired?.poolRanges).toBeNull();
    expect(diff.dhcpServers[0]?.kind).toBe('differs');
  });

  // Review Focus: poolLabel 'mikrotik-only' mengambil cabang BERBEDA dhcpServerPoolRanges (lockedAddress,
  // BUKAN computeIpPool) -- tanpa meneruskan `lockedAddress` apa adanya ke dhcpServerPoolRanges, cabang ini
  // akan selalu null walau lockedAddress terisi sah.
  test('poolLabel mikrotik-only -> poolRanges desired = lockedAddress apa adanya', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        dhcpServers: [
          {
            name: 'dhcp2',
            bridge: 'bridge1',
            poolLabel: 'mikrotik-only' as const,
            leaseTime: '5s',
            lockedAddress: '192.168.88.1',
          },
        ],
      },
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'mikrotik-pool', ranges: '192.168.88.1' }],
      dhcpServers: [{ name: 'dhcp2', bridge: 'bridge1', pool: 'mikrotik-pool', leaseTime: '5s' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.dhcpServers[0]?.desired?.poolRanges).toBe('192.168.88.1');
    expect(diff.dhcpServers[0]?.kind).toBe('matches');
  });

  test('missing (desired saja)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        dhcpServers: [
          { name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
        ],
      },
    };
    const diff = diffRouter(desired, EMPTY_ACTUAL);
    expect(diff.dhcpServers).toEqual([
      {
        kind: 'missing',
        key: 'dhcp1',
        desired: {
          name: 'dhcp1',
          bridge: 'bridge1',
          leaseTime: '1m',
          poolLabel: 'all',
          poolRanges: null,
          poolName: null,
        },
        actual: null,
      },
    ]);
  });

  test('extra-unknown (actual saja; DISCARD_NAMES hanya memuat nama bridge/pool, tak pernah dhcpServers)', () => {
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      dhcpServers: [{ name: 'dhcp-lain', bridge: 'bridge1', pool: 'static-only', leaseTime: '1m' }],
    };
    const diff = diffRouter(EMPTY_DESIRED, actual);
    expect(diff.dhcpServers[0]?.kind).toBe('extra-unknown');
  });

  test('matches: poolLabel kosmetik dan poolName actual-only TIDAK ikut dibandingkan', () => {
    const desired = {
      routerDesired: {
        bridges: [{ name: 'bridge1' }],
        addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
        dhcpServers: [
          { name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
        ],
        dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
      },
      nat: [],
      network: { computerIp: '192.168.99.5', prefixLength: 24 }, // di luar 10.0.0.0/24 -> tidak dikecualikan dari pool
    };
    const expectedRanges = '10.0.0.2-10.0.0.254';
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool-nyata', ranges: expectedRanges }],
      dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-nyata', leaseTime: '1m' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.dhcpServers[0]?.kind).toBe('matches');
    expect(diff.dhcpServers[0]?.desired?.poolLabel).toBe('all');
    expect(diff.dhcpServers[0]?.actual?.poolLabel).toBe('');
    expect(diff.dhcpServers[0]?.actual?.poolName).toBe('pool-nyata');
  });
});

describe('diffRouter: nat', () => {
  test('satu profil srcNat+dstNat berbagi dstAddress -> dua DiffItem terpisah (key beda kind)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
          dstNat: { dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' },
        },
      ],
    };
    const diff = diffRouter(desired, EMPTY_ACTUAL);
    expect(diff.nat).toHaveLength(2);
    expect(diff.nat.map((d) => d.key).sort()).toEqual([
      'dst-nat@192.168.88.50',
      'src-nat@192.168.88.50',
    ]);
  });

  test('actual.nat berisi entri src-nat/dst-nat apa adanya -> diperlakukan langsung, tanpa penyaringan ganda', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      nat: [{ kind: 'dst-nat', dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' }],
    });
    expect(diff.nat).toEqual([
      {
        kind: 'extra-unknown',
        key: 'dst-nat@192.168.88.50',
        desired: null,
        actual: { kind: 'dst-nat', dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' },
      },
    ]);
  });

  test('matches (srcNat sama di kedua sisi)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
          dstNat: null,
        },
      ],
    };
    const actualSrcNat: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.50',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.5',
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, nat: [actualSrcNat] });
    const item = diff.nat[0];
    // outInterface SAMA di kedua sisi (K6: outInterface WAJIB ikut dibandingkan untuk src-nat) -> tetap matches.
    expect(item?.kind).toBe('matches');
    expect(item?.key).toBe('src-nat@192.168.88.50');
    expect(item?.desired).toEqual({
      kind: 'src-nat',
      dstAddress: '192.168.88.50',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.5',
    });
    expect(item?.actual).toEqual(actualSrcNat);
  });

  // K6 (2026-12-11, ditemukan implementer saat menulis kode, dibawa ke pemilik produk sebelum task review):
  // outInterface WAJIB ikut dibandingkan untuk src-nat -- salah bridge keluar adalah salah konfigurasi nyata,
  // bukan kosmetik. Tanpa ini, src-nat dengan outInterface SALAH akan terlapor 'matches'.
  test('src-nat beda outInterface -> differs (outInterface IKUT dibandingkan)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
          dstNat: null,
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      nat: [
        {
          kind: 'src-nat',
          dstAddress: '192.168.88.50',
          outInterface: 'bridge2',
          toAddresses: '10.0.0.5',
        },
      ],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.nat[0]?.kind).toBe('differs');
  });

  test('dst-nat: outInterface tak ada di kedua sisi -> undefined === undefined, tanpa kode khusus', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [{ srcNat: null, dstNat: { dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' } }],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      nat: [{ kind: 'dst-nat', dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.nat[0]?.kind).toBe('matches');
    expect(diff.nat[0]?.desired?.outInterface).toBeUndefined();
    expect(diff.nat[0]?.actual?.outInterface).toBeUndefined();
  });
});

describe('diffRouter: orphanPools', () => {
  test('pool dirujuk dhcpServers TIDAK masuk orphanPools', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        dhcpServers: [
          { name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
        ],
      },
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool-dipakai', ranges: '10.0.0.2-10.0.0.254' }],
      dhcpServers: [{ name: 'dhcp1', bridge: 'bridge1', pool: 'pool-dipakai', leaseTime: '1m' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.orphanPools).toEqual([]);
  });

  test('pool1 (DISCARD_NAMES) tak dirujuk dhcpServers mana pun -> extra-discard', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool1', ranges: '192.168.88.3-192.168.88.254' }],
    });
    expect(diff.orphanPools).toEqual([
      {
        kind: 'extra-discard',
        key: 'pool1',
        desired: null,
        actual: { name: 'pool1', ranges: '192.168.88.3-192.168.88.254' },
      },
    ]);
    expect(diff.clean).toBe(false);
  });

  test('pool tak dirujuk dan BUKAN di DISCARD_NAMES -> extra-unknown', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool-asing', ranges: '10.0.0.2-10.0.0.254' }],
    });
    expect(diff.orphanPools).toEqual([
      {
        kind: 'extra-unknown',
        key: 'pool-asing',
        desired: null,
        actual: { name: 'pool-asing', ranges: '10.0.0.2-10.0.0.254' },
      },
    ]);
  });

  test('clean tetap false walau 5 bagian lain matches, karena orphanPools tak kosong', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] },
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'bridge1' }],
      pools: [{ name: 'pool1', ranges: '192.168.88.3-192.168.88.254' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.bridges).toEqual([
      {
        kind: 'matches',
        key: 'bridge1',
        desired: { name: 'bridge1' },
        actual: { name: 'bridge1' },
      },
    ]);
    expect(diff.orphanPools).toHaveLength(1);
    expect(diff.clean).toBe(false);
  });
});

describe('diffRouter: clean', () => {
  test('true bila semua bagian kosong (vacuous true)', () => {
    const diff = diffRouter(EMPTY_DESIRED, EMPTY_ACTUAL);
    expect(diff.clean).toBe(true);
  });

  test('false bila salah satu DiffItem bukan matches', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] },
    };
    const diff = diffRouter(desired, EMPTY_ACTUAL);
    expect(diff.clean).toBe(false);
  });
});
