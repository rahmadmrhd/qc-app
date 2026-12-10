import type { NetworkStatus } from '@countrylock/network';
import { describe, expect, test } from 'vitest';
import { networkInputKey } from './network-key';

const base: NetworkStatus = {
  verdict: {
    kind: 'ok',
    adapterMac: 'AA-BB-CC-00-00-01',
    adapterName: 'Ethernet',
    fix: null,
    message: 'ok',
    choices: [],
  },
  held: null,
  bypassed: false,
  checkedAt: 1,
  busy: false,
  expected: { computerIp: '192.168.1.20', prefixLength: 24 },
  planText: null,
};

describe('networkInputKey', () => {
  test('verdict sama dengan busy, held, pesan, planText, dan checkedAt berbeda = kunci sama', () => {
    const changed: NetworkStatus = {
      ...base,
      verdict: { ...base.verdict, message: 'pesan lain' },
      held: 'ditahan',
      busy: true,
      checkedAt: 999,
      planText: 'rencana',
    };
    expect(networkInputKey(changed)).toBe(networkInputKey(base));
  });

  test('jenis verdict berbeda = kunci berbeda', () => {
    const cable: NetworkStatus = { ...base, verdict: { ...base.verdict, kind: 'cable' } };
    expect(networkInputKey(cable)).not.toBe(networkInputKey(base));
  });

  test('pintasan (bypassed) berbeda = kunci berbeda', () => {
    expect(networkInputKey({ ...base, bypassed: true })).not.toBe(networkInputKey(base));
  });
});
