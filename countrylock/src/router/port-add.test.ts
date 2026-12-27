import { describe, expect, test } from 'bun:test';
import { parsePortFacts, portAddScript, portFactsCommand } from './port-add';

const base = { port: 'ether3', toBridge: 'bridge', routerIp: '192.168.88.1' };
const line = (fields: (string | number)[]) => `gema\r\nQC|${fields.join('|')}|END\r\n`;

describe('port-add', () => {
  test('mengurai fakta: konfigurasi menempel, bridge asal, sudah di bridge komputer', () => {
    expect(parsePortFacts(line(['SN', 1, 'bridge', 1, '', 0, 0, 0, 0, 0, 0]))).toEqual({
      serial: 'SN',
      ether: true,
      toBridge: 'bridge',
      fromBridge: null,
      conflicts: [],
    });
    expect(parsePortFacts(line(['SN', 1, 'bridge', 1, 'lan2', 1, 0, 0, 0, 0, 1]))).toMatchObject({
      fromBridge: 'lan2',
      conflicts: ['address', 'vlan'],
    });
    expect(parsePortFacts(line(['SN', 1, 'ether1', 0, 'bridge', 0, 0, 0, 0, 0, 0]))).toMatchObject({
      toBridge: null,
    });
    expect(parsePortFacts('QC|rusak|END')).toBeNull();
    expect(portFactsCommand('ether3"; /system reset', base.routerIp)).toBeNull();
  });

  test('tanpa bridge asal hanya menambah; dari bridge lain: hapus, tambah, kembalikan bila gagal', () => {
    const plain = portAddScript({ ...base, fromBridge: null }) ?? '';
    expect(plain).toContain('add bridge="bridge" interface="ether3"');
    expect(plain).not.toContain('remove');
    const moved = portAddScript({ ...base, fromBridge: 'lan2' }) ?? '';
    expect(moved).toContain('remove [find where interface="ether3"]');
    expect(moved).toContain('on-error={/interface bridge port add bridge="lan2"');
    expect(moved).toContain('bridge="lan2"]] = 1');
    expect(portAddScript({ ...base, fromBridge: 'x"; :put' })).toBeNull();
  });
});
