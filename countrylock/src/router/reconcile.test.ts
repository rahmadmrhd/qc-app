// Tes murni `diffRouter` (langkah 2, baca-selisih; langkah 3 menambah `actualId`/perbaikan pencocokan NAT
// disabled -- K6/K7): tabel kasus per kategori `DiffItemKind`, per jenis objek.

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
      {
        kind: 'missing',
        key: 'bridge1',
        desired: { name: 'bridge1', disabled: false },
        actual: null,
      },
    ]);
    expect(diff.clean).toBe(false);
  });

  test('extra-discard (actual saja, nama di DISCARD_NAMES)', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'BridgeMikrotik', id: 'id-bridge-mikrotik', disabled: false }],
    });
    expect(diff.bridges).toEqual([
      {
        kind: 'extra-discard',
        key: 'BridgeMikrotik',
        desired: null,
        actual: { name: 'BridgeMikrotik', disabled: false },
        actualId: 'id-bridge-mikrotik',
      },
    ]);
  });

  test('extra-unknown (actual saja, nama BUKAN di DISCARD_NAMES)', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'VLAN-lain', id: 'id-vlan-lain', disabled: false }],
    });
    expect(diff.bridges).toEqual([
      {
        kind: 'extra-unknown',
        key: 'VLAN-lain',
        desired: null,
        actual: { name: 'VLAN-lain', disabled: false },
        actualId: 'id-vlan-lain',
      },
    ]);
  });

  test('matches (sama di kedua sisi)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] },
    };
    const diff = diffRouter(desired, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'bridge1', id: 'id-bridge1', disabled: false }],
    });
    expect(diff.bridges).toEqual([
      {
        kind: 'matches',
        key: 'bridge1',
        desired: { name: 'bridge1', disabled: false },
        actual: { name: 'bridge1', disabled: false },
        actualId: 'id-bridge1',
      },
    ]);
    expect(diff.clean).toBe(true);
  });

  // K6 (langkah 3, 2026-12-11): bridge yang DISABLED di router tapi sama di field lain kini `differs` (bukan
  // `matches`) -- `disabled` ikut dibandingkan sejak langkah 3, sama seperti NAT, supaya langkah terapkan dapat
  // mengaktifkannya kembali lewat PATCH.
  test('K6: disabled di router tapi field lain sama -> differs, bukan matches', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] },
    };
    const diff = diffRouter(desired, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'bridge1', id: 'id-bridge1-disabled', disabled: true }],
    });
    expect(diff.bridges).toEqual([
      {
        kind: 'differs',
        key: 'bridge1',
        desired: { name: 'bridge1', disabled: false },
        actual: { name: 'bridge1', disabled: true },
        actualId: 'id-bridge1-disabled',
      },
    ]);
    expect(diff.clean).toBe(false);
  });

  // Langkah 3: `.id` RouterOS tidak ikut nilai yang dibandingkan (`T` tetap `{name, disabled}`) -- hanya dibawa
  // lewat `DiffItem.actualId`, DI LUAR `desired`/`actual`. Kasus ini membuktikan `.id` sembarang (bahkan berbeda
  // dari nilai lain mana pun) tidak pernah membuat klasifikasi 'matches'/'differs' berubah.
  test('actualId does not affect matches/differs classification', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: { ...EMPTY_DESIRED.routerDesired, bridges: [{ name: 'bridge1' }] },
    };
    const diff = diffRouter(desired, {
      ...EMPTY_ACTUAL,
      bridges: [{ name: 'bridge1', id: 'id-changed', disabled: false }],
    });
    expect(diff.bridges[0]?.kind).toBe('matches');
    expect(diff.bridges[0]?.actual).toEqual({ name: 'bridge1', disabled: false });
    expect(diff.bridges[0]?.actual).not.toHaveProperty('id');
    expect(diff.bridges[0]?.actualId).toBe('id-changed');
  });
});

describe('diffRouter: addresses', () => {
  // `key` = `${address}@${bridge}` keyed langsung oleh gabungan `address`+`bridge`: dua entri dengan key sama
  // otomatis identik pada kedua field itu, jadi `differs` tak pernah terjadi lewat `address`/`bridge` sendiri.
  // Sejak langkah 3 (K6) `disabled` ikut dibandingkan DI LUAR key, jadi `differs` tetap mungkin lewat `disabled`
  // saja -- lihat tes K6 di bawah.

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
        desired: { address: '10.0.0.1/24', bridge: 'bridge1', disabled: false },
        actual: null,
      },
    ]);
  });

  test('extra-unknown (actual saja; addresses tidak memakai daftar dibuang)', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      addresses: [
        {
          address: '192.168.88.2/24',
          bridge: 'BridgeMikrotik',
          id: 'id-addr-mikrotik',
          disabled: false,
          dynamic: false,
        },
      ],
    });
    expect(diff.addresses).toEqual([
      {
        kind: 'extra-unknown',
        key: '192.168.88.2/24@BridgeMikrotik',
        desired: null,
        actual: { address: '192.168.88.2/24', bridge: 'BridgeMikrotik', disabled: false },
        actualId: 'id-addr-mikrotik',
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
      addresses: [
        {
          address: '10.0.0.1/24',
          bridge: 'bridge1',
          id: 'id-addr1',
          disabled: false,
          dynamic: false,
        },
      ],
    });
    expect(diff.addresses).toEqual([
      {
        kind: 'matches',
        key: '10.0.0.1/24@bridge1',
        desired: { address: '10.0.0.1/24', bridge: 'bridge1', disabled: false },
        actual: { address: '10.0.0.1/24', bridge: 'bridge1', disabled: false },
        actualId: 'id-addr1',
      },
    ]);
  });

  // K6 (langkah 3, 2026-12-11): sama seperti bridges -- address yang disabled di router tapi field lain sama
  // kini `differs`, bukan `matches`.
  test('K6: disabled di router tapi field lain sama -> differs, bukan matches', () => {
    const desired = {
      ...EMPTY_DESIRED,
      routerDesired: {
        ...EMPTY_DESIRED.routerDesired,
        addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
      },
    };
    const diff = diffRouter(desired, {
      ...EMPTY_ACTUAL,
      addresses: [
        {
          address: '10.0.0.1/24',
          bridge: 'bridge1',
          id: 'id-addr-disabled',
          disabled: true,
          dynamic: false,
        },
      ],
    });
    expect(diff.addresses).toEqual([
      {
        kind: 'differs',
        key: '10.0.0.1/24@bridge1',
        desired: { address: '10.0.0.1/24', bridge: 'bridge1', disabled: false },
        actual: { address: '10.0.0.1/24', bridge: 'bridge1', disabled: true },
        actualId: 'id-addr-disabled',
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
      dhcpNetworks: [{ network: '192.168.11.0/24', gateway: '192.168.11.1', id: 'id-net-lain' }],
    });
    expect(diff.dhcpNetworks).toEqual([
      {
        kind: 'extra-unknown',
        key: '192.168.11.0/24',
        desired: null,
        actual: { network: '192.168.11.0/24', gateway: '192.168.11.1' },
        actualId: 'id-net-lain',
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
      dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1', id: 'id-net1' }],
    });
    expect(diff.dhcpNetworks).toEqual([
      {
        kind: 'matches',
        key: '10.0.0.0/24',
        desired: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
        actual: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
        actualId: 'id-net1',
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
      dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.254', id: 'id-net2' }],
    });
    expect(diff.dhcpNetworks).toEqual([
      {
        kind: 'differs',
        key: '10.0.0.0/24',
        desired: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
        actual: { network: '10.0.0.0/24', gateway: '10.0.0.254' },
        actualId: 'id-net2',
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
      pools: [{ name: 'pool-lama', ranges: '10.0.0.2-10.0.0.254', id: 'id-pool-lama' }], // beda dari hitungan desired (pengecualian computerIp)
      dhcpServers: [
        { name: 'dhcp1', bridge: 'bridge1', pool: 'pool-lama', leaseTime: '1m', id: 'id-dhcp1' },
      ],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.dhcpServers[0]?.kind).toBe('differs');
    expect(diff.dhcpServers[0]?.actual?.poolName).toBe('pool-lama'); // nama asli TERBAWA, bukan dibuang
    expect(diff.dhcpServers[0]?.actualId).toBe('id-dhcp1');
  });

  test('pool actual "static-only" -> poolName null (tak ketemu di pools[])', () => {
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      dhcpServers: [
        {
          name: 'dhcp-mikrotik-only',
          bridge: 'bridge1',
          pool: 'static-only',
          leaseTime: '1m',
          id: 'id-dhcp-mikrotik-only',
        },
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
      pools: [{ name: 'pool-nyata', ranges: '10.0.0.2-10.0.0.254', id: 'id-pool-nyata-1' }],
      dhcpServers: [
        { name: 'dhcp1', bridge: 'bridge1', pool: 'pool-nyata', leaseTime: '1m', id: 'id-dhcp1b' },
      ],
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
      pools: [{ name: 'mikrotik-pool', ranges: '192.168.88.1', id: 'id-mikrotik-pool' }],
      dhcpServers: [
        {
          name: 'dhcp2',
          bridge: 'bridge1',
          pool: 'mikrotik-pool',
          leaseTime: '5s',
          id: 'id-dhcp2',
        },
      ],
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
      dhcpServers: [
        {
          name: 'dhcp-lain',
          bridge: 'bridge1',
          pool: 'static-only',
          leaseTime: '1m',
          id: 'id-dhcp-lain',
        },
      ],
    };
    const diff = diffRouter(EMPTY_DESIRED, actual);
    expect(diff.dhcpServers[0]?.kind).toBe('extra-unknown');
    expect(diff.dhcpServers[0]?.actualId).toBe('id-dhcp-lain');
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
      pools: [{ name: 'pool-nyata', ranges: expectedRanges, id: 'id-pool-nyata-2' }],
      dhcpServers: [
        { name: 'dhcp1', bridge: 'bridge1', pool: 'pool-nyata', leaseTime: '1m', id: 'id-dhcp1c' },
      ],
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
      nat: [
        {
          kind: 'dst-nat',
          dstAddress: '192.168.88.50',
          toAddresses: '192.168.1.20',
          disabled: false,
          id: 'id-nat-apa-adanya',
        },
      ],
    });
    expect(diff.nat).toEqual([
      {
        kind: 'extra-unknown',
        key: 'dst-nat@192.168.88.50',
        desired: null,
        actual: {
          kind: 'dst-nat',
          dstAddress: '192.168.88.50',
          toAddresses: '192.168.1.20',
          disabled: false,
        },
        actualId: 'id-nat-apa-adanya',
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
      disabled: false,
      id: 'id-nat-match',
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
      // Langkah 3 (K6): desired.disabled SELALU `false` (bukan `null`) -- jebakan `null !== false`, lihat
      // dokumentasi `NatDiffValue`.
      disabled: false,
    });
    // `actual` adalah proyeksi NatDiffValue TANPA `.id` (lihat dokumentasi `DiffItem`); `.id` dibawa terpisah
    // lewat `actualId`.
    const { id, ...actualSrcNatValue } = actualSrcNat;
    expect(item?.actual).toEqual(actualSrcNatValue);
    expect(item?.actual).not.toHaveProperty('id');
    expect(item?.actualId).toBe(id);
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
          disabled: false,
          id: 'id-nat-outif',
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
      nat: [
        {
          kind: 'dst-nat',
          dstAddress: '192.168.88.50',
          toAddresses: '192.168.1.20',
          disabled: false,
          id: 'id-nat-dst',
        },
      ],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.nat[0]?.kind).toBe('matches');
    expect(diff.nat[0]?.desired?.outInterface).toBeUndefined();
    expect(diff.nat[0]?.actual?.outInterface).toBeUndefined();
  });

  // K7(a) (2026-12-11, review akhir whole-branch): dua rule src-nat BERKUNCI SAMA, keduanya aktif. Kode lama
  // (Map berkunci) hanya membandingkan entri TERAKHIR dan membuang duplikat lainnya tanpa jejak sama sekali
  // (hasilnya cuma 1 DiffItem). Setelah perbaikan: entri PERTAMA (urutan array asli) jadi kandidat pencocokan,
  // entri kedua tetap terlapor sebagai `extra-unknown` sendiri -- tak ada yang hilang.
  test('K7(a): dua rule src-nat duplikat (kunci sama, keduanya aktif) -> satu matches + satu extra-unknown', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
          dstNat: null,
        },
      ],
    };
    const first: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.50',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.5',
      disabled: false,
      id: 'id-nat-first',
    };
    const second: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.50',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.6',
      disabled: false,
      id: 'id-nat-second',
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, nat: [first, second] });
    expect(diff.nat).toHaveLength(2);
    const matched = diff.nat.find((d) => d.kind === 'matches');
    const extra = diff.nat.find((d) => d.kind === 'extra-unknown');
    const { id: firstId, ...firstValue } = first;
    const { id: secondId, ...secondValue } = second;
    expect(matched?.actual).toEqual(firstValue);
    expect(matched?.actualId).toBe(firstId);
    expect(extra?.actual).toEqual(secondValue);
    expect(extra?.actualId).toBe(secondId);
    expect(diff.clean).toBe(false);
  });

  // K7(a): TIGA rule duplikat tanpa desired sama sekali -> tiap entri actual TETAP dilaporkan sendiri-sendiri
  // (tiga `extra-unknown` terpisah), bukan dilebur jadi satu lewat Map berkunci.
  test('K7(a): tiga rule duplikat tanpa desired -> tiga extra-unknown terpisah, bukan satu', () => {
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      nat: [
        {
          kind: 'src-nat',
          dstAddress: '192.168.88.50',
          outInterface: 'bridge1',
          toAddresses: '10.0.0.5',
          disabled: false,
          id: 'id-nat-dup1',
        },
        {
          kind: 'src-nat',
          dstAddress: '192.168.88.50',
          outInterface: 'bridge1',
          toAddresses: '10.0.0.6',
          disabled: false,
          id: 'id-nat-dup2',
        },
        {
          kind: 'src-nat',
          dstAddress: '192.168.88.50',
          outInterface: 'bridge1',
          toAddresses: '10.0.0.7',
          disabled: false,
          id: 'id-nat-dup3',
        },
      ],
    };
    const diff = diffRouter(EMPTY_DESIRED, actual);
    expect(diff.nat).toHaveLength(3);
    expect(diff.nat.every((d) => d.kind === 'extra-unknown')).toBe(true);
    expect(new Set(diff.nat.map((d) => d.actual?.toAddresses)).size).toBe(3);
    expect(new Set(diff.nat.map((d) => d.actualId)).size).toBe(3);
  });

  // K7(b) (2026-12-11): rule DISABLED tak pernah dibaca/dibandingkan sebelumnya, jadi rule yang dimatikan bisa
  // terlapor seolah aktif ("matches") padahal tak berpengaruh ke trafik. Kasus ini membuktikan pemilihan kandidat
  // adalah "entri PERTAMA yang disabled===false", bukan sekadar "entri pertama": entri disabled datang lebih
  // dulu di array, entri aktif datang kedua -- yang aktif harus tetap dicocokkan, yang disabled tetap terlapor.
  test('K7(b): entri disabled lebih dulu di array, entri aktif kedua -> yang aktif dicocokkan', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
          dstNat: null,
        },
      ],
    };
    const disabledFirst: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.50',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.5',
      disabled: true,
      id: 'id-nat-disabled-first',
    };
    const activeSecond: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.50',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.5',
      disabled: false,
      id: 'id-nat-active-second',
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, nat: [disabledFirst, activeSecond] });
    expect(diff.nat).toHaveLength(2);
    const matched = diff.nat.find((d) => d.kind === 'matches');
    const extra = diff.nat.find((d) => d.kind === 'extra-unknown');
    expect(matched?.actual?.disabled).toBe(false);
    expect(matched?.actualId).toBe('id-nat-active-second');
    expect(extra?.actual?.disabled).toBe(true);
    expect(extra?.actualId).toBe('id-nat-disabled-first');
  });

  // (previously named "K7(b): hanya rule disabled untuk kunci desired -> missing, rule disabled tetap
  // extra-unknown" -- renamed/rewritten for the K6 behavior change below)
  // K6 (langkah 3, 2026-12-11): PERILAKU BERUBAH dari K7(b) sebelum langkah 3 -- rule disabled kini DIPILIH
  // sebagai kandidat pencocokan (tahap 2), bukan diabaikan sepenuhnya. Kunci desired dengan HANYA rule disabled
  // kini menjadi SATU DiffItem `differs` (actual.disabled: true, index dikonsumsi), bukan dua item terpisah
  // ('missing' + 'extra-unknown') seperti perilaku K7(b) semula.
  test('K6: hanya rule disabled untuk kunci desired -> dipilih sebagai kandidat, kind differs', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
          dstNat: null,
        },
      ],
    };
    const onlyDisabled: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.50',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.5',
      disabled: true,
      id: 'id-nat-only-disabled',
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, nat: [onlyDisabled] });
    expect(diff.nat).toHaveLength(1);
    const item = diff.nat[0];
    expect(item?.kind).toBe('differs');
    expect(item?.desired).not.toBeNull();
    expect(item?.actual).not.toBeNull();
    expect(item?.actual?.disabled).toBe(true);
    expect(item?.actualId).toBe('id-nat-only-disabled');
    expect(diff.clean).toBe(false);
  });

  // Step 6 (brief langkah 3): kasus regresi NAT eksplisit untuk K6, nama persis seperti diminta task brief.
  test('NAT key with only a disabled candidate yields differs, not missing', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: {
            dstAddress: '192.168.88.70',
            outInterface: 'bridge1',
            toAddresses: '10.0.0.20',
          },
          dstNat: null,
        },
      ],
    };
    const disabledOnly: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.70',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.20',
      disabled: true,
      id: 'id-nat-step6-disabled',
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, nat: [disabledOnly] });
    expect(diff.nat).toHaveLength(1);
    const item = diff.nat[0];
    expect(item?.kind).toBe('differs');
    expect(item?.actual?.disabled).toBe(true);
    expect(item?.actualId).toBe('id-nat-step6-disabled');
    // Entri ini TIDAK boleh juga muncul sebagai extra-unknown/extra-discard terpisah untuk kunci yang sama.
    expect(diff.nat.filter((d) => d.key === item?.key)).toHaveLength(1);
  });

  test('NAT key with an enabled match stays matches (regression)', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: {
            dstAddress: '192.168.88.71',
            outInterface: 'bridge1',
            toAddresses: '10.0.0.21',
          },
          dstNat: null,
        },
      ],
    };
    const enabled: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.71',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.21',
      disabled: false,
      id: 'id-nat-step6-enabled',
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, nat: [enabled] });
    expect(diff.nat).toHaveLength(1);
    expect(diff.nat[0]?.kind).toBe('matches');
    expect(diff.nat[0]?.actual?.disabled).toBe(false);
  });

  test('desired NAT disabled is always false, never null, in comparisons', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: {
            dstAddress: '192.168.88.72',
            outInterface: 'bridge1',
            toAddresses: '10.0.0.22',
          },
          dstNat: null,
        },
      ],
    };
    const enabled: RouterInventory['nat'][number] = {
      kind: 'src-nat',
      dstAddress: '192.168.88.72',
      outInterface: 'bridge1',
      toAddresses: '10.0.0.22',
      disabled: false,
      id: 'id-nat-step6-null-trap',
    };
    const diff = diffRouter(desired, { ...EMPTY_ACTUAL, nat: [enabled] });
    // Jebakan null !== false: bila desired.disabled diproduksi sebagai `null`, perbandingan `disabled` di
    // `diffNat` akan membuat kandidat enabled ini ikut `differs` secara keliru (null !== false).
    expect(diff.nat[0]?.desired?.disabled).toBe(false);
    expect(diff.nat[0]?.kind).toBe('matches');
  });

  // Perilaku lama yang TIDAK BOLEH berubah: kunci desired tanpa entri actual sama sekali tetap `missing`, dan
  // entri actual yang kuncinya tak dirujuk desired mana pun tetap `extra-unknown` biasa.
  test('tanpa duplikat/disabled: desired tanpa actual tetap missing, actual tanpa desired tetap extra-unknown', () => {
    const desired = {
      ...EMPTY_DESIRED,
      nat: [
        {
          srcNat: { dstAddress: '192.168.88.60', outInterface: 'bridge1', toAddresses: '10.0.0.9' },
          dstNat: null,
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      nat: [
        {
          kind: 'src-nat',
          dstAddress: '192.168.88.61',
          outInterface: 'bridge1',
          toAddresses: '10.0.0.10',
          disabled: false,
          id: 'id-nat-unrelated',
        },
      ],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.nat).toHaveLength(2);
    expect(diff.nat.find((d) => d.desired !== null)?.kind).toBe('missing');
    expect(diff.nat.find((d) => d.actual !== null)?.kind).toBe('extra-unknown');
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
      pools: [{ name: 'pool-dipakai', ranges: '10.0.0.2-10.0.0.254', id: 'id-pool-dipakai' }],
      dhcpServers: [
        {
          name: 'dhcp1',
          bridge: 'bridge1',
          pool: 'pool-dipakai',
          leaseTime: '1m',
          id: 'id-dhcp-pakai',
        },
      ],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.orphanPools).toEqual([]);
  });

  test('pool1 (DISCARD_NAMES) tak dirujuk dhcpServers mana pun -> extra-discard', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool1', ranges: '192.168.88.3-192.168.88.254', id: 'id-pool1' }],
    });
    expect(diff.orphanPools).toEqual([
      {
        kind: 'extra-discard',
        key: 'pool1',
        desired: null,
        actual: { name: 'pool1', ranges: '192.168.88.3-192.168.88.254' },
        actualId: 'id-pool1',
      },
    ]);
    expect(diff.orphanPools[0]?.actual).not.toHaveProperty('id');
    expect(diff.clean).toBe(false);
  });

  test('pool tak dirujuk dan BUKAN di DISCARD_NAMES -> extra-unknown', () => {
    const diff = diffRouter(EMPTY_DESIRED, {
      ...EMPTY_ACTUAL,
      pools: [{ name: 'pool-asing', ranges: '10.0.0.2-10.0.0.254', id: 'id-pool-asing' }],
    });
    expect(diff.orphanPools).toEqual([
      {
        kind: 'extra-unknown',
        key: 'pool-asing',
        desired: null,
        actual: { name: 'pool-asing', ranges: '10.0.0.2-10.0.0.254' },
        actualId: 'id-pool-asing',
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
      bridges: [{ name: 'bridge1', id: 'id-bridge1-clean', disabled: false }],
      pools: [{ name: 'pool1', ranges: '192.168.88.3-192.168.88.254', id: 'id-pool1-clean' }],
    };
    const diff = diffRouter(desired, actual);
    expect(diff.bridges).toEqual([
      {
        kind: 'matches',
        key: 'bridge1',
        desired: { name: 'bridge1', disabled: false },
        actual: { name: 'bridge1', disabled: false },
        actualId: 'id-bridge1-clean',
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
