// Tes murni `buildApplyPlan` (langkah 3, terapkan): pemetaan kind->op (K5), penjaga entri dynamic (K5a) dan
// koneksi sendiri (K5c), reaktivasi NAT disabled (K6), sub-operasi pool pada langkah dhcpServer (K4), dan urutan
// tetap tambah/hapus (G2).

import { describe, expect, test } from 'bun:test';
import { RouterSyncPlanSchema } from '../bridge-contract';
import { buildApplyPlan } from './apply-plan';
import type { DhcpServerDiffFields, RouterDiff } from './reconcile';
import { diffRouter } from './reconcile';
import type { RouterInventory } from './types';

const EMPTY_DIFF: RouterDiff = {
  bridges: [],
  addresses: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
  orphanPools: [],
  clean: true,
};

const EMPTY_ACTUAL: RouterInventory = {
  bridges: [],
  addresses: [],
  pools: [],
  dhcpServers: [],
  dhcpNetworks: [],
  nat: [],
};

const CONNECTED_HOST = '192.168.88.1';

describe('buildApplyPlan: pemetaan kind->op dasar (K5)', () => {
  test('missing/differs/extra-discard/extra-unknown -> add/update/remove seragam; matches tak pernah masuk', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      bridges: [
        {
          kind: 'missing',
          key: 'bridgeMissing',
          desired: { name: 'bridgeMissing', disabled: false },
          actual: null,
        },
        {
          kind: 'extra-unknown',
          key: 'bridgeExtra',
          desired: null,
          actual: { name: 'bridgeExtra', disabled: false },
          actualId: 'id-bridge-extra',
        },
        {
          kind: 'extra-discard',
          key: 'bridgeDiscard',
          desired: null,
          actual: { name: 'bridgeDiscard', disabled: false },
          actualId: 'id-bridge-discard',
        },
        {
          kind: 'matches',
          key: 'bridgeMatch',
          desired: { name: 'bridgeMatch', disabled: false },
          actual: { name: 'bridgeMatch', disabled: false },
          actualId: 'id-bridge-match',
        },
      ],
      dhcpNetworks: [
        {
          kind: 'differs',
          key: '10.0.0.0/24',
          desired: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
          actual: { network: '10.0.0.0/24', gateway: '10.0.0.254' },
          actualId: 'id-network',
        },
      ],
      orphanPools: [
        {
          kind: 'extra-unknown',
          key: 'pool1',
          desired: null,
          actual: { name: 'pool1', ranges: '10.0.0.10-10.0.0.20' },
          actualId: 'id-pool1',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    const ops = result.steps.map((step) => `${step.type}:${step.op}:${step.key}`);
    expect(ops).toContain('bridge:add:bridgeMissing');
    expect(ops).toContain('bridge:remove:bridgeExtra');
    expect(ops).toContain('bridge:remove:bridgeDiscard');
    expect(ops.some((entry) => entry.includes('bridgeMatch'))).toBe(false);
    expect(ops).toContain('dhcpNetwork:update:10.0.0.0/24');
    expect(ops).toContain('pool:remove:pool1');
    expect(result.steps).toHaveLength(5);
    expect(result.blockedBySelfConnection).toEqual([]);
  });

  test('add step: payload mapping penuh ke nama field RouterOS (address -> interface, disabled -> string)', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      addresses: [
        {
          kind: 'missing',
          key: '10.0.0.5/24@BridgeAll',
          desired: { address: '10.0.0.5/24', bridge: 'BridgeAll', disabled: false },
          actual: null,
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'add',
        type: 'address',
        key: '10.0.0.5/24@BridgeAll',
        payload: { address: '10.0.0.5/24', interface: 'BridgeAll', disabled: 'false' },
      },
    ]);
  });

  test('update step: payload hanya field yang beda (mapped), expectedActual mapping penuh', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpNetworks: [
        {
          kind: 'differs',
          key: '10.0.0.0/24',
          desired: { network: '10.0.0.0/24', gateway: '10.0.0.1' },
          actual: { network: '10.0.0.0/24', gateway: '10.0.0.254' },
          actualId: 'id-network',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'update',
        type: 'dhcpNetwork',
        key: '10.0.0.0/24',
        actualId: 'id-network',
        payload: { gateway: '10.0.0.1' },
        expectedActual: { address: '10.0.0.0/24', gateway: '10.0.0.254' },
      },
    ]);
  });

  test('remove step: payload kosong, expectedActual mapping penuh (nat ber-out-interface)', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      nat: [
        {
          kind: 'extra-unknown',
          key: 'src-nat@192.168.1.20',
          desired: null,
          actual: {
            kind: 'src-nat',
            dstAddress: '192.168.1.20',
            outInterface: 'BridgeAll',
            toAddresses: '192.168.1.20',
            disabled: false,
          },
          actualId: 'id-nat-extra',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'remove',
        type: 'nat',
        key: 'src-nat@192.168.1.20',
        actualId: 'id-nat-extra',
        payload: {},
        expectedActual: {
          chain: 'srcnat',
          'dst-address': '192.168.1.20',
          'out-interface': 'BridgeAll',
          'to-addresses': '192.168.1.20',
          disabled: 'false',
        },
      },
    ]);
  });
});

describe('buildApplyPlan: entri dynamic tak pernah di-remove (K5a)', () => {
  test('address dynamic:true tak pernah menjadi langkah remove, walau kind-nya extra-discard', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      addresses: [
        {
          kind: 'extra-discard',
          key: '192.168.88.2/24@BridgeMikrotik',
          desired: null,
          actual: { address: '192.168.88.2/24', bridge: 'BridgeMikrotik', disabled: false },
          actualId: 'id-addr-dynamic',
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      addresses: [
        {
          id: 'id-addr-dynamic',
          address: '192.168.88.2/24',
          bridge: 'BridgeMikrotik',
          disabled: false,
          dynamic: true,
        },
      ],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps).toEqual([]);
    expect(result.blockedBySelfConnection).toEqual([]);
  });

  test('address dynamic:false (serupa) tetap masuk rencana remove', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      addresses: [
        {
          kind: 'extra-discard',
          key: '192.168.88.3/24@BridgeMikrotik',
          desired: null,
          actual: { address: '192.168.88.3/24', bridge: 'BridgeMikrotik', disabled: false },
          actualId: 'id-addr-static',
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      addresses: [
        {
          id: 'id-addr-static',
          address: '192.168.88.3/24',
          bridge: 'BridgeMikrotik',
          disabled: false,
          dynamic: false,
        },
      ],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]?.op).toBe('remove');
  });
});

describe('buildApplyPlan: penjaga koneksi sendiri (K5c)', () => {
  test('remove address yang host-nya = connectedHost dikeluarkan dan dilaporkan blocked', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      addresses: [
        {
          kind: 'extra-unknown',
          key: `${CONNECTED_HOST}/24@BridgeAll`,
          desired: null,
          actual: { address: `${CONNECTED_HOST}/24`, bridge: 'BridgeAll', disabled: false },
          actualId: 'id-addr-self',
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      addresses: [
        {
          id: 'id-addr-self',
          address: `${CONNECTED_HOST}/24`,
          bridge: 'BridgeAll',
          disabled: false,
          dynamic: false,
        },
      ],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps).toEqual([]);
    expect(result.blockedBySelfConnection).toEqual([
      { type: 'address', key: `${CONNECTED_HOST}/24@BridgeAll` },
    ]);
  });

  test('bridge yang menampung alamat terblokir juga diblokir, walau bridge itu sendiri bukan connectedHost', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      addresses: [
        {
          kind: 'extra-unknown',
          key: `${CONNECTED_HOST}/24@BridgeAll`,
          desired: null,
          actual: { address: `${CONNECTED_HOST}/24`, bridge: 'BridgeAll', disabled: false },
          actualId: 'id-addr-self',
        },
      ],
      bridges: [
        {
          kind: 'extra-unknown',
          key: 'BridgeAll',
          desired: null,
          actual: { name: 'BridgeAll', disabled: false },
          actualId: 'id-bridge-all',
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      addresses: [
        {
          id: 'id-addr-self',
          address: `${CONNECTED_HOST}/24`,
          bridge: 'BridgeAll',
          disabled: false,
          dynamic: false,
        },
      ],
      bridges: [{ id: 'id-bridge-all', name: 'BridgeAll', disabled: false }],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps).toEqual([]);
    expect(result.blockedBySelfConnection).toEqual([
      { type: 'address', key: `${CONNECTED_HOST}/24@BridgeAll` },
      { type: 'bridge', key: 'BridgeAll' },
    ]);
  });

  test('bridge yang menampung alamat connectedHost dinamis juga diblokir, walau alamatnya sendiri tak masuk daftar blocked', () => {
    // Kasus BridgeNet (K5a): alamat dinamis milik DHCP client bridge yang dibuang TETAP kebetulan alamat koneksi
    // aplikasi -- alamatnya sendiri diam-diam dilewati (dynamic, tak masuk steps/blocked apa pun), tapi bridge-nya
    // WAJIB tetap diblokir supaya bridge itu tak terhapus di tengah koneksi aktif.
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      addresses: [
        {
          kind: 'extra-unknown',
          key: `${CONNECTED_HOST}/24@BridgeNet`,
          desired: null,
          actual: { address: `${CONNECTED_HOST}/24`, bridge: 'BridgeNet', disabled: false },
          actualId: 'id-addr-dynamic-self',
        },
      ],
      bridges: [
        {
          kind: 'extra-discard',
          key: 'BridgeNet',
          desired: null,
          actual: { name: 'BridgeNet', disabled: false },
          actualId: 'id-bridge-net',
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      addresses: [
        {
          id: 'id-addr-dynamic-self',
          address: `${CONNECTED_HOST}/24`,
          bridge: 'BridgeNet',
          disabled: false,
          dynamic: true,
        },
      ],
      bridges: [{ id: 'id-bridge-net', name: 'BridgeNet', disabled: false }],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps).toEqual([]);
    expect(result.blockedBySelfConnection).toEqual([{ type: 'bridge', key: 'BridgeNet' }]);
  });

  test('bridge yang tak menampung alamat terblokir tetap diproses normal', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      bridges: [
        {
          kind: 'extra-unknown',
          key: 'BridgeLain',
          desired: null,
          actual: { name: 'BridgeLain', disabled: false },
          actualId: 'id-bridge-lain',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'remove',
        type: 'bridge',
        key: 'BridgeLain',
        actualId: 'id-bridge-lain',
        payload: {},
        expectedActual: { name: 'BridgeLain', disabled: 'false' },
      },
    ]);
    expect(result.blockedBySelfConnection).toEqual([]);
  });

  // K6 (perbaikan putaran ini): sejak `disabled` ikut dibandingkan `reconcile.ts`, bridge disabled-tapi-cocok
  // menjadi `differs`, dan di sini harus menghasilkan satu update step yang MENGAKTIFKAN (payload hanya
  // `disabled: 'false'`, karena field lain sama) -- bukan hapus+tambah.
  test('bridge differs karena disabled saja -> update step dengan disabled: "false" (reaktivasi, K6)', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      bridges: [
        {
          kind: 'differs',
          key: 'bridge1',
          desired: { name: 'bridge1', disabled: false },
          actual: { name: 'bridge1', disabled: true },
          actualId: 'id-bridge1-disabled',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'update',
        type: 'bridge',
        key: 'bridge1',
        actualId: 'id-bridge1-disabled',
        payload: { disabled: 'false' },
        expectedActual: { name: 'bridge1', disabled: 'true' },
      },
    ]);
  });

  // Sama seperti bridge, untuk address.
  test('address differs karena disabled saja -> update step dengan disabled: "false" (reaktivasi, K6)', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      addresses: [
        {
          kind: 'differs',
          key: '10.0.0.1/24@bridge1',
          desired: { address: '10.0.0.1/24', bridge: 'bridge1', disabled: false },
          actual: { address: '10.0.0.1/24', bridge: 'bridge1', disabled: true },
          actualId: 'id-addr1-disabled',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'update',
        type: 'address',
        key: '10.0.0.1/24@bridge1',
        actualId: 'id-addr1-disabled',
        payload: { disabled: 'false' },
        expectedActual: { address: '10.0.0.1/24', interface: 'bridge1', disabled: 'true' },
      },
    ]);
  });
});

describe('buildApplyPlan: reaktivasi NAT disabled (K6)', () => {
  test('differs NAT dengan actual.disabled true -> satu update step, disabled:false + field lain yang beda', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      nat: [
        {
          kind: 'differs',
          key: 'src-nat@192.168.1.20',
          desired: {
            kind: 'src-nat',
            dstAddress: '192.168.1.20',
            outInterface: 'BridgeAll',
            toAddresses: '192.168.1.20',
            disabled: false,
          },
          actual: {
            kind: 'src-nat',
            dstAddress: '192.168.1.20',
            outInterface: 'BridgeAll',
            toAddresses: '192.168.1.99',
            disabled: true,
          },
          actualId: 'id-nat-1',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'update',
        type: 'nat',
        key: 'src-nat@192.168.1.20',
        actualId: 'id-nat-1',
        payload: {
          disabled: 'false',
          'to-addresses': '192.168.1.20',
          chain: 'srcnat',
          action: 'src-nat',
        },
        expectedActual: {
          chain: 'srcnat',
          'dst-address': '192.168.1.20',
          'out-interface': 'BridgeAll',
          'to-addresses': '192.168.1.99',
          disabled: 'true',
        },
      },
    ]);
  });

  test('matches NAT aktif normal tak masuk rencana sama sekali', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      nat: [
        {
          kind: 'matches',
          key: 'dst-nat@192.168.1.20',
          desired: {
            kind: 'dst-nat',
            dstAddress: '192.168.1.20',
            toAddresses: '192.168.1.20',
            disabled: false,
          },
          actual: {
            kind: 'dst-nat',
            dstAddress: '192.168.1.20',
            toAddresses: '192.168.1.20',
            disabled: false,
          },
          actualId: 'id-nat-2',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([]);
  });
});

// Perbaikan putaran ini: `chain` RouterOS literal TANPA strip ('srcnat'/'dstnat'), BUKAN `kind` apa adanya
// ('src-nat'/'dst-nat'); `action` (hyphenated, SAMA dengan `kind`) WAJIB ikut payload `add`/`update` (`mapNat`
// tak pernah membacanya, jadi tak ada di `expectedActual` sama sekali).
describe('buildApplyPlan: field chain/action NAT di payload REST', () => {
  test('add src-nat -> chain "srcnat" (bukan "src-nat"), action "src-nat"', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      nat: [
        {
          kind: 'missing',
          key: 'src-nat@192.168.1.30',
          desired: {
            kind: 'src-nat',
            dstAddress: '192.168.1.30',
            outInterface: 'BridgeAll',
            toAddresses: '192.168.1.30',
            disabled: false,
          },
          actual: null,
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'add',
        type: 'nat',
        key: 'src-nat@192.168.1.30',
        payload: {
          chain: 'srcnat',
          action: 'src-nat',
          'dst-address': '192.168.1.30',
          'out-interface': 'BridgeAll',
          'to-addresses': '192.168.1.30',
          disabled: 'false',
        },
      },
    ]);
  });

  test('add dst-nat -> chain "dstnat" (bukan "dst-nat"), action "dst-nat", tanpa out-interface', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      nat: [
        {
          kind: 'missing',
          key: 'dst-nat@192.168.1.31',
          desired: {
            kind: 'dst-nat',
            dstAddress: '192.168.1.31',
            toAddresses: '192.168.1.31',
            disabled: false,
          },
          actual: null,
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'add',
        type: 'nat',
        key: 'dst-nat@192.168.1.31',
        payload: {
          chain: 'dstnat',
          action: 'dst-nat',
          'dst-address': '192.168.1.31',
          'to-addresses': '192.168.1.31',
          disabled: 'false',
        },
      },
    ]);
  });

  test('remove nat -> payload tetap kosong (tanpa chain/action), expectedActual pakai chain literal "dstnat"', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      nat: [
        {
          kind: 'extra-unknown',
          key: 'dst-nat@192.168.1.32',
          desired: null,
          actual: {
            kind: 'dst-nat',
            dstAddress: '192.168.1.32',
            toAddresses: '192.168.1.32',
            disabled: false,
          },
          actualId: 'id-nat-remove-chain',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toEqual([
      {
        op: 'remove',
        type: 'nat',
        key: 'dst-nat@192.168.1.32',
        actualId: 'id-nat-remove-chain',
        payload: {},
        expectedActual: {
          chain: 'dstnat',
          'dst-address': '192.168.1.32',
          'to-addresses': '192.168.1.32',
          disabled: 'false',
        },
      },
    ]);
  });
});

describe('buildApplyPlan: sub-operasi pool pada langkah dhcpServer (K4)', () => {
  test('update dhcpServer dengan pool mentah teresolusi -> step.pool.name sama dengan actual.poolName, address-pool tak berubah tak masuk payload', () => {
    const desired: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
    const actualField: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '12h',
      poolLabel: '',
      poolRanges: '10.0.0.10-10.0.0.100',
      poolName: 'cl-dhcpall-pool',
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        { kind: 'differs', key: 'DhcpAll', desired, actual: actualField, actualId: 'id-dhcp-1' },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ id: 'id-pool-1', name: 'cl-dhcpall-pool', ranges: '10.0.0.10-10.0.0.100' }],
      dhcpServers: [
        {
          id: 'id-dhcp-1',
          name: 'DhcpAll',
          bridge: 'BridgeAll',
          pool: 'cl-dhcpall-pool',
          leaseTime: '12h',
        },
      ],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps).toHaveLength(1);
    const step = result.steps[0];
    // K11: pool DIPAKAI ULANG (`actualField.poolName` bukan null, pool itu nyata ada di `actual.pools`) ->
    // `expectedActual.ranges` WAJIB diisi dari rentang AKTUAL pool itu saat ini (bukan `desired.poolRanges`).
    expect(step?.pool).toEqual({
      name: 'cl-dhcpall-pool',
      ranges: '10.0.0.10-10.0.0.200',
      expectedActual: { ranges: '10.0.0.10-10.0.0.100' },
    });
    expect(step?.payload).toEqual({ 'lease-time': '1d' });
    expect(step?.expectedActual).toEqual({
      name: 'DhcpAll',
      interface: 'BridgeAll',
      'lease-time': '12h',
      'address-pool': 'cl-dhcpall-pool',
    });
  });

  test('update dhcpServer dengan pool mentah tak teresolusi ("static-only") -> address-pool disintesis baru di payload, nilai mentah tetap di expectedActual', () => {
    const desired: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
    const actualField: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: '',
      poolRanges: null,
      poolName: null,
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        {
          kind: 'differs',
          key: 'DhcpAll',
          desired,
          actual: actualField,
          actualId: 'id-dhcp-static',
        },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      dhcpServers: [
        {
          id: 'id-dhcp-static',
          name: 'DhcpAll',
          bridge: 'BridgeAll',
          pool: 'static-only',
          leaseTime: '1d',
        },
      ],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    const step = result.steps[0];
    expect(step?.pool?.name).toBe('cl-DhcpAll-pool');
    expect(step?.payload['address-pool']).toBe('cl-DhcpAll-pool');
    expect(step?.expectedActual?.['address-pool']).toBe('static-only');
  });

  test('add dhcpServer (missing, actual null) menyintesis nama pool RouterOS-safe', () => {
    const desired: DhcpServerDiffFields = {
      name: 'Dhcp New!',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [{ kind: 'missing', key: 'Dhcp New!', desired, actual: null }],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toHaveLength(1);
    const step = result.steps[0];
    expect(step?.pool).toEqual({ name: 'cl-Dhcp-New--pool', ranges: '10.0.0.10-10.0.0.200' });
    expect(step?.payload).toEqual({
      name: 'Dhcp New!',
      interface: 'BridgeAll',
      'lease-time': '1d',
      'address-pool': 'cl-Dhcp-New--pool',
      disabled: 'false',
    });
    expect(step?.actualId).toBeUndefined();
    expect(step?.expectedActual).toBeUndefined();
  });

  test('tabrakan nama pool sintesis -> tambah akhiran -2', () => {
    const desired: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [{ kind: 'missing', key: 'DhcpAll', desired, actual: null }],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ id: 'id-existing', name: 'cl-DhcpAll-pool', ranges: '1.1.1.1-1.1.1.2' }],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps[0]?.pool?.name).toBe('cl-DhcpAll-pool-2');
  });

  // Temuan review (Minor): tes di atas hanya membuktikan SATU tabrakan (-2). Tes ini membuktikan `while` di
  // `resolvePoolName` sungguh mengulang melewati tabrakan pertama, bukan cuma menangani tepat satu tabrakan --
  // `cl-DhcpAll-pool` DAN `cl-DhcpAll-pool-2` sudah ada, jadi hasilnya WAJIB `-3`.
  test('tabrakan nama pool sintesis dua level -> tambah akhiran -3', () => {
    const desired: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [{ kind: 'missing', key: 'DhcpAll', desired, actual: null }],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [
        { id: 'id-existing-1', name: 'cl-DhcpAll-pool', ranges: '1.1.1.1-1.1.1.2' },
        { id: 'id-existing-2', name: 'cl-DhcpAll-pool-2', ranges: '1.1.1.3-1.1.1.4' },
      ],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps[0]?.pool?.name).toBe('cl-DhcpAll-pool-3');
  });

  // Temuan review (Minor): `desiredVal.poolRanges` BOLEH `null` (pool desired tak teresolusi di sisi upstream,
  // sudah dites di `reconcile.test.ts` pada level diff) -- tes ini membuktikan `buildApplyPlan` sendiri tak
  // ikut jatuh/menghasilkan payload rusak saat menerima `null` itu: fallback `?? ''` membuat `step.pool.ranges`
  // string kosong, bukan melempar atau menulis literal `"null"` ke payload.
  test('desired.poolRanges null -> step.pool.ranges fallback ke string kosong, tanpa melempar', () => {
    const desired: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: null,
      poolName: null,
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [{ kind: 'missing', key: 'DhcpAll', desired, actual: null }],
    };
    expect(() => buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST)).not.toThrow();
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]?.pool).toEqual({ name: 'cl-DhcpAll-pool', ranges: '' });
  });

  // K11: pengecekan-sebelum-tulis (K7) diperluas ke sub-operasi pool -- `step.pool.expectedActual` HANYA
  // terisi saat pool DIPAKAI ULANG (ada pool aktual dengan nama yang sama saat diff dihitung), supaya langkah
  // eksekusi bisa mendeteksi pool yang berubah di router ANTARA diff dihitung dan diterapkan, sama seperti
  // semua jenis objek lain.
  test('K11: dhcpServer memakai ulang pool yang ada -> step.pool.expectedActual terisi ranges aktual pool itu', () => {
    const desired: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
    const actualField: DhcpServerDiffFields = {
      name: 'DhcpAll',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: '',
      poolRanges: '10.0.0.10-10.0.0.50',
      poolName: 'cl-dhcpall-pool',
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        { kind: 'differs', key: 'DhcpAll', desired, actual: actualField, actualId: 'id-dhcp-1' },
      ],
    };
    const actual: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ id: 'id-pool-1', name: 'cl-dhcpall-pool', ranges: '10.0.0.10-10.0.0.50' }],
      dhcpServers: [
        {
          id: 'id-dhcp-1',
          name: 'DhcpAll',
          bridge: 'BridgeAll',
          pool: 'cl-dhcpall-pool',
          leaseTime: '1d',
        },
      ],
    };
    const result = buildApplyPlan(diff, actual, CONNECTED_HOST);
    expect(result.steps[0]?.pool).toEqual({
      name: 'cl-dhcpall-pool',
      ranges: '10.0.0.10-10.0.0.200',
      expectedActual: { ranges: '10.0.0.10-10.0.0.50' },
    });
  });

  test('K11: dhcpServer menyintesis pool baru -> step.pool.expectedActual tetap undefined (tak ada keadaan lama)', () => {
    const desired: DhcpServerDiffFields = {
      name: 'DhcpNew',
      bridge: 'BridgeAll',
      leaseTime: '1d',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [{ kind: 'missing', key: 'DhcpNew', desired, actual: null }],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps[0]?.pool).toEqual({
      name: 'cl-DhcpNew-pool',
      ranges: '10.0.0.10-10.0.0.200',
    });
    expect(result.steps[0]?.pool?.expectedActual).toBeUndefined();
  });

  test('remove dhcpServer tak pernah membawa sub-operasi pool', () => {
    const actualField: DhcpServerDiffFields = {
      name: 'DhcpExtra',
      bridge: 'BridgeExtra',
      leaseTime: '1d',
      poolLabel: '',
      poolRanges: null,
      poolName: 'pool-extra',
    };
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        {
          kind: 'extra-unknown',
          key: 'DhcpExtra',
          desired: null,
          actual: actualField,
          actualId: 'id-dhcp-extra',
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    expect(result.steps[0]?.pool).toBeUndefined();
    expect(result.steps[0]?.payload).toEqual({});
  });
});

// Perbaikan final putaran review whole-branch, item #2 (K15 di spek §8): `resolvePoolName` HANYA menghindari
// nama yang sudah ada di `actual.pools`, TIDAK menghindari nama yang sudah DIPILIH LANGKAH LAIN dalam rencana
// YANG SAMA -- dua tipe DHCP Server yang nama sintesisnya bertabrakan setelah sanitasi (`.`/`_` keduanya jadi
// `-`) diam-diam saling timpa rentang pool tanpa galat. Tes di bawah membuktikan tabrakan LINTAS LANGKAH
// (bukan lintas `actual.pools`, yang sudah dites K4 di atas) ditangani, dan bahwa pemangkasan panjang nama
// (POOL_NAME_MAX) berlaku juga pada kasus TANPA tabrakan sama sekali (nama dasar yang sudah terlalu panjang
// sendiri, bukan hanya pada akhiran).
describe('buildApplyPlan: tabrakan nama pool lintas langkah dalam satu rencana (K15)', () => {
  function dhcpServerMissing(_key: string, name: string): DhcpServerDiffFields {
    return {
      name,
      bridge: 'bridge1',
      leaseTime: '1m',
      poolLabel: 'Semua',
      poolRanges: '10.0.0.10-10.0.0.200',
      poolName: null,
    };
  }

  test('dua DHCP Server BARU, "a.b" dan "a_b", sanitasi ke nama dasar SAMA -> pool.name KEDUANYA tetap berbeda', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        { kind: 'missing', key: 'a.b', desired: dhcpServerMissing('a.b', 'a.b'), actual: null },
        { kind: 'missing', key: 'a_b', desired: dhcpServerMissing('a_b', 'a_b'), actual: null },
      ],
    };
    // `actual.pools` SENGAJA kosong -- tabrakan di sini murni ANTAR LANGKAH rencana ini, bukan dengan pool yang
    // sudah ada di router (itu kasus K4 yang sudah dites di atas, "tambah akhiran -2"/"-3").
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    const names = result.steps
      .filter((step) => step.type === 'dhcpServer')
      .map((step) => step.pool?.name);
    expect(names).toHaveLength(2);
    expect(names[0]).toBe('cl-a-b-pool');
    expect(names[1]).toBe('cl-a-b-pool-2');
    expect(new Set(names).size).toBe(2); // tanpa duplikat -- inti K15.
  });

  test('nama dasar sendiri (tanpa tabrakan apa pun) melebihi POOL_NAME_MAX -> dipangkas, tetap di bawah batas', () => {
    const longKey = `a${'b'.repeat(250)}`; // `cl-<251 huruf>-pool` jauh di atas 100 karakter.
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        {
          kind: 'missing',
          key: longKey,
          desired: dhcpServerMissing(longKey, longKey),
          actual: null,
        },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    const name = result.steps[0]?.pool?.name ?? '';
    // `POOL_NAME_MAX` (`ApplyPoolSchema.name`, `bridge-contract.ts`) = 100 lewat `.max(100)` (Zod): persis 100
    // karakter LOLOS skema, jadi batasnya "tidak melebihi", bukan "kurang dari".
    expect(name.length).toBeLessThanOrEqual(100);
    expect(name.startsWith('cl-a')).toBe(true);
    // Bukan cuma panjang `pool.name` sendiri yang diperiksa: SELURUH langkah (termasuk `payload['address-pool']`
    // yang membawa nama yang SAMA, ditulis `payload`-nya field demi field oleh `buildDhcpServerStep`) harus lolos
    // skema RouterSyncPlanSchema NYATA yang dipakai `ipc.ts` mem-validasi rencana dari renderer -- rencana yang
    // lolos di sini tapi ditolak skema itu akan ditolak diam-diam di IPC walau `buildApplyPlan` sendiri sukses.
    expect(() => RouterSyncPlanSchema.parse(result.steps)).not.toThrow();
  });

  test('tabrakan nama dasar YANG SUDAH DIPANGKAS (dua nama panjang berbeda, sama setelah dipotong) -> akhiran dipangkas juga, tetap <= 100 karakter', () => {
    // Dua key panjang berbeda yang 100 karakter AWALnya identik (hanya beda di ujung) -> setelah `clampedBase`
    // memangkas ke `POOL_NAME_MAX`, keduanya jadi nama dasar yang SAMA PERSIS -- harus tetap dibedakan lewat
    // akhiran, dan akhiran itu sendiri wajib ikut dipangkas supaya hasil akhir tak melebihi batas.
    const shared = 'x'.repeat(200);
    const keyA = `${shared}AAAA`;
    const keyB = `${shared}BBBB`;
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        { kind: 'missing', key: keyA, desired: dhcpServerMissing(keyA, keyA), actual: null },
        { kind: 'missing', key: keyB, desired: dhcpServerMissing(keyB, keyB), actual: null },
      ],
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    const names = result.steps
      .filter((step) => step.type === 'dhcpServer')
      .map((step) => step.pool?.name ?? '');
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(100);
    expect(() => RouterSyncPlanSchema.parse(result.steps)).not.toThrow();
  });

  test('reservedNames LOKAL per panggilan: dua panggilan `buildApplyPlan` dengan diff/actual yang SAMA menghasilkan nama pool yang SAMA PERSIS (tanpa bocoran state antar panggilan)', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        { kind: 'missing', key: 'a.b', desired: dhcpServerMissing('a.b', 'a.b'), actual: null },
        { kind: 'missing', key: 'a_b', desired: dhcpServerMissing('a_b', 'a_b'), actual: null },
      ],
    };
    const first = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST).steps.map(
      (step) => step.pool?.name,
    );
    const second = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST).steps.map(
      (step) => step.pool?.name,
    );
    expect(second).toEqual(first);
  });

  test('connectedHost tak mempengaruhi resolusi nama pool (hanya memengaruhi blokir K5c)', () => {
    const diff: RouterDiff = {
      ...EMPTY_DIFF,
      dhcpServers: [
        { kind: 'missing', key: 'a.b', desired: dhcpServerMissing('a.b', 'a.b'), actual: null },
        { kind: 'missing', key: 'a_b', desired: dhcpServerMissing('a_b', 'a_b'), actual: null },
      ],
    };
    const withHost = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST).steps.map(
      (step) => step.pool?.name,
    );
    const withoutHost = buildApplyPlan(diff, EMPTY_ACTUAL, '').steps.map((step) => step.pool?.name);
    expect(withoutHost).toEqual(withHost);
  });
});

// Perbaikan final putaran review whole-branch, item #2 (G5, spek §5.4 "Coba lagi"): membuktikan K15 (tabrakan
// lintas langkah) dan K-final #2a (`writePool`, `apply-client.ts` -- drift pada pool BARU yang ternyata sudah
// ada) BERSAMA tidak membuat rencana terkunci (livelock) saat operator menghitung ulang diff setelah kegagalan
// SEBAGIAN. Memakai `diffRouter` SUNGGUHAN (langkah 2), bukan `DiffItem` ketikan tangan, supaya diff2/diff3 di
// bawah bukan sekadar membuktikan apa yang diketik ke dalamnya.
describe('buildApplyPlan: konvergen setelah hitung ulang diff pasca kegagalan sebagian (K15 + K-final #2a, G5)', () => {
  test('dua DHCP Server baru bertabrakan nama pool; langkah pertama SETENGAH berhasil (pool dibuat, DHCP Server-nya gagal); hitung ulang diff dua kali -> konvergen tanpa pool ganda, tanpa gagal berulang', () => {
    const desired = {
      routerDesired: {
        bridges: [{ name: 'bridge1' }],
        // `dhcpServerPoolRanges` (`shared/countrylock-bundle.ts`) butuh address yang cocok dengan
        // bridge server supaya `poolRanges` desired terhitung (bukan `null`) -- tanpa ini poolRanges selalu
        // `null` di KEDUA sisi dan tes ini tak membuktikan apa-apa soal konvergensi.
        addresses: [{ address: '10.0.0.1/24', bridge: 'bridge1' }],
        dhcpServers: [
          { name: 'a.b', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
          { name: 'a_b', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
        ],
        dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
      },
      nat: [],
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
    };

    // Putaran 1: router kosong sama sekali.
    const actual1: RouterInventory = EMPTY_ACTUAL;
    const diff1 = diffRouter(desired, actual1);
    const plan1 = buildApplyPlan(diff1, actual1, '');
    const stepsByKey1 = new Map(
      plan1.steps.filter((s) => s.type === 'dhcpServer').map((s) => [s.key, s]),
    );
    expect(stepsByKey1.get('a.b')?.pool?.name).toBe('cl-a-b-pool');
    expect(stepsByKey1.get('a_b')?.pool?.name).toBe('cl-a-b-pool-2');

    // Simulasi apply: langkah 'a.b' (urutan pertama di `plan1.steps`) SETENGAH berhasil -- `writePool` (PUT)
    // sukses, tapi PUT DHCP Server-nya SENDIRI gagal (G3: berhenti di titik itu). Langkah 'a_b' TAK PERNAH
    // dicoba sama sekali. Router sesungguhnya kini punya SATU pool yatim ('cl-a-b-pool'), tanpa DHCP Server apa pun.
    const actual2: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [{ id: 'p-orphan', name: 'cl-a-b-pool', ranges: '10.0.0.10-10.0.0.20' }],
    };

    // Operator menekan "Coba lagi" (spek §5.4/G5): diff DIHITUNG ULANG, bukan melanjutkan `plan1` yang basi.
    const diff2 = diffRouter(desired, actual2);
    // Pool yatim itu TERDETEKSI (tak dirujuk DHCP Server mana pun) -- akan dihapus otomatis (K8).
    expect(diff2.orphanPools).toHaveLength(1);
    expect(diff2.orphanPools[0]?.key).toBe('cl-a-b-pool');
    // KEDUA DHCP Server MASIH `missing` -- 'a.b' gagal dibuat, 'a_b' tak pernah dicoba.
    expect(diff2.dhcpServers.every((item) => item.kind === 'missing')).toBe(true);

    const plan2 = buildApplyPlan(diff2, actual2, '');
    const dhcpSteps2 = plan2.steps.filter((s) => s.type === 'dhcpServer');
    const poolRemoveSteps2 = plan2.steps.filter((s) => s.type === 'pool' && s.op === 'remove');
    expect(poolRemoveSteps2).toHaveLength(1);
    expect(poolRemoveSteps2[0]?.key).toBe('cl-a-b-pool');
    const stepsByKey2 = new Map(dhcpSteps2.map((s) => [s.key, s]));
    const poolNameAB = stepsByKey2.get('a.b')?.pool?.name;
    const poolNameA_B = stepsByKey2.get('a_b')?.pool?.name;
    // Inti K15: KEDUA pool baru dalam rencana KEDUA ini TETAP tak boleh sama satu sama lain, dan keduanya BUKAN
    // nama yatim yang sedang dihapus (`cl-a-b-pool`) -- resolvePoolName tak boleh "menebak" nama itu aman dipakai
    // ulang di SAAT YANG SAMA ia dijadwalkan dihapus.
    expect(poolNameAB).toBeDefined();
    expect(poolNameA_B).toBeDefined();
    expect(poolNameAB).not.toBe(poolNameA_B);
    expect(poolNameAB).not.toBe('cl-a-b-pool');
    expect(poolNameA_B).not.toBe('cl-a-b-pool');

    // Simulasi apply KEDUA: kali ini SUKSES PENUH (pool yatim dihapus, kedua DHCP Server + pool barunya dibuat).
    // biome-ignore lint/style/noNonNullAssertion: sudah dipastikan `toBeDefined()` di atas.
    const stepAB = stepsByKey2.get('a.b')!;
    // biome-ignore lint/style/noNonNullAssertion: sudah dipastikan `toBeDefined()` di atas.
    const stepA_B = stepsByKey2.get('a_b')!;
    const actual3: RouterInventory = {
      ...EMPTY_ACTUAL,
      pools: [
        // biome-ignore lint/style/noNonNullAssertion: langkah dhcpServer op:add SELALU membawa `pool` (K4).
        { id: 'p-ab', name: stepAB.pool!.name, ranges: stepAB.pool!.ranges },
        // biome-ignore lint/style/noNonNullAssertion: langkah dhcpServer op:add SELALU membawa `pool` (K4).
        { id: 'p-a_b', name: stepA_B.pool!.name, ranges: stepA_B.pool!.ranges },
      ],
      dhcpServers: [
        {
          id: 'd-ab',
          name: 'a.b',
          bridge: 'bridge1',
          // biome-ignore lint/style/noNonNullAssertion: langkah dhcpServer op:add SELALU membawa `pool` (K4).
          pool: stepAB.pool!.name,
          leaseTime: '1m',
        },
        {
          id: 'd-a_b',
          name: 'a_b',
          bridge: 'bridge1',
          // biome-ignore lint/style/noNonNullAssertion: langkah dhcpServer op:add SELALU membawa `pool` (K4).
          pool: stepA_B.pool!.name,
          leaseTime: '1m',
        },
      ],
    };

    // Konvergen (inti G5 "tidak membuat pool baru lagi, tidak menolak secara keliru"): diff KETIGA, dihitung
    // ulang dari keadaan router SETELAH plan2 diterapkan sukses, tak punya selisih dhcpServer atau pool apa pun.
    const diff3 = diffRouter(desired, actual3);
    expect(diff3.dhcpServers.every((item) => item.kind === 'matches')).toBe(true);
    expect(diff3.orphanPools).toHaveLength(0);
    const plan3 = buildApplyPlan(diff3, actual3, '');
    expect(plan3.steps.filter((s) => s.type === 'dhcpServer' || s.type === 'pool')).toHaveLength(0);
  });
});

describe('buildApplyPlan: dua DHCP Server pada bridge yang sama', () => {
  const server = (name: string, bridge: string) => ({
    name,
    bridge,
    poolLabel: 'all' as const,
    leaseTime: '1m',
  });
  const planFor = (
    servers: ReturnType<typeof server>[],
    existing: RouterInventory['dhcpServers'] = [],
  ) => {
    const actual = { ...EMPTY_ACTUAL, dhcpServers: existing };
    const diff = diffRouter(
      {
        routerDesired: { bridges: [], addresses: [], dhcpServers: servers, dhcpNetworks: [] },
        nat: [],
        network: { computerIp: '192.168.88.3', prefixLength: 24 },
      },
      actual,
    );
    return buildApplyPlan(diff, actual, CONNECTED_HOST)
      .steps.filter((step) => step.op === 'add')
      .map((step) => [step.key, step.payload.disabled]);
  };

  test('hanya yang pertama aktif; bridge lain tidak terpengaruh', () => {
    expect(planFor([server('A', 'br1'), server('B', 'br1'), server('C', 'br2')])).toEqual([
      ['A', 'false'],
      ['B', 'true'],
      ['C', 'false'],
    ]);
  });

  const stepsFor = (
    servers: ReturnType<typeof server>[],
    existing: RouterInventory['dhcpServers'],
    addresses: { address: string; bridge: string }[],
  ) => {
    const actual = { ...EMPTY_ACTUAL, dhcpServers: existing };
    const diff = diffRouter(
      {
        routerDesired: { bridges: [], addresses, dhcpServers: servers, dhcpNetworks: [] },
        nat: [],
        network: { computerIp: '192.168.88.3', prefixLength: 24 },
      },
      actual,
    );
    return buildApplyPlan(diff, actual, CONNECTED_HOST)
      .steps.filter((step) => step.type === 'dhcpServer')
      .map((step) => [step.op, step.key, step.payload.disabled]);
  };
  const BR1 = { address: '192.168.88.2/24', bridge: 'br1' };
  const BR2 = { address: '10.0.0.1/24', bridge: 'br2' };
  const old = (id: string, name: string, bridge: string) => ({
    id,
    name,
    bridge,
    pool: 'p',
    leaseTime: '1m',
  });

  test('ganti nama di bridge yang sama: server lama dihapus dulu, lalu yang baru dibuat aktif', () => {
    expect(
      stepsFor(
        [server('baru', 'br1')],
        [old('*1', 'lama', 'br1'), old('*2', 'lain', 'br9')],
        [BR1],
      ),
    ).toEqual([
      ['remove', 'lama', undefined],
      ['add', 'baru', 'false'],
      ['remove', 'lain', undefined],
    ]);
  });

  test('pengganti tanpa rentang pool pasti gagal dibuat: server lama tidak dihapus lebih dulu', () => {
    expect(stepsFor([server('baru', 'br1')], [old('*1', 'lama', 'br1')], [])).toEqual([
      ['add', 'baru', 'false'],
      ['remove', 'lama', undefined],
    ]);
  });

  test('dua pengganti, yang pertama tanpa rentang pool: server lama tidak dihapus sebelum yang pasti gagal', () => {
    const broken = { ...server('S1', 'br1'), poolLabel: 'mikrotik-only' as 'all' };
    expect(stepsFor([broken, server('S2', 'br1')], [old('*1', 'lama', 'br1')], [BR1])).toEqual([
      ['add', 'S1', 'false'],
      ['remove', 'lama', undefined],
      ['add', 'S2', 'true'],
    ]);
  });

  test('server yang pindah bridge diubah sebelum server baru mengisi bridge lamanya', () => {
    expect(
      stepsFor([server('B', 'br1'), server('A', 'br2')], [old('*1', 'A', 'br1')], [BR1, BR2]),
    ).toEqual([
      ['update', 'A', undefined],
      ['add', 'B', 'false'],
    ]);
  });

  test('pindah bridge berantai: bridge tujuan dikosongkan dulu', () => {
    expect(
      stepsFor(
        [server('A', 'br2'), server('B', 'br3')],
        [old('*1', 'A', 'br1'), old('*2', 'B', 'br2')],
        [BR1, BR2, { address: '10.0.1.1/24', bridge: 'br3' }],
      ),
    ).toEqual([
      ['update', 'B', undefined],
      ['update', 'A', undefined],
    ]);
  });

  test('server lama dihapus tepat sebelum penggantinya, sesudah perubahan server lain', () => {
    expect(
      stepsFor(
        [server('baru', 'br1'), { ...server('X', 'br2'), leaseTime: '5m' }],
        [old('*1', 'lama', 'br1'), old('*2', 'X', 'br2')],
        [BR1, BR2],
      ),
    ).toEqual([
      ['update', 'X', undefined],
      ['remove', 'lama', undefined],
      ['add', 'baru', 'false'],
    ]);
  });

  test('bridge sudah punya DHCP Server yang dipertahankan: yang baru dibuat nonaktif', () => {
    const existing = [{ id: '*1', name: 'A', bridge: 'br1', pool: 'p', leaseTime: '1m' }];
    expect(planFor([server('B', 'br1'), server('A', 'br1')], existing)).toEqual([['B', 'true']]);
  });
});

describe('buildApplyPlan: urutan tetap tambah/ubah vs hapus (G2)', () => {
  test('add/update: bridge->address->nat->dhcpServer->dhcpNetwork; remove: nat dulu, bridge terakhir, pool paling akhir', () => {
    const dhcpServerActual: DhcpServerDiffFields = {
      name: 'Dhcp1',
      bridge: 'Bridge1',
      leaseTime: '1d',
      poolLabel: '',
      poolRanges: null,
      poolName: null,
    };
    const diff: RouterDiff = {
      bridges: [
        {
          kind: 'missing',
          key: 'bridgeAdd',
          desired: { name: 'bridgeAdd', disabled: false },
          actual: null,
        },
        {
          kind: 'extra-unknown',
          key: 'bridgeRemove',
          desired: null,
          actual: { name: 'bridgeRemove', disabled: false },
          actualId: 'id-bridge-remove',
        },
      ],
      addresses: [
        {
          kind: 'missing',
          key: '10.0.0.1/24@bridgeAdd',
          desired: { address: '10.0.0.1/24', bridge: 'bridgeAdd', disabled: false },
          actual: null,
        },
        {
          kind: 'extra-unknown',
          key: '10.0.0.2/24@bridgeRemove',
          desired: null,
          actual: { address: '10.0.0.2/24', bridge: 'bridgeRemove', disabled: false },
          actualId: 'id-addr-remove',
        },
      ],
      dhcpServers: [
        { kind: 'missing', key: 'Dhcp1', desired: dhcpServerActual, actual: null },
        {
          kind: 'extra-unknown',
          key: 'Dhcp2',
          desired: null,
          actual: { ...dhcpServerActual, name: 'Dhcp2', bridge: 'bridgeRemove' },
          actualId: 'id-dhcp-remove',
        },
      ],
      dhcpNetworks: [
        {
          kind: 'missing',
          key: '10.0.1.0/24',
          desired: { network: '10.0.1.0/24', gateway: '10.0.1.1' },
          actual: null,
        },
        {
          kind: 'extra-unknown',
          key: '10.0.2.0/24',
          desired: null,
          actual: { network: '10.0.2.0/24', gateway: '10.0.2.1' },
          actualId: 'id-network-remove',
        },
      ],
      nat: [
        {
          kind: 'missing',
          key: 'src-nat@1.1.1.1',
          desired: {
            kind: 'src-nat',
            dstAddress: '1.1.1.1',
            outInterface: 'bridgeAdd',
            toAddresses: '1.1.1.1',
            disabled: false,
          },
          actual: null,
        },
        {
          kind: 'extra-unknown',
          key: 'dst-nat@2.2.2.2',
          desired: null,
          actual: {
            kind: 'dst-nat',
            dstAddress: '2.2.2.2',
            toAddresses: '2.2.2.2',
            disabled: false,
          },
          actualId: 'id-nat-remove',
        },
      ],
      orphanPools: [
        {
          kind: 'extra-unknown',
          key: 'poolOrphan',
          desired: null,
          actual: { name: 'poolOrphan', ranges: '10.0.0.10-10.0.0.20' },
          actualId: 'id-pool-orphan',
        },
      ],
      clean: false,
    };
    const result = buildApplyPlan(diff, EMPTY_ACTUAL, CONNECTED_HOST);
    const ops = result.steps.map((step) => `${step.op}:${step.type}:${step.key}`);
    expect(ops).toEqual([
      'add:bridge:bridgeAdd',
      'add:address:10.0.0.1/24@bridgeAdd',
      'add:nat:src-nat@1.1.1.1',
      'add:dhcpServer:Dhcp1',
      'add:dhcpNetwork:10.0.1.0/24',
      'remove:nat:dst-nat@2.2.2.2',
      'remove:dhcpNetwork:10.0.2.0/24',
      'remove:dhcpServer:Dhcp2',
      'remove:address:10.0.0.2/24@bridgeRemove',
      'remove:bridge:bridgeRemove',
      'remove:pool:poolOrphan',
    ]);
  });
});
